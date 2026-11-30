import type { redis as devvitRedis } from '@devvit/web/server';
import type { Store } from './store';

export const redisStore = (redis: typeof devvitRedis): Store => ({
  get: (key) => redis.get(key),
  set: async (key, value) => {
    await redis.set(key, value);
  },
  setIfAbsent: async (key, value) =>
    (await redis.set(key, value, { nx: true })) === 'OK',
  del: (key) => redis.del(key),
  incrBy: (key, n) => redis.incrBy(key, n),
  zAdd: async (key, member) => {
    await redis.zAdd(key, member);
  },
  zScore: (key, member) => redis.zScore(key, member),
  zRank: async (key, member) => {
    const [ascending, total] = await Promise.all([
      redis.zRank(key, member),
      redis.zCard(key),
    ]);
    return ascending === undefined ? undefined : total - ascending - 1;
  },
  zCard: (key) => redis.zCard(key),
  zRange: (key, start, stop) =>
    redis.zRange(key, start, stop, { by: 'rank', reverse: true }),
  // No ZCOUNT in Devvit: the lowest member at >= score (ties: lexicographic first) has ascending rank = count below.
  zCountBelow: async (key, score) => {
    const [first] = await redis.zRange(key, score, '+inf', {
      by: 'score',
      limit: { offset: 0, count: 1 },
    });
    return first ? ((await redis.zRank(key, first.member)) ?? 0) : redis.zCard(key);
  },
});
