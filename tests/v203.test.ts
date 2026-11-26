// v2.0.3: deleted daily post recovery (M2), parallel submit side-effects (M3), flair feedback (M9).
import { describe, expect, it } from 'vitest';
import { createApp, type AppDeps } from '../src/server/app';
import { memoryStore } from '../src/server/core/store';
import { createDailyPost, type DailyPostDeps } from '../src/server/dailyPost';
import { applyMove, createDailyGame, dateKeyOf, findChain, type Move } from '../src/shared/engine';
import type { FlairResponse, SubmitResponse } from '../src/shared/api';

const NOW = Date.UTC(2026, 10, 25, 12);
const DAY = dateKeyOf(NOW);
const KEY = `sc:dailyPost:${DAY}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const live = { removed: false, spam: false, removedByCategory: undefined, authorName: 'sumchain-app' };

const fakeRedis = () => {
  const m = new Map<string, string>();
  return {
    m,
    get: async (k: string) => m.get(k),
    set: async (k: string, v: string, o?: { nx?: boolean }) => {
      if (o?.nx && m.has(k)) return '';
      m.set(k, v);
      return 'OK';
    },
    del: async (k: string) => void m.delete(k),
  };
};
const posts = (getPost: DailyPostDeps['getPost'], delay = 0) => {
  const redis = fakeRedis();
  const made: string[] = [];
  const deps: DailyPostDeps = {
    redis,
    getPost,
    submitPost: async () => {
      await sleep(delay);
      made.push(`t3_new${made.length}`);
      return made[made.length - 1]!;
    },
    now: () => NOW,
  };
  return { redis, made, run: () => createDailyPost(deps) };
};

describe('M2 daily post recovery', () => {
  it('reuses a live post', async () => {
    const h = posts(async () => live);
    h.redis.m.set(KEY, 't3_old');
    expect(await h.run()).toBe('t3_old');
    expect(h.made).toEqual([]);
  });

  it.each([
    ['removed', { ...live, removed: true }],
    ['spam', { ...live, spam: true }],
    ['deleted category', { ...live, removedByCategory: 'deleted' }],
    ['[deleted] author', { ...live, authorName: '[deleted]' }],
  ])('recreates a %s post and remaps it', async (_, post) => {
    const h = posts(async () => post);
    h.redis.m.set(KEY, 't3_old');
    expect(await h.run()).toBe('t3_new0');
    expect(h.redis.m.get(KEY)).toBe('t3_new0');
    expect(h.redis.m.get('sc:postDate:t3_new0')).toBe(DAY);
    expect(h.redis.m.has(`${KEY}:creating`)).toBe(false);
  });

  it('recreates when getPostById throws', async () => {
    const h = posts(async () => {
      throw new Error('404');
    });
    h.redis.m.set(KEY, 't3_old');
    expect(await h.run()).toBe('t3_new0');
  });

  it('concurrent triggers make one post, fresh or replacing a dead one', async () => {
    for (const stale of [undefined, 't3_old']) {
      const h = posts(async () => ({ ...live, removed: true }), 30);
      if (stale) h.redis.m.set(KEY, stale);
      const results = await Promise.allSettled([h.run(), h.run(), h.run()]);
      expect(h.made).toEqual(['t3_new0']);
      expect(results.filter((r) => r.status === 'fulfilled').map((r) => r.value)).toEqual(['t3_new0']);
    }
  });
});

const movesFor = (n: number): Move[] => {
  const s = createDailyGame(DAY);
  for (let i = 0; i < n; i++) applyMove(s, findChain(s)!, 1000 + i * 1000);
  return s.moves;
};
const harness = (extra: Partial<AppDeps> = {}) => {
  const app = createApp({
    store: memoryStore(),
    getUsername: async () => 'alice',
    getPostDateKey: async () => null,
    now: () => NOW,
    ...extra,
  });
  const post = async <T>(path: string, body: unknown) => {
    const res = await app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as T };
  };
  return { post, submit: (moves: Move[]) => post<SubmitResponse>('/api/submit', { dateKey: DAY, moves }) };
};

describe('M3 submit side-effects run in parallel', () => {
  it('avatar and flair overlap; slow or failing calls never fail the submit', async () => {
    for (const failing of [null, 'avatar', 'flair']) {
      let inFlight = 0;
      let peak = 0;
      const slow = async (what: string) => {
        peak = Math.max(peak, ++inFlight);
        await sleep(40);
        inFlight--;
        if (failing === what) throw new Error(`${what} down`);
      };
      const h = harness({
        getAvatarUrl: async () => {
          await slow('avatar');
          return 'https://i.redd.it/alice.png';
        },
        setUserFlair: () => slow('flair'),
      });
      await h.post('/api/flair', { optIn: true });
      const r = await h.submit(movesFor(3));
      expect(r.status).toBe(200);
      expect(r.body.result.rank).toBe(1);
      expect(peak).toBe(2);
      if (failing !== 'avatar') expect(r.body.top[0]?.avatarUrl).toBe('https://i.redd.it/alice.png');
    }
  });
});

describe('M9 flair feedback', () => {
  it('explains a saved-but-not-applied opt-in', async () => {
    const h = harness({ setUserFlair: async () => {} });
    const before = await h.post<FlairResponse>('/api/flair', { optIn: true });
    expect(before.body).toEqual({
      type: 'flair', optIn: true, applied: false,
      message: 'Saved. Flair shows after your next ranked run today.',
    });
    await h.submit(movesFor(3));
    expect((await h.post<FlairResponse>('/api/flair', { optIn: true })).body).toEqual({ type: 'flair', optIn: true, applied: true });
    expect((await h.post<FlairResponse>('/api/flair', { optIn: false })).body).not.toHaveProperty('message');
  });

  it('says flair is unavailable when the subreddit rejects it', async () => {
    const h = harness({
      setUserFlair: async () => {
        throw new Error('flair disabled');
      },
    });
    await h.submit(movesFor(3));
    expect((await h.post<FlairResponse>('/api/flair', { optIn: true })).body).toEqual({
      type: 'flair', optIn: true, applied: false, message: 'Flair isn’t enabled in this subreddit.',
    });
  });
});
