// v2.1: par, yesterday's podium, crowd chain stat, GET /api/run (race/watch any row), POST /api/subscribe.
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app';
import { memoryStore, type Store } from '../src/server/core/store';
import {
  applyMove, createDailyGame, dateKeyOf, findChain, NO_MODS, parFor, parRun, replay, ruleFor, type Move,
} from '../src/shared/engine';
import type {
  BoardMods, ErrorResponse, InitResponse, RunResponse, SubmitResponse, SubscribeResponse,
} from '../src/shared/api';

const at = (dayOffset: number, hour = 12) => Date.UTC(2026, 10, 25 + dayOffset, hour);
const keyOf = (dayOffset: number) => dateKeyOf(at(dayOffset));
const movesFor = (dateKey: string, n: number, mods: BoardMods = NO_MODS): Move[] => {
  const s = createDailyGame(dateKey, mods);
  for (let i = 0; i < n; i++) applyMove(s, findChain(s)!, 1000 + i * 1000);
  return s.moves;
};

let user: string | null;
let nowMs: number;
let postDate: string | null;
let store: Store;
let subscribeFails: boolean;
let subscribed: number;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  user = 'alice';
  nowMs = at(0);
  postDate = null;
  store = memoryStore();
  subscribeFails = false;
  subscribed = 0;
  app = createApp({
    store,
    getUsername: async () => user,
    getPostDateKey: async () => postDate,
    now: () => nowMs,
    getAvatarUrl: async (u) => (u === 'bob' ? undefined : `https://i.redd.it/${u}.png`),
    subscribe: async () => {
      if (subscribeFails) throw new Error('reddit down');
      subscribed++;
    },
  });
});

const get = async <T>(path: string) => {
  const res = await app.request(path);
  return { status: res.status, body: (await res.json()) as T };
};
const post = async <T>(path: string, payload: unknown) => {
  const res = await app.request(path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
  });
  return { status: res.status, body: (await res.json()) as T };
};
const submit = (dateKey: string, moves: Move[]) => post<SubmitResponse & ErrorResponse>('/api/submit', { dateKey, moves });
const init = async () => (await get<InitResponse>('/api/init')).body;
const run = (name: string) => get<RunResponse & ErrorResponse>(`/api/run?player=${name}`);
const as = async <T>(name: string | null, fn: () => Promise<T>): Promise<T> => {
  const prev = user;
  user = name;
  try {
    return await fn();
  } finally {
    user = prev;
  }
};

describe('par', () => {
  const dates = Array.from({ length: 7 }, (_, i) => keyOf(i)); // one of each rule

  it('is deterministic, bounded, beatable and replays as a legal run', () => {
    for (const d of dates) {
      const t0 = performance.now();
      const par = parFor(d, NO_MODS);
      const ms = performance.now() - t0;
      expect(ms).toBeLessThan(150);
      expect(parFor(d, NO_MODS)).toEqual(par);
      expect(par.windows).toHaveLength(Math.ceil(ruleFor(d).durationMs / 10_000));
      expect(par.windows.reduce((a, b) => a + b, 0)).toBe(par.score);
      // A real run the server would accept, at a steady human pace (PAR_PACE_MS).
      const s = parRun(d, NO_MODS);
      const checked = replay(d, s.moves, NO_MODS);
      expect(checked.ok && checked.state.score).toBe(par.score);
      expect(ruleFor(d).durationMs / s.moves.length).toBeGreaterThan(2_300);
      expect(par.score).toBeLessThan(9_600); // beatable: under the seeded #1 (sum_queen ≈ 9.6k) on every rule
      console.log(`par ${d} ${ruleFor(d).id}: ${par.score} (${ms.toFixed(1)} ms)`);
    }
  });

  it('follows the mods: a boosted board has its own par', () => {
    const boosted: BoardMods = { bonus: 'super', twist: 'gold', twistBy: 'x' };
    expect(parFor(keyOf(0), boosted)).toEqual(parFor(keyOf(0), boosted));
    expect(parFor(keyOf(0), boosted).score).not.toBe(parFor(keyOf(0)).score);
  });

  it('init serves the cached par and computes it once per date', async () => {
    const first = await init();
    expect(first.par).toEqual(parFor(keyOf(0), first.mods));
    const raw = await store.get(`sc:par:${keyOf(0)}`);
    expect(raw).toBeDefined();
    // Plant a marker in the cache: init must read it instead of recomputing.
    const cached = JSON.parse(raw!);
    await store.set(`sc:par:${keyOf(0)}`, JSON.stringify({ ...cached, par: { score: 1, windows: [1] } }));
    expect((await init()).par).toEqual({ score: 1, windows: [1] });
  });
});

