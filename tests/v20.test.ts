// v2.0: archive ranking + midnight grace, start lock, flair opt-in, board mods, champion's pick, rival, recap.
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp, MIN_PLAY_SLACK_MS, recapText, START_SLACK_MS } from '../src/server/app';
import { memoryStore, type Store } from '../src/server/core/store';
import {
  applyMods, applyMove, createDailyGame, END_GRACE_MS, dateKeyOf, findChain, NO_MODS, replay, ruleFor, RULES, shareText,
  type Move,
} from '../src/shared/engine';
import type {
  BoardMods, CommentResponse, ErrorResponse, FlairResponse, InitResponse, LeaderboardResponse, StartResponse,
  SubmitResponse, TwistResponse,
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
let flairs: [string, string][];
let comments: string[];
let lookups: string[];
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  user = 'alice';
  nowMs = at(0);
  postDate = null;
  store = memoryStore();
  flairs = [];
  comments = [];
  lookups = [];
  app = createApp({
    store,
    getUsername: async () => user,
    getPostDateKey: async () => postDate,
    now: () => nowMs,
    postComment: async (text) => {
      comments.push(text);
      return {};
    },
    setUserFlair: async (u, text) => void flairs.push([u, text]),
    getAvatarUrl: async (u) => {
      lookups.push(u);
      return u === 'bob' ? undefined : `https://i.redd.it/${u}.png`;
    },
    getTodayPostId: async () => 't3_today',
  });
});

const get = async <T>(path: string) => (await (await app.request(path)).json()) as T;
const post = async <T>(path: string, payload: unknown) => {
  const res = await app.request(path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
  });
  return { status: res.status, body: (await res.json()) as T };
};
const submit = (dateKey: string, moves: Move[]) => post<SubmitResponse & ErrorResponse>('/api/submit', { dateKey, moves });
const init = (query = '') => get<InitResponse>(`/api/init${query}`);

describe('P0-1 archive ranking + midnight grace', () => {
  it('archive post ranks on its own date: leaderboard + goal, today untouched', async () => {
    postDate = keyOf(-3);
    const r = await submit(keyOf(-3), movesFor(keyOf(-3), 4));
    expect(r.status).toBe(200);
    expect(r.body.result).toMatchObject({ rank: 1, total: 1 });
    expect(r.body.communityGoal.cleared).toBeGreaterThan(0);
    expect((await get<LeaderboardResponse>(`/api/leaderboard?date=${keyOf(-3)}`)).players).toBe(1);
    expect((await get<LeaderboardResponse>(`/api/leaderboard?date=${keyOf(0)}`)).players).toBe(0);
    const i = await init();
    expect(i).toMatchObject({ dateKey: keyOf(-3), ranked: false, streakEligible: false, todayPostId: 't3_today' });
    expect(i.todayDayNumber).toBe(1);
  });

  it('archive run touches neither streak nor flair, even when opted in', async () => {
    await post('/api/flair', { optIn: true });
    postDate = keyOf(-3);
    const r = await submit(keyOf(-3), movesFor(keyOf(-3), 3));
    expect(r.body.streak).toMatchObject({ current: 0, lastDate: null });
    expect(flairs).toEqual([]);
  });

  it('a future or mismatched date is rejected with a human message', async () => {
    postDate = keyOf(-3);
    const r = await submit(keyOf(0), movesFor(keyOf(0), 2));
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/different post/);
    postDate = null;
    const f = await submit(keyOf(1), movesFor(keyOf(1), 2));
    expect(f.body.message).toMatch(/hasn’t started/);
  });

  it('yesterday’s run within durationMs + 5 s of midnight extends the streak; later it does not', async () => {
    nowMs = at(-2);
    await submit(keyOf(-2), movesFor(keyOf(-2), 2));
    const limit = at(0, 0) + ruleFor(keyOf(-1)).durationMs + 5_000;
    nowMs = limit - 1_000;
    postDate = null; // local preview: only the grace window can still accept yesterday
    const ok = await submit(keyOf(-1), movesFor(keyOf(-1), 2));
    expect(ok.status).toBe(200);
    expect(ok.body.streak).toMatchObject({ current: 2, lastDate: keyOf(-1) });

    user = 'bob';
    nowMs = limit + 1_000;
    const late = await submit(keyOf(-1), movesFor(keyOf(-1), 2));
    expect(late.status).toBe(400);
    expect(late.body.message).toMatch(/closed/);
    postDate = keyOf(-1); // on its own post it still ranks, as an archive run
    const archive = await submit(keyOf(-1), movesFor(keyOf(-1), 2));
    expect(archive.status).toBe(200);
    expect(archive.body.streak.lastDate).toBeNull();
  });

  it('a grace run never rewinds a streak that already includes today', async () => {
    nowMs = at(0, 0) + 1_000;
    await submit(keyOf(0), movesFor(keyOf(0), 2));
    postDate = keyOf(-1);
    const r = await submit(keyOf(-1), movesFor(keyOf(-1), 2));
    expect(r.body.streak).toMatchObject({ current: 1, lastDate: keyOf(0) });
  });
});

