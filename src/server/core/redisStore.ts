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
});