describe("yesterday's podium", () => {
  it('is null when nobody played the day before', async () => {
    expect((await init()).yesterday).toBeNull();
  });

  it('lists the top 3 of the previous day with cached avatars', async () => {
    nowMs = at(-1);
    for (const [name, n] of [['alice', 2], ['bob', 5], ['carol', 3], ['dave', 1]] as const)
      await as(name, () => submit(keyOf(-1), movesFor(keyOf(-1), n)));
    nowMs = at(0);
    const y = (await init()).yesterday!;
    expect(y).toMatchObject({ dateKey: keyOf(-1), dayNumber: 0 }); // the eve of puzzle #1
    expect(y.top.map((e) => e.username)).toEqual(['bob', 'carol', 'alice']);
    expect(y.top.map((e) => e.rank)).toEqual([1, 2, 3]);
    expect(y.top[0]!.avatarUrl).toBeUndefined(); // bob has no Snoovatar
    expect(y.top[1]!.avatarUrl).toBe('https://i.redd.it/carol.png');
  });

  it("an archive post shows the podium of the day before its own date", async () => {
    postDate = keyOf(2);
    nowMs = at(2);
    expect((await as('bob', () => submit(keyOf(2), movesFor(keyOf(2), 2)))).status).toBe(200);
    postDate = keyOf(3);
    nowMs = at(6);
    const i = await init();
    expect(i.dateKey).toBe(keyOf(3));
    expect(i.yesterday).toMatchObject({ dateKey: keyOf(2), top: [{ username: 'bob', rank: 1 }] });
  });
});

describe('chainBeatPct', () => {
  const seed = async (name: string, chain: number) => {
    await store.zAdd(`sc:lb:${keyOf(0)}`, { member: name, score: 1 });
    await store.zAdd(`sc:chains:${keyOf(0)}`, { member: name, score: chain });
  };

  it('is omitted when the viewer is the only player', async () => {
    const r = await submit(keyOf(0), movesFor(keyOf(0), 3));
    expect(r.body.result.chainBeatPct).toBeUndefined();
  });

  it('counts only strictly shorter chains among the other players (ties do not count)', async () => {
    const moves = movesFor(keyOf(0), 3);
    const s = createDailyGame(keyOf(0));
    for (const m of moves) applyMove(s, m.path, m.t);
    await seed('bob', s.bestChain - 1); // shorter
    await seed('carol', s.bestChain); // tie
    await seed('dave', s.bestChain + 1); // longer
    const r = await submit(keyOf(0), moves);
    expect(r.body.result.bestChain).toBe(s.bestChain);
    expect(r.body.result.chainBeatPct).toBe(33); // 1 of 3 others
    expect((await init()).played?.chainBeatPct).toBe(33);
  });

  it('is omitted for a result stored before v2.1 (no chains entry)', async () => {
    await seed('bob', 2);
    await store.set(`sc:result:${keyOf(0)}:alice`, JSON.stringify({ score: 5, bestChain: 4, maxCombo: 0, windows: [5] }));
    await store.zAdd(`sc:lb:${keyOf(0)}`, { member: 'alice', score: 5 });
    expect((await init()).played?.chainBeatPct).toBeUndefined();
  });
});