describe('P0-2 start lock', () => {
  it('start → reload shows forfeited, not ranked; the same run can still submit', async () => {
    expect((await init()).ranked).toBe(true);
    const s = await post<StartResponse>('/api/start', { dateKey: keyOf(0) });
    expect(s.body).toEqual({ type: 'start', ok: true });
    expect((await post<StartResponse>('/api/start', { dateKey: keyOf(0) })).body.ok).toBe(true); // idempotent
    expect(await init()).toMatchObject({ ranked: false, forfeited: true, played: null });
    nowMs += 3_000; // the 3 moves end at t = 3 s
    const r = await submit(keyOf(0), movesFor(keyOf(0), 3));
    expect(r.status).toBe(200);
    expect(await init()).toMatchObject({ ranked: false, forfeited: false });
  });

  it('a started run submitted within duration + end grace + 60 s is accepted', async () => {
    await post('/api/start', { dateKey: keyOf(0) });
    nowMs += ruleFor(keyOf(0)).durationMs + END_GRACE_MS + START_SLACK_MS;
    expect((await submit(keyOf(0), movesFor(keyOf(0), 2))).status).toBe(200);
  });

  it('a started run submitted after the deadline is rejected and nothing is stored', async () => {
    await post('/api/start', { dateKey: keyOf(0) });
    nowMs += ruleFor(keyOf(0)).durationMs + END_GRACE_MS + START_SLACK_MS + 1;
    const r = await submit(keyOf(0), movesFor(keyOf(0), 2));
    expect(r.status).toBe(400);
    expect(r.body.message).toBe('This run already ended, so it can no longer be ranked');
    expect((await get<LeaderboardResponse>(`/api/leaderboard?date=${keyOf(0)}`)).players).toBe(0);
  });

  it('a run submitted faster than it was played is rejected (10 s slack)', async () => {
    await post('/api/start', { dateKey: keyOf(0) });
    const moves = movesFor(keyOf(0), 15);
    const lastT = moves[moves.length - 1]!.t;
    expect(lastT).toBeGreaterThan(MIN_PLAY_SLACK_MS);
    nowMs += lastT - MIN_PLAY_SLACK_MS - 1;
    const r = await submit(keyOf(0), moves);
    expect(r.status).toBe(400);
    expect(r.body.message).toBe('This run finished faster than it was played');
    nowMs += 1;
    expect((await submit(keyOf(0), moves)).status).toBe(200);
  });

  it('S2 over-credit: a run started after midnight on yesterday’s post never extends the streak', async () => {
    nowMs = at(-2);
    await submit(keyOf(-2), movesFor(keyOf(-2), 2));
    postDate = keyOf(-1);
    nowMs = at(0, 0) + 2_000; // 00:00:02
    await post('/api/start', { dateKey: keyOf(-1) });
    nowMs += 60_000;
    const r = await submit(keyOf(-1), movesFor(keyOf(-1), 2));
    expect(r.status).toBe(200);
    expect(r.body.streak).toMatchObject({ current: 0, lastDate: keyOf(-2) });
  });

  it('S2 under-credit: a run started at 23:59:59.5 counts even when its submit lands at 00:01:05', async () => {
    postDate = keyOf(-1);
    nowMs = at(0, 0) - 500;
    await post('/api/start', { dateKey: keyOf(-1) });
    nowMs = at(0, 0) + 65_000;
    const r = await submit(keyOf(-1), movesFor(keyOf(-1), 2));
    expect(r.status).toBe(200);
    expect(r.body.streak).toMatchObject({ current: 1, lastDate: keyOf(-1) });
  });

  it('logged out → 401; unrankable date → ok:false and no lock', async () => {
    user = null;
    expect((await post('/api/start', { dateKey: keyOf(0) })).status).toBe(401);
    user = 'alice';
    expect((await post<StartResponse>('/api/start', { dateKey: keyOf(1) })).body.ok).toBe(false);
    expect((await post('/api/start', { dateKey: 'nope' })).status).toBe(400);
  });
});

