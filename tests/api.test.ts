import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app';
import { memoryStore } from '../src/server/core/store';
import { applyMove, createDailyGame, dateKeyOf, dayNumberOf, findChain, replay, ruleFor, type Move } from '../src/shared/engine';
import type {
  CommentResponse, ErrorResponse, InitResponse, LeaderboardResponse, SubmitResponse,
} from '../src/shared/api';

const at = (dayOffset: number, hour = 12) => Date.UTC(2026, 10, 25 + dayOffset, hour);
const keyOf = (dayOffset: number) => dateKeyOf(at(dayOffset));

/** n valid moves on the daily board, 1 s apart. More moves → strictly higher score. */
const movesFor = (dateKey: string, n: number): Move[] => {
  const s = createDailyGame(dateKey);
  for (let i = 0; i < n; i++) applyMove(s, findChain(s)!, 1000 + i * 1000);
  return s.moves;
};
const scoreOf = (dateKey: string, moves: Move[]): number => {
  const r = replay(dateKey, moves);
  if (!r.ok) throw new Error(r.error);
  return r.state.score;
};

// ---- harness: one in-memory store, mutable user / clock / post binding ----
let user: string | null;
let nowMs: number;
let postDate: string | null;
let comments: string[];
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  user = 'alice';
  nowMs = at(0);
  postDate = null;
  comments = [];
  app = createApp({
    store: memoryStore(),
    getUsername: async () => user,
    getPostDateKey: async () => postDate,
    now: () => nowMs,
    postComment: async (text) => {
      comments.push(text);
      return { url: 'https://reddit.test/c/1' };
    },
  });
});

const get = async <T>(path: string): Promise<{ status: number; body: T }> => {
  const res = await app.request(path);
  return { status: res.status, body: (await res.json()) as T };
};
const post = async <T>(path: string, payload: unknown): Promise<{ status: number; body: T }> => {
  const res = await app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof payload === 'string' ? payload : JSON.stringify(payload),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as T };
};
const submit = (dateKey: string, moves: unknown) => post<SubmitResponse & ErrorResponse>('/api/submit', { dateKey, moves });
const as = (name: string | null) => {
  user = name;
};

describe('GET /api/init', () => {
  it('logged-out user: anonymous, not ranked', async () => {
    as(null);
    const { status, body } = await get<InitResponse>('/api/init');
    expect(status).toBe(200);
    expect(body.type).toBe('init');
    expect(body.loggedIn).toBe(false);
    expect(body.username).toBe('anonymous');
    expect(body.ranked).toBe(false);
    expect(body.played).toBeNull();
  });

  it('new user: ranked, puzzle metadata, empty board stats', async () => {
    const { body } = await get<InitResponse>('/api/init');
    expect(body).toMatchObject({
      type: 'init', username: 'alice', loggedIn: true, dateKey: keyOf(0), todayKey: keyOf(0),
      dayNumber: dayNumberOf(keyOf(0)), ruleId: ruleFor(keyOf(0)).id, ranked: true, played: null, players: 0,
    });
    expect(body.streak.current).toBe(0);
    expect(body.top).toEqual([]);
  });

  it('v2.0: post bound to an old puzzle ranks on its own date (no streak)', async () => {
    postDate = keyOf(-3);
    nowMs = at(0);
    const { body } = await get<InitResponse>('/api/init');
    expect(body.dateKey).toBe(keyOf(-3));
    expect(body.todayKey).toBe(keyOf(0));
    expect(body.ranked).toBe(true);
    expect(body.streakEligible).toBe(false);
  });

  it('already-played user sees their stored result and is no longer ranked', async () => {
    const moves = movesFor(keyOf(0), 5);
    await submit(keyOf(0), moves);
    const { body } = await get<InitResponse>('/api/init');
    expect(body.ranked).toBe(false);
    expect(body.played?.score).toBe(scoreOf(keyOf(0), moves));
    expect(body.played?.rank).toBe(1);
    expect(body.players).toBe(1);
    expect(body.top[0]).toMatchObject({ rank: 1, username: 'alice' });
  });
});