describe('GET /api/run', () => {
  const mods: BoardMods = { bonus: 'gold', twist: 'combo', twistBy: 'zed' };
  beforeEach(async () => {
    await store.set(`sc:mods:${keyOf(0)}`, JSON.stringify(mods));
    await as('bob', () => submit(keyOf(0), movesFor(keyOf(0), 5, mods)));
  });

  it('400 for an invalid name, 404 when that player has no run', async () => {
    expect((await run('not%20a%20name')).status).toBe(400);
    expect((await get<ErrorResponse>('/api/run')).status).toBe(400);
    expect((await run('nobody')).status).toBe(404);
  });

  const RANK_FIRST = "Finish this puzzle's ranked run to watch replays";
  const hiddenAs = async (name: string | null, reason: string) => {
    const r = await as(name, () => run('bob'));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ type: 'run', dateKey: keyOf(0), moves: null, mods, hiddenReason: reason });
    // The ghost pace still comes through: it can't be replayed into a submission.
    expect(r.body.rival).toMatchObject({ username: 'bob', source: 'pick', score: expect.any(Number) });
    expect(r.body.rival.windows.length).toBeGreaterThan(0);
  };

  it('hides the moves from logged-out viewers', () =>
    hiddenAs(null, "Log in and finish this puzzle's ranked run to watch replays"));

  it('hides the moves from a viewer who can still rank today', () => hiddenAs('alice', RANK_FIRST));

  it('hides the moves from a viewer who can still rank an archive post', async () => {
    postDate = keyOf(0);
    nowMs = at(2);
    await hiddenAs('alice', RANK_FIRST);
  });

  it('serves the moves to a played or forfeited viewer; they replay to the stored score', async () => {
    const check = (r: { body: RunResponse }) => {
      expect(r.body.moves).not.toBeNull();
      expect(r.body.hiddenReason).toBeUndefined();
      expect(r.body.mods).toEqual(mods);
      const checked = replay(r.body.dateKey, r.body.moves, r.body.mods);
      expect(checked.ok && checked.state.score).toBe(r.body.rival.score);
    };
    check(await as('bob', () => run('bob')));
    await as('carol', () => post('/api/start', { dateKey: keyOf(0) })); // started, never submitted = forfeited
    check(await as('carol', () => run('bob')));
    await submit(keyOf(0), movesFor(keyOf(0), 2, mods));
    check(await run('bob'));
  });

  it('a run stored before v2.1 has moves null without a hidden reason', async () => {
    await store.set(`sc:result:${keyOf(0)}:old`, JSON.stringify({ score: 5, bestChain: 2, maxCombo: 0, windows: [5] }));
    const r = await as('bob', () => run('old'));
    expect(r.body.moves).toBeNull();
    expect(r.body.hiddenReason).toBeUndefined();
  });
});

describe('POST /api/subscribe', () => {
  it('401 when logged out', async () => {
    expect((await as(null, () => post('/api/subscribe', {}))).status).toBe(401);
    expect((await as(null, init)).subscribed).toBe(false);
  });

  it('subscribes once tapped and init reports it', async () => {
    expect((await init()).subscribed).toBe(false);
    const r = await post<SubscribeResponse>('/api/subscribe', {});
    expect(r).toEqual({ status: 200, body: { type: 'subscribe', ok: true } });
    expect(subscribed).toBe(1);
    expect((await init()).subscribed).toBe(true);
  });

  it('a Reddit failure is ok:false with a message, never a 500', async () => {
    subscribeFails = true;
    const r = await post<SubscribeResponse>('/api/subscribe', {});
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(false);
    expect(r.body.message).toBeTruthy();
    expect((await init()).subscribed).toBe(false);
  });
});

describe('payload sizes', () => {
  it('init and submit stay small and never carry the stored moves', async () => {
    nowMs = at(-1);
    for (const name of ['bob', 'carol', 'dave']) await as(name, () => submit(keyOf(-1), movesFor(keyOf(-1), 8)));
    nowMs = at(0);
    for (let i = 0; i < 12; i++) await as(`p${i}`, () => submit(keyOf(0), movesFor(keyOf(0), 8)));
    const s = await submit(keyOf(0), movesFor(keyOf(0), 8));
    const i = await init();
    expect(s.body.result).not.toHaveProperty('moves');
    expect(i.played).not.toHaveProperty('moves');
    expect(JSON.stringify(s.body).length).toBeLessThan(4_000);
    expect(JSON.stringify(i).length).toBeLessThan(6_000);
  });
});