describe('P0-2 viewer avatar', () => {
  it('looks the avatar up once, then serves it from cache (misses cached too)', async () => {
    expect((await init()).myAvatarUrl).toBe('https://i.redd.it/alice.png');
    expect((await init()).myAvatarUrl).toBe('https://i.redd.it/alice.png');
    user = 'bob';
    expect((await init()).myAvatarUrl).toBeUndefined();
    await init();
    expect(lookups).toEqual(['alice', 'bob']);
  });
});

describe('P0-3 flair opt-in + comment attribution', () => {
  it('flair is off by default: no setUserFlair call', async () => {
    expect((await init()).flairOptIn).toBe(false);
    await submit(keyOf(0), movesFor(keyOf(0), 2));
    expect(flairs).toEqual([]);
  });

  it('opting in after today’s run applies the flair now; later ranked runs refresh it', async () => {
    await submit(keyOf(0), movesFor(keyOf(0), 2));
    const on = await post<FlairResponse>('/api/flair', { optIn: true });
    expect(on.body).toEqual({ type: 'flair', optIn: true, applied: true });
    expect((await init()).flairOptIn).toBe(true);
    nowMs = at(1);
    await submit(keyOf(1), movesFor(keyOf(1), 2));
    expect(flairs).toEqual([['alice', '✨ Spark · 1d'], ['alice', '✨ Spark · 2d']]);
    expect((await post<FlairResponse>('/api/flair', { optIn: false })).body.applied).toBe(false);
    expect((await post('/api/flair', { optIn: 'yes' })).status).toBe(400);
  });

  it('appends "— u/<user>" to the server-built card; limit is per post date', async () => {
    await submit(keyOf(0), []);
    const card = shareText(createDailyGame(keyOf(0)), 1, { rank: 1, total: 1 });
    const first = await post<CommentResponse>('/api/comment', {});
    expect(first.body).toMatchObject({ ok: true, text: `${card}\n\n— u/alice` });
    expect(comments[0]).toBe(`${card}\n\n— u/alice`);
    expect((await post<CommentResponse>('/api/comment', {})).status).toBe(429);
    postDate = keyOf(-3); // a different (archive) post on the same day is a separate limit
    expect((await post<CommentResponse>('/api/comment', {})).status).toBe(404); // not played there yet
    await submit(keyOf(-3), []);
    expect((await post<CommentResponse>('/api/comment', {})).body.ok).toBe(true);
  });
});

describe('P1-2 board mods', () => {
  it('applyMods numbers are fixed and deterministic', () => {
    const classic = RULES[0]!;
    expect(applyMods(classic, NO_MODS)).toEqual(classic);
    expect(applyMods(classic, { bonus: 'gold', twist: null, twistBy: null })).toMatchObject({ goldEvery: 16, comboWindowMs: 2500 });
    expect(applyMods(classic, { bonus: 'super', twist: null, twistBy: null })).toMatchObject({ goldEvery: 14, comboWindowMs: 3000 });
    expect(applyMods(classic, { bonus: 'none', twist: 'combo', twistBy: 'x' })).toMatchObject({ goldEvery: 18, comboWindowMs: 3000 });
    expect(applyMods(RULES[1]!, { bonus: 'super', twist: 'gold', twistBy: 'x' }).goldEvery).toBe(4);
    const mods: BoardMods = { bonus: 'gold', twist: 'gold', twistBy: 'x' };
    expect(createDailyGame(keyOf(0), mods).cells).toEqual(createDailyGame(keyOf(0), mods).cells);
  });

  it('freezes today’s mods once; later goal/twist changes do not move them; replay uses them', async () => {
    await store.set(`sc:goal:${keyOf(-1)}`, '600');
    await store.set(`sc:twist:${keyOf(0)}`, JSON.stringify({ twist: 'gold', pickedBy: 'carol' }));
    const mods = (await init()).mods;
    expect(mods).toEqual({ bonus: 'gold', twist: 'gold', twistBy: 'carol' });
    await store.set(`sc:goal:${keyOf(-1)}`, '9000');
    await store.set(`sc:twist:${keyOf(0)}`, JSON.stringify({ twist: 'combo', pickedBy: 'dave' }));
    expect((await init()).mods).toEqual(mods);

    const client = createDailyGame(keyOf(0), mods);
    for (let i = 0; i < 10; i++) applyMove(client, findChain(client)!, 1000 + i * 1000);
    const plain = replay(keyOf(0), client.moves, NO_MODS); // the gold boost really changes the outcome
    expect(plain.ok && plain.state.score === client.score).toBe(false);
    expect(createDailyGame(keyOf(0), mods).cells).not.toEqual(createDailyGame(keyOf(0)).cells);
    const r = await submit(keyOf(0), client.moves);
    expect(r.status).toBe(200);
    expect(r.body.result.score).toBe(client.score);
  });

  it('archive dates without a snapshot get NO_MODS', async () => {
    await store.set(`sc:goal:${keyOf(-4)}`, '9000');
    postDate = keyOf(-3);
    expect((await init()).mods).toEqual(NO_MODS);
  });
});