describe('POST /api/submit', () => {
  it('valid replay: server score, rank 1, percentile (ceil(rank/total*100)), streak 1', async () => {
    const moves = movesFor(keyOf(0), 8);
    const { status, body } = await submit(keyOf(0), moves);
    expect(status).toBe(200);
    expect(body.type).toBe('submit');
    expect(body.alreadyPlayed).toBe(false);
    expect(body.result.score).toBe(scoreOf(keyOf(0), moves));
    expect(body.result).toMatchObject({ rank: 1, total: 1, percentile: 100 });
    expect(body.result.bestChain).toBeGreaterThanOrEqual(2);
    expect(body.result.windows.reduce((a, b) => a + b, 0)).toBe(body.result.score);
    // v1.1: server-computed showcase chain survives the round trip
    expect(body.result.best?.points).toBeGreaterThan(0);
    expect(body.result.best?.tiles.length).toBeGreaterThanOrEqual(2);
    expect(body.streak).toMatchObject({ current: 1, best: 1, lastDate: keyOf(0) });
    expect(body.top).toHaveLength(1);
  });

  it('ignores a client-supplied score field', async () => {
    const moves = movesFor(keyOf(0), 3);
    const { body } = await post<SubmitResponse>('/api/submit', { dateKey: keyOf(0), moves, score: 999_999 });
    expect(body.result.score).toBe(scoreOf(keyOf(0), moves));
  });

  it('second submit: alreadyPlayed, stored score unchanged even if the new run is better', async () => {
    const first = movesFor(keyOf(0), 3);
    const better = movesFor(keyOf(0), 12);
    const a = await submit(keyOf(0), first);
    const b = await submit(keyOf(0), better);
    expect(b.status).toBe(200);
    expect(b.body.alreadyPlayed).toBe(true);
    expect(b.body.result.score).toBe(a.body.result.score);
    const lb = await get<LeaderboardResponse>(`/api/leaderboard?date=${keyOf(0)}`);
    expect(lb.body.players).toBe(1);
    expect(lb.body.top[0]?.score).toBe(a.body.result.score);
  });

  it('forged / malformed runs → 400 and nothing is stored', async () => {
    const good = movesFor(keyOf(0), 4);
    const bad: unknown[] = [
      [{ path: [0, 0], t: 1000 }], // reuses a tile
      [{ path: [0, 35], t: 1000 }],
      [{ ...good[0]!, t: 99_999_999 }],
      [good[0], { ...good[1]!, t: good[0]!.t + 5 }], // faster than 120 ms
      [good[0], good[0]],
      new Array(401).fill(good[0]),
      'not-an-array',
      [{ path: 'x', t: 1 }],
    ];
    for (const moves of bad) {
      const r = await submit(keyOf(0), moves);
      expect(r.status, JSON.stringify(moves).slice(0, 60)).toBe(400);
      expect(r.body.status).toBe('error');
    }
    expect((await post('/api/submit', '{not json')).status).toBe(400);
    const lb = await get<LeaderboardResponse>(`/api/leaderboard?date=${keyOf(0)}`);
    expect(lb.body.players).toBe(0);
    // and the user can still play legitimately afterwards
    expect((await submit(keyOf(0), good)).status).toBe(200);
  });

  it('logged-out submit is rejected', async () => {
    as(null);
    const r = await submit(keyOf(0), movesFor(keyOf(0), 2));
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
  });

  it('wrong, old or future dateKey is rejected', async () => {
    for (const k of [keyOf(-1), keyOf(1), 'garbage', '2026-13-45']) {
      const r = await submit(k, movesFor(keyOf(0), 2));
      expect(r.status, k).toBeGreaterThanOrEqual(400);
      expect(r.status, k).toBeLessThan(500);
    }
    // moves valid for yesterday's board, submitted as today's: replay mismatch
    const r = await submit(keyOf(0), movesFor(keyOf(-1), 3));
    expect(r.status).toBe(400);
  });

  it('post bound to a different puzzle than today rejects ranked submit', async () => {
    postDate = keyOf(-1);
    const r = await submit(keyOf(0), movesFor(keyOf(0), 2));
    expect(r.status).toBeGreaterThanOrEqual(400);
    const r2 = await submit(keyOf(-1), movesFor(keyOf(-1), 2));
    expect(r2.status).toBe(200); // v2.0: archive posts rank on their own date
  });
});

describe('streaks', () => {
  const playDay = async (offset: number, name = 'alice') => {
    as(name);
    nowMs = at(offset);
    return (await submit(keyOf(offset), movesFor(keyOf(offset), 2))).body;
  };

  it('consecutive days increment, a gap resets to 1, best is kept', async () => {
    expect((await playDay(0)).streak).toMatchObject({ current: 1, best: 1 });
    expect((await playDay(1)).streak).toMatchObject({ current: 2, best: 2 });
    expect((await playDay(2)).streak).toMatchObject({ current: 3, best: 3 });
    const gap = await playDay(5); // skipped days 3 and 4
    expect(gap.streak).toMatchObject({ current: 1, best: 3, lastDate: keyOf(5) });
    expect((await playDay(6)).streak).toMatchObject({ current: 2, best: 3 });
  });

  it('streak is per user and shows in /api/init', async () => {
    await playDay(0);
    await playDay(1);
    as('bob');
    nowMs = at(1);
    const bob = await get<InitResponse>('/api/init');
    expect(bob.body.streak.current).toBe(0);
    as('alice');
    const alice = await get<InitResponse>('/api/init');
    expect(alice.body.streak).toMatchObject({ current: 2, best: 2 });
  });

  it('a rejected submit does not touch the streak', async () => {
    await playDay(0);
    nowMs = at(1);
    await submit(keyOf(1), [{ path: [0, 35], t: 1000 }]);
    const init = await get<InitResponse>('/api/init');
    expect(init.body.streak).toMatchObject({ current: 1, lastDate: keyOf(0) });
  });
});

