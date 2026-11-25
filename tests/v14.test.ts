// v1.4: SumChain branding, Subreddit Daily Community Goal, Reddit-native hooks (flair, avatars).
import { describe, expect, it } from 'vitest';
import { avatarFallback } from '../src/client/initials';
import { createApp, type AppDeps } from '../src/server/app';
import { memoryStore } from '../src/server/core/store';
import { goalProgress } from '../src/shared/community';
import { applyMove, createDailyGame, dateKeyOf, findChain, flairFor, shareText, type Move } from '../src/shared/engine';
import type { CommentResponse, InitResponse, LeaderboardResponse, SubmitResponse } from '../src/shared/api';

const NOW = Date.UTC(2026, 10, 25, 12);
const DAY = dateKeyOf(NOW);
const movesFor = (n: number): Move[] => {
  const s = createDailyGame(DAY);
  for (let i = 0; i < n; i++) applyMove(s, findChain(s)!, 1000 + i * 1000);
  return s.moves;
};
const tilesOf = (moves: Move[]) => moves.reduce((a, m) => a + m.path.length, 0);

const harness = (extra: Partial<AppDeps> = {}) => {
  let user = 'alice';
  const app = createApp({
    store: memoryStore(),
    getUsername: async () => user,
    getPostDateKey: async () => null,
    now: () => NOW,
    getSubredditName: async () => 'sumchain_test',
    ...extra,
  });
  const submit = async (moves: Move[]) => {
    const res = await app.request('/api/submit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dateKey: DAY, moves }),
    });
    return { status: res.status, body: (await res.json()) as SubmitResponse };
  };
  const get = async <T>(path: string) => (await (await app.request(path)).json()) as T;
  return { app, submit, get, as: (u: string) => (user = u) };
};

describe('community goal tiers', () => {
  it('walks 200 → 500 → 1500 → 5000 → 15000 → 50000, then every next 50k', () => {
    expect(goalProgress(0)).toEqual({ cleared: 0, target: 200, tier: 0 });
    expect(goalProgress(199)).toMatchObject({ target: 200, tier: 0 });
    expect(goalProgress(200)).toMatchObject({ target: 500, tier: 1 });
    expect(goalProgress(1499)).toMatchObject({ target: 1500, tier: 2 });
    expect(goalProgress(14_999)).toMatchObject({ target: 15_000, tier: 4 });
    expect(goalProgress(49_999)).toMatchObject({ target: 50_000, tier: 5 });
    expect(goalProgress(50_000)).toMatchObject({ target: 100_000, tier: 6 });
    expect(goalProgress(123_456)).toMatchObject({ target: 150_000, tier: 7 });
    expect(goalProgress(-5).cleared).toBe(0);
  });
});

describe('community goal accounting (server-replayed tiles)', () => {
  it('counts exact tiles once per accepted run and shows it in init / leaderboard', async () => {
    const h = harness();
    expect((await h.get<InitResponse>('/api/init')).communityGoal).toEqual({ cleared: 0, target: 200, tier: 0, subredditName: 'sumchain_test' });
    const a = movesFor(8);
    const first = await h.submit(a);
    expect(first.status).toBe(200);
    expect(first.body.communityGoal.cleared).toBe(tilesOf(a));
    const again = await h.submit(movesFor(12)); // same user: ignored, no double count
    expect(again.body.alreadyPlayed).toBe(true);
    expect(again.body.communityGoal.cleared).toBe(tilesOf(a));
    h.as('bob');
    const b = movesFor(5);
    await h.submit(b);
    const lb = await h.get<LeaderboardResponse>('/api/leaderboard');
    expect(lb.communityGoal.cleared).toBe(tilesOf(a) + tilesOf(b));
    expect((await h.get<InitResponse>('/api/init')).communityGoal.cleared).toBe(tilesOf(a) + tilesOf(b));
  });

  it('rejected (forged) runs never move the bar', async () => {
    const h = harness();
    const bad = await h.submit([{ path: [0, 1, 2, 3, 4, 5], t: 500 }]);
    expect(bad.status).toBe(400);
    expect((await h.get<InitResponse>('/api/init')).communityGoal.cleared).toBe(0);
  });
});

describe('Reddit-native hooks', () => {
  it('sets real user flair from the streak ladder on the first accepted run only', async () => {
    const calls: [string, string][] = [];
    const h = harness({ setUserFlair: async (u, text) => void calls.push([u, text]) });
    // v2.0: flair is opt-in
    await h.app.request('/api/flair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ optIn: true }) });
    await h.submit(movesFor(3));
    await h.submit(movesFor(4)); // duplicate → no second flair call
    expect(calls).toEqual([['alice', '✨ Spark · 1d']]);
  });

  it('flair / avatar failures never fail the ranked submit', async () => {
    const h = harness({
      setUserFlair: async () => {
        throw new Error('flair disabled by mods');
      },
      getAvatarUrl: async () => {
        throw new Error('reddit api down');
      },
    });
    const r = await h.submit(movesFor(3));
    expect(r.status).toBe(200);
    expect(r.body.result.rank).toBe(1);
  });

  it('caches the Snoovatar on submit and serves it in top-10 reads', async () => {
    let lookups = 0;
    const h = harness({
      getAvatarUrl: async (u) => {
        lookups++;
        return u === 'alice' ? 'https://i.redd.it/snoovatar/alice.png' : undefined;
      },
    });
    await h.submit(movesFor(6));
    h.as('bob');
    await h.submit(movesFor(2));
    const lb = await h.get<LeaderboardResponse>('/api/leaderboard');
    const init = await h.get<InitResponse>('/api/init');
    expect(lookups).toBe(2); // reads don't call Reddit
    expect(lb.top.find((e) => e.username === 'alice')?.avatarUrl).toBe('https://i.redd.it/snoovatar/alice.png');
    expect(lb.top.find((e) => e.username === 'bob')).not.toHaveProperty('avatarUrl');
    expect(init.top[0]?.avatarUrl).toBe('https://i.redd.it/snoovatar/alice.png');
  });

  it('avatar fallback is a deterministic initial + hue', () => {
    expect(avatarFallback('karma_queen')).toEqual(avatarFallback('karma_queen'));
    expect(avatarFallback('_x9').letter).toBe('X');
    expect(avatarFallback('___').letter).toBe('?');
    expect(avatarFallback('alice').hue).toBeGreaterThanOrEqual(0);
    expect(avatarFallback('alice').hue).toBeLessThan(360);
  });
});

describe('SumChain branding', () => {
  it('share card, flair ladder and comment prefix use the new identity', async () => {
    const s = createDailyGame(DAY);
    applyMove(s, findChain(s)!, 1000);
    expect(shareText(s, 1)).toMatch(/^SumChain #1 /);
    expect([1, 3, 7, 14, 30].map((d) => `${flairFor(d)!.emoji} ${flairFor(d)!.title}`)).toEqual([
      '✨ Spark', '🔗 Linker', '⚡ Weaver', '🔥 Chain Master', '👑 Grandmaster',
    ]);
    const h = harness({ postComment: async () => ({}) });
    await h.submit(movesFor(2));
    // The server ignores client text (v2.0.1) and posts its own SumChain card.
    const res = await h.app.request('/api/comment', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'Karma Chain #1 old brand' }),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as CommentResponse).text).toMatch(/^SumChain #1 /);
  });
});