describe('P1-2 champion’s pick', () => {
  it('only today’s #1 can pick; the pick lands on tomorrow’s frozen mods', async () => {
    await submit(keyOf(0), movesFor(keyOf(0), 8));
    user = 'bob';
    await submit(keyOf(0), movesFor(keyOf(0), 2));
    expect((await init()).champion).toEqual({ canPick: false, picked: null });
    const denied = await post<ErrorResponse>('/api/twist', { twist: 'gold' });
    expect(denied.status).toBe(403);
    expect(denied.body.message).toMatch(/#1/);

    user = 'alice';
    expect((await init()).champion.canPick).toBe(true);
    expect((await post('/api/twist', { twist: 'nope' })).status).toBe(400);
    const ok = await post<TwistResponse>('/api/twist', { twist: 'combo' });
    expect(ok.body.champion).toEqual({ canPick: true, picked: 'combo' });
    expect((await init()).champion.picked).toBe('combo');

    postDate = keyOf(-3); // never from an archive post
    expect((await post('/api/twist', { twist: 'gold' })).status).toBe(403);
    postDate = null;
    nowMs = at(1);
    expect((await init()).mods).toMatchObject({ twist: 'combo', twistBy: 'alice' });
  });
});

describe('P1-1 rival', () => {
  it('challenger with a result → challenge; else top that is not me; never self', async () => {
    user = 'carol';
    await submit(keyOf(0), movesFor(keyOf(0), 9));
    user = 'bob';
    await submit(keyOf(0), movesFor(keyOf(0), 3));
    user = 'alice';
    const ch = await init('?challenger=bob');
    expect(ch.rival).toMatchObject({ username: 'bob', source: 'challenge' });
    expect(ch.rival?.windows.reduce((a, b) => a + b, 0)).toBe(ch.rival?.score);
    expect((await init('?challenger=ghost')).rival).toMatchObject({ username: 'carol', source: 'top', avatarUrl: 'https://i.redd.it/carol.png' });
    user = 'carol';
    expect((await init('?challenger=carol')).rival).toMatchObject({ username: 'bob', source: 'top' });
    user = 'alice';
    postDate = keyOf(-3);
    expect((await init()).rival).toBeNull();
  });
});

describe('P1-1 daily recap + P2-1 share text', () => {
  it('recap names yesterday’s #1, best chain and today’s twist; null when nobody played', async () => {
    expect(await recapText(store, keyOf(1))).toBeNull();
    await submit(keyOf(0), movesFor(keyOf(0), 5));
    await store.set(`sc:twist:${keyOf(1)}`, JSON.stringify({ twist: 'gold', pickedBy: 'alice' }));
    const text = await recapText(store, keyOf(1));
    expect(text).toMatch(/^🏆 Yesterday's #1 champion: \*\*alice\*\* with [\d,]+ pts \(best chain \d+\)\. Can anyone top them today\?/);
    expect(text).toContain('👑 Today\'s twist ✨ Extra Gold was picked by **alice**.');
    expect(text).not.toContain('u/');
  });

  it('never says "Top 100%" for last place or a lone #1', () => {
    const s = createDailyGame(keyOf(0));
    expect(shareText(s, 1, { rank: 3, total: 3 })).toContain('pts · #3\n');
    expect(shareText(s, 1, { rank: 2, total: 3 })).toContain('· #2 · Top 67%');
    expect(shareText(s, 1, { rank: 1, total: 1 })).toContain('pts · #1\n');
  });
});