describe('leaderboard', () => {
  const names = ['carol', 'alice', 'erin', 'bob', 'dave'];
  // moves counts chosen so scores are strictly increasing: bob 2 < alice 4 < carol 6 < dave 8 < erin 10 (by index below)
  const plan: Record<string, number> = { bob: 2, alice: 4, carol: 6, dave: 8, erin: 10 };

  it('orders 5 users by score, ranks/percentiles are consistent, `me` is set', async () => {
    for (const n of names) {
      as(n);
      const r = await submit(keyOf(0), movesFor(keyOf(0), plan[n]!));
      expect(r.status).toBe(200);
    }
    as('alice');
    const { status, body } = await get<LeaderboardResponse>(`/api/leaderboard?date=${keyOf(0)}`);
    expect(status).toBe(200);
    expect(body).toMatchObject({ type: 'leaderboard', dateKey: keyOf(0), players: 5 });
    expect(body.top.map((e) => e.username)).toEqual(['erin', 'dave', 'carol', 'alice', 'bob']);
    expect(body.top.map((e) => e.rank)).toEqual([1, 2, 3, 4, 5]);
    const scores = body.top.map((e) => e.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
    expect(new Set(scores).size).toBe(5);
    expect(body.me).toMatchObject({ username: 'alice', rank: 4 });

    const init = await get<InitResponse>('/api/init');
    expect(init.body.played).toMatchObject({ rank: 4, total: 5, percentile: 80 });
    expect(init.body.top).toHaveLength(5);
    as('erin');
    expect((await get<InitResponse>('/api/init')).body.played).toMatchObject({ rank: 1, percentile: 20 });
    as('bob');
    expect((await get<InitResponse>('/api/init')).body.played).toMatchObject({ rank: 5, percentile: 100 });
  });

  it('returns only the top 10 when more users play, me still resolved', async () => {
    for (let i = 0; i < 12; i++) {
      as(`user${i}`);
      await submit(keyOf(0), movesFor(keyOf(0), i + 1));
    }
    as('user0');
    const { body } = await get<LeaderboardResponse>(`/api/leaderboard?date=${keyOf(0)}`);
    expect(body.players).toBe(12);
    expect(body.top).toHaveLength(10);
    expect(body.top[0]?.username).toBe('user11');
    expect(body.me?.rank).toBe(12);
  });

  it('is per day: yesterday and today do not mix; empty day is empty; logged-out gets me=null', async () => {
    await submit(keyOf(0), movesFor(keyOf(0), 3));
    nowMs = at(1);
    const today = await get<LeaderboardResponse>(`/api/leaderboard?date=${keyOf(1)}`);
    expect(today.body.players).toBe(0);
    const yesterday = await get<LeaderboardResponse>(`/api/leaderboard?date=${keyOf(0)}`);
    expect(yesterday.body.players).toBe(1);
    as(null);
    expect((await get<LeaderboardResponse>(`/api/leaderboard?date=${keyOf(0)}`)).body.me).toBeNull();
  });
});

describe('POST /api/comment', () => {
  const card = 'SumChain #1 🔟 Classic Ten\n🔥 1,234 pts · #4 · Top 3%\n⛓️ Best chain 5 · ⚡ Combo x3\n🟨🟧🟥🟥🟧🟨';
  const comment = (text: unknown) => post<CommentResponse & ErrorResponse>('/api/comment', { text });
  const rejected = (r: { status: number; body: Partial<CommentResponse & ErrorResponse> }) =>
    r.status >= 400 || r.body.ok === false;

  it('posts a valid share card once', async () => {
    const r = await comment(card);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ type: 'comment', ok: true });
    expect(comments).toHaveLength(1);
    expect(comments[0]).toContain('SumChain #1');
  });

  it('rejects empty, oversized, non-card and non-string text without calling Reddit', async () => {
    for (const t of ['', '   ', 'hello world', `SumChain #1 ${'x'.repeat(500)}`, 42, null]) {
      expect(rejected(await comment(t)), String(t).slice(0, 20)).toBe(true);
    }
    expect(comments).toHaveLength(0);
  });

  it('rate limit: 1 per user per day, others and next day are fine', async () => {
    expect((await comment(card)).body.ok).toBe(true);
    expect(rejected(await comment(card))).toBe(true);
    expect(comments).toHaveLength(1);
    as('bob');
    expect((await comment(card)).body.ok).toBe(true);
    as('alice');
    nowMs = at(1);
    expect((await comment(card)).body.ok).toBe(true);
    expect(comments).toHaveLength(3);
  });

  it('logged-out is rejected; app without postComment answers ok:false', async () => {
    as(null);
    expect(rejected(await comment(card))).toBe(true);
    const bare = createApp({
      store: memoryStore(), getUsername: async () => 'alice', getPostDateKey: async () => null, now: () => nowMs,
    });
    const res = await bare.request('/api/comment', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: card }),
    });
    const body = (await res.json()) as CommentResponse;
    expect(body.ok).toBe(false);
  });
});
