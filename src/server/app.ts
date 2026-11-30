import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type {
  BoardMods,
  ChampionState,
  CommentResponse,
  CommunityGoal,
  ErrorResponse,
  FlairResponse,
  InitResponse,
  LeaderboardEntry,
  LeaderboardResponse,
  MyResult,
  Par,
  Rival,
  RunResponse,
  StartResponse,
  Streak,
  SubmitResponse,
  SubscribeResponse,
  TwistId,
  TwistResponse,
  Yesterday,
} from '../shared/api';
import {
  applyMods,
  bestChain,
  dateKeyOf,
  flairFor,
  dayNumberOf,
  END_GRACE_MS,
  NO_MODS,
  parFor,
  replay,
  ruleFor,
  shareTextFrom,
  shareWindows,
  type Move,
} from '../shared/engine';
import { bonusFor, goalProgress } from '../shared/community';
import type { Store } from './core/store';

export type AppDeps = {
  store: Store;
  getUsername: () => Promise<string | null>;
  getPostDateKey: () => Promise<string | null>;
  now: () => number;
  postComment?: (text: string) => Promise<{ url?: string }>;
  // Reddit-native hooks (Devvit runtime only). Failures never fail a request.
  getSubredditName?: () => Promise<string | null>;
  setUserFlair?: (username: string, text: string) => Promise<void>;
  getAvatarUrl?: (username: string) => Promise<string | undefined>;
  getTodayPostId?: () => Promise<string | null>;
  subscribe?: () => Promise<void>; // runs as the viewer
};

type SavedResult = Pick<
  MyResult,
  'score' | 'bestChain' | 'maxCombo' | 'windows'
> & { best?: MyResult['best']; moves?: Move[] }; // moves: v2.1+ (accepted, replayed)
type TwistPick = { twist: TwistId; pickedBy: string };

const DAY_MS = 86_400_000;
/** A started run must be submitted within its duration + END_GRACE_MS + this network slack. */
export const START_SLACK_MS = 60_000;
/** Runs for yesterday's board still count for the streak this long past UTC midnight. */
export const MIDNIGHT_GRACE_MS = 5_000;
/**
 * A run can't be submitted sooner after its start than its last move's t minus this slack.
 * Generous on purpose: /api/start is fire-and-forget and may land seconds late on a cold start;
 * an instant solver submits ~0 s after start, so 10 s still catches it.
 */
export const MIN_PLAY_SLACK_MS = 10_000;
const emptyStreak = (): Streak => ({ current: 0, best: 0, lastDate: null });
const resultKey = (date: string, user: string): string =>
  `sc:result:${date}:${user}`;
const streakKey = (user: string): string => `sc:streak:${user}`;
const lbKey = (date: string): string => `sc:lb:${date}`;
const goalKey = (date: string): string => `sc:goal:${date}`;
const avatarKey = (user: string): string => `sc:avatar:${user}`;
const startKey = (date: string, user: string): string =>
  `sc:start:${date}:${user}`;
const flairOptInKey = (user: string): string => `sc:flairOptIn:${user}`;
const modsKey = (date: string): string => `sc:mods:${date}`;
const twistKey = (date: string): string => `sc:twist:${date}`;
const chainsKey = (date: string): string => `sc:chains:${date}`;
const parKey = (date: string): string => `sc:par:${date}`;
const joinedKey = (user: string): string => `sc:joined:${user}`;
const midnight = (date: string): number => Date.parse(`${date}T00:00:00Z`);
const shiftDay = (date: string, days: number): string =>
  dateKeyOf(midnight(date) + days * DAY_MS);
export const isDateKey = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(`${value}T00:00:00Z`)) &&
  dateKeyOf(Date.parse(`${value}T00:00:00Z`)) === value;
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
const isTwist = (value: unknown): value is TwistId =>
  value === 'gold' || value === 'combo';
const isUsername = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(value);
const TWIST_NAMES: Record<TwistId, string> = {
  gold: '✨ Extra Gold',
  combo: '⚡ Extended Combo',
};

/** Streak/flair count for today's board, or yesterday's within durationMs + 5 s past midnight. */
export const streakEligibleAt = (date: string, now: number): boolean => {
  const today = dateKeyOf(now);
  return (
    date === today ||
    (date === shiftDay(today, -1) &&
      now < midnight(today) + ruleFor(date).durationMs + MIDNIGHT_GRACE_MS)
  );
};

/** Daily recap for today's new post, or null when yesterday had no players. */
export const recapText = async (
  store: Store,
  today: string
): Promise<string | null> => {
  const yesterday = shiftDay(today, -1);
  const [first] = await store.zRange(lbKey(yesterday), 0, 0);
  if (!first) return null;
  const [raw, pickRaw] = await Promise.all([
    store.get(resultKey(yesterday, first.member)),
    store.get(twistKey(today)),
  ]);
  const saved: SavedResult | null = raw ? JSON.parse(raw) : null;
  const pick: TwistPick | null = pickRaw ? JSON.parse(pickRaw) : null;
  const chain = saved ? ` (best chain ${saved.bestChain})` : '';
  const lines = [
    `🏆 Yesterday's #${dayNumberOf(yesterday)} champion: **${first.member}** with ${first.score.toLocaleString('en-US')} pts${chain}. Can anyone top them today?`,
  ];
  if (pick)
    lines.push(
      `👑 Today's twist ${TWIST_NAMES[pick.twist]} was picked by **${pick.pickedBy}**.`
    );
  return lines.join('\n\n');
};

export const createApp = (deps: AppDeps): Hono => {
  const app = new Hono();
  const { store } = deps;
  const error = (message: string): ErrorResponse => ({
    status: 'error',
    message,
  });
  /** The puzzle date this post is bound to (null in local preview without ?date). */
  const boundDate = async (): Promise<string | null> => {
    const date = await deps.getPostDateKey();
    if (date !== null && !isDateKey(date))
      throw new Error('Invalid post puzzle date');
    return date;
  };
  const postDate = async (today: string): Promise<string> =>
    (await boundDate()) ?? today;
  /** Why `date` can't be played ranked on this post right now, or null if it can. */
  const rankError = async (
    date: string,
    now: number
  ): Promise<string | null> => {
    const today = dateKeyOf(now);
    if (date > today) return 'That puzzle hasn’t started yet.';
    const bound = await boundDate();
    if (bound !== null)
      return date === bound ? null : 'This run is for a different post’s puzzle.';
    return streakEligibleAt(date, now)
      ? null
      : 'That puzzle has closed. Open its own post to play it ranked.';
  };
  const streakFor = async (
    user: string | null,
    today: string
  ): Promise<Streak> => {
    const raw = user ? await store.get(streakKey(user)) : undefined;
    const saved: Streak = raw ? JSON.parse(raw) : emptyStreak();
    return saved.lastDate && saved.lastDate < shiftDay(today, -1)
      ? { ...saved, current: 0 }
      : saved;
  };
  const topFor = async (date: string, count = 10): Promise<LeaderboardEntry[]> => {
    const rows = await store.zRange(lbKey(date), 0, count - 1);
    const avatars = await Promise.all(
      rows.map((entry) => store.get(avatarKey(entry.member)))
    );
    return rows.map((entry, i) => {
      const avatarUrl = avatars[i];
      return {
        rank: i + 1,
        username: entry.member,
        score: entry.score,
        ...(avatarUrl ? { avatarUrl } : {}),
      };
    });
  };
  const goalFor = async (date: string): Promise<CommunityGoal> => {
    const [raw, sub] = await Promise.all([
      store.get(goalKey(date)),
      deps.getSubredditName?.().catch(() => null) ?? null,
    ]);
    return { ...goalProgress(Number(raw ?? 0)), subredditName: sub ?? '' };
  };
  // Best effort: a Reddit API hiccup must never cost a player their ranked run.
  const quietly = async <T>(
    what: string,
    fn: () => Promise<T>
  ): Promise<T | undefined> => {
    try {
      return await fn();
    } catch (err) {
      console.warn(`SumChain: ${what} failed`, err);
      return undefined;
    }
  };
  /** Looks the Snoovatar up on Reddit and caches it ('' = has none). */
  const refreshAvatar = (user: string): Promise<string | undefined> =>
    quietly('avatar lookup', async () => {
      if (!deps.getAvatarUrl) return undefined;
      const url = (await deps.getAvatarUrl(user)) ?? '';
      await store.set(avatarKey(user), url);
      return url;
    });
  const avatarOf = async (user: string): Promise<string | undefined> =>
    ((await store.get(avatarKey(user))) ?? (await refreshAvatar(user))) ||
    undefined;
  const applyFlair = async (user: string, streak: Streak): Promise<boolean> => {
    const flair = flairFor(streak.current);
    const { setUserFlair } = deps;
    if (!flair || !setUserFlair) return false;
    const done = await quietly('user flair', async () => {
      await setUserFlair(user, `${flair.emoji} ${flair.title} · ${streak.current}d`);
      return true;
    });
    return done ?? false;
  };
  const flairOptIn = async (user: string | null): Promise<boolean> =>
    user !== null && (await store.get(flairOptInKey(user))) === '1';
  /** Frozen per date the first time it is served as today; archive dates without a snapshot: NO_MODS. */
  const modsFor = async (date: string, today: string): Promise<BoardMods> => {
    const frozen = await store.get(modsKey(date));
    if (frozen) {
      const mods: BoardMods = JSON.parse(frozen);
      return mods;
    }
    if (date !== today) return NO_MODS;
    const [goalRaw, pickRaw] = await Promise.all([
      store.get(goalKey(shiftDay(date, -1))),
      store.get(twistKey(date)),
    ]);
    const pick: TwistPick | null = pickRaw ? JSON.parse(pickRaw) : null;
    const mods: BoardMods = {
      bonus: bonusFor(Number(goalRaw ?? 0)),
      twist: pick?.twist ?? null,
      twistBy: pick?.pickedBy ?? null,
    };
    await store.setIfAbsent(modsKey(date), JSON.stringify(mods));
    const winner: BoardMods = JSON.parse(
      (await store.get(modsKey(date))) ?? JSON.stringify(mods)
    );
    return winner;
  };
  /** Computed once per (date, mods); the mods tag only matters if a date's mods weren't frozen yet. */
  const parOf = async (date: string, mods: BoardMods): Promise<Par> => {
    const tag = JSON.stringify(mods);
    const raw = await store.get(parKey(date));
    const cached: { mods: string; par: Par } | null = raw ? JSON.parse(raw) : null;
    if (cached?.mods === tag) return cached.par;
    const par = parFor(date, mods);
    await store.set(parKey(date), JSON.stringify({ mods: tag, par }));
    return par;
  };
  const yesterdayFor = async (date: string): Promise<Yesterday | null> => {
    const day = shiftDay(date, -1);
    const top = await topFor(day, 3);
    return top.length ? { dateKey: day, dayNumber: dayNumberOf(day), top } : null;
  };
  const championFor = async (
    date: string,
    today: string,
    user: string | null
  ): Promise<ChampionState> => {
    const [rows, pickRaw] = await Promise.all([
      user && date === today ? store.zRange(lbKey(today), 0, 0) : [],
      store.get(twistKey(shiftDay(today, 1))),
    ]);
    const pick: TwistPick | null = pickRaw ? JSON.parse(pickRaw) : null;
    return {
      canPick: user !== null && rows[0]?.member === user,
      picked: pick?.twist ?? null,
    };
  };
  const runOf = async (
    date: string,
    username: string,
    source: Rival['source']
  ): Promise<{ rival: Rival; saved: SavedResult } | null> => {
    const [raw, avatarUrl] = await Promise.all([
      store.get(resultKey(date, username)),
      store.get(avatarKey(username)),
    ]);
    if (!raw) return null;
    const saved: SavedResult = JSON.parse(raw);
    return {
      saved,
      rival: {
        username,
        score: saved.score,
        windows: saved.windows,
        ...(avatarUrl ? { avatarUrl } : {}),
        source,
      },
    };
  };
  const rivalFor = async (
    date: string,
    user: string | null,
    challenger: string | undefined,
    top: LeaderboardEntry[]
  ): Promise<Rival | null> => {
    const load = async (username: string, source: Rival['source']) =>
      (await runOf(date, username, source))?.rival ?? null;
    const challenge =
      isUsername(challenger) && challenger !== user
        ? await load(challenger, 'challenge')
        : null;
    if (challenge) return challenge;
    const leader = top.find((entry) => entry.username !== user);
    return leader ? load(leader.username, 'top') : null;
  };
  const resultFor = async (
    date: string,
    user: string | null
  ): Promise<MyResult | null> => {
    const raw = user ? await store.get(resultKey(date, user)) : undefined;
    if (!raw || !user) return null;
    const saved: SavedResult = JSON.parse(raw);
    const [position, total, inChains, shorter, chainPlayers] = await Promise.all([
      store.zRank(lbKey(date), user),
      store.zCard(lbKey(date)),
      store.zScore(chainsKey(date), user),
      store.zCountBelow(chainsKey(date), saved.bestChain),
      store.zCard(chainsKey(date)),
    ]);
    const rank = (position ?? 0) + 1;
    // Dates before v2.1 have no chains zset: the field is just omitted.
    const beat =
      inChains !== undefined && chainPlayers > 1
        ? { chainBeatPct: Math.round((shorter / (chainPlayers - 1)) * 100) }
        : {};
    // Spelled out so the stored moves never ride along in init/submit payloads.
    return {
      score: saved.score,
      bestChain: saved.bestChain,
      maxCombo: saved.maxCombo,
      windows: saved.windows,
      best: saved.best ?? null,
      rank,
      total,
      percentile: Math.max(1, Math.ceil((rank / Math.max(1, total)) * 100)),
      ...beat,
    };
  };
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: 256 * 1024,
      onError: (c) => c.json(error('Request too large'), 413),
    })
  );
  app.onError((err, c) => {
    if (err instanceof SyntaxError)
      return c.json(error('Invalid JSON body'), 400);
    console.error('SumChain API error', err);
    return c.json(error('Something went wrong. Please try again.'), 500);
  });
  app.get('/api/init', async (c) => {
    const now = deps.now();
    const todayKey = dateKeyOf(now);
    const [user, dateKey] = await Promise.all([
      deps.getUsername(),
      postDate(todayKey),
    ]);
    const [
      played,
      streak,
      players,
      top,
      communityGoal,
      started,
      { mods, par },
      champion,
      optIn,
      myAvatarUrl,
      todayPostId,
      yesterday,
      joined,
    ] = await Promise.all([
      resultFor(dateKey, user),
      streakFor(user, todayKey),
      store.zCard(lbKey(dateKey)),
      topFor(dateKey),
      goalFor(dateKey),
      user ? store.get(startKey(dateKey, user)) : undefined,
      modsFor(dateKey, todayKey).then(async (m) => ({ mods: m, par: await parOf(dateKey, m) })),
      championFor(dateKey, todayKey, user),
      flairOptIn(user),
      user ? avatarOf(user) : undefined,
      quietly('today post lookup', async () =>
        deps.getTodayPostId ? await deps.getTodayPostId() : null
      ),
      yesterdayFor(dateKey),
      user ? store.get(joinedKey(user)) : undefined,
    ]);
    const forfeited = user !== null && started !== undefined && played === null;
    const rival = await rivalFor(dateKey, user, c.req.query('challenger'), top);
    return c.json<InitResponse>({
      type: 'init',
      username: user ?? 'anonymous',
      loggedIn: user !== null,
      ...(myAvatarUrl ? { myAvatarUrl } : {}),
      dateKey,
      todayKey,
      dayNumber: dayNumberOf(dateKey),
      ruleId: ruleFor(dateKey).id,
      ranked: user !== null && played === null && !forfeited && dateKey <= todayKey,
      forfeited,
      streakEligible: streakEligibleAt(dateKey, now),
      played,
      streak,
      players,
      top,
      communityGoal,
      ...(todayPostId ? { todayPostId } : {}),
      todayDayNumber: dayNumberOf(todayKey),
      mods,
      rival,
      champion,
      flairOptIn: optIn,
      yesterday,
      par,
      subscribed: joined !== undefined,
    });
  });
  app.post('/api/start', async (c) => {
    const user = await deps.getUsername();
    if (!user) return c.json(error('Log in to play a ranked run'), 401);
    const body: unknown = await c.req.json();
    if (!isObject(body) || !isDateKey(body.dateKey))
      return c.json(error('Invalid puzzle date'), 400);
    const now = deps.now();
    const ok = (await rankError(body.dateKey, now)) === null;
    if (ok) await store.setIfAbsent(startKey(body.dateKey, user), String(now));
    return c.json<StartResponse>({ type: 'start', ok });
  });
  app.post('/api/submit', async (c) => {
    const user = await deps.getUsername();
    if (!user) return c.json(error('Log in to submit a ranked run'), 401);
    const body: unknown = await c.req.json();
    if (!isObject(body) || !isDateKey(body.dateKey))
      return c.json(error('Invalid puzzle date'), 400);
    const now = deps.now();
    const today = dateKeyOf(now);
    const date = body.dateKey;
    const problem = await rankError(date, now);
    if (problem) return c.json(error(problem), 400);
    const key = resultKey(date, user);
    const [stored, startRaw] = await Promise.all([
      store.get(key),
      store.get(startKey(date, user)),
    ]);
    let raw = stored;
    // No start record → no deadline and submit-time eligibility (older clients).
    const started = startRaw === undefined ? null : Number(startRaw);
    const deadline =
      started === null
        ? Infinity
        : started + ruleFor(date).durationMs + END_GRACE_MS + START_SLACK_MS;
    // A started run belongs to the day it started on, however late its submit lands (within the deadline).
    const eligible =
      started === null
        ? streakEligibleAt(date, now)
        : started >= midnight(date) &&
          started < midnight(date) + DAY_MS &&
          now <= deadline;
    let alreadyPlayed = raw !== undefined;
    let claimed = false;
    if (raw === undefined) {
      // A stored result is still returned on retry, past the deadline too.
      if (now > deadline)
        return c.json(error('This run already ended, so it can no longer be ranked'), 400);
      const checked = replay(date, body.moves, await modsFor(date, today));
      if (!checked.ok)
        return c.json(error(`Run rejected: ${checked.error}.`), 400);
      const s = checked.state;
      const lastT = s.moves[s.moves.length - 1]?.t ?? 0;
      if (started !== null && now - started < lastT - MIN_PLAY_SLACK_MS)
        return c.json(error('This run finished faster than it was played'), 400);
      const saved: SavedResult = {
        score: s.score,
        bestChain: s.bestChain,
        maxCombo: s.maxCombo,
        windows: shareWindows(s),
        best: bestChain(s.clears),
        moves: s.moves,
      };
      const encoded = JSON.stringify(saved);
      // Atomic claim: simultaneous requests cannot replace the first accepted run.
      alreadyPlayed = !(await store.setIfAbsent(key, encoded));
      raw = alreadyPlayed ? await store.get(key) : encoded;
      if (!alreadyPlayed) {
        // Exactly once per accepted run: push the subreddit's community bar.
        const tiles = s.clears.reduce((sum, clear) => sum + clear.len, 0);
        await store.incrBy(goalKey(date), tiles);
        claimed = true;
      }
    }
    if (!raw) throw new Error('Accepted result missing');
    const saved: SavedResult = JSON.parse(raw);
    // Idempotent writes also repair a retry after a partially completed request.
    await Promise.all([
      store.zAdd(lbKey(date), { member: user, score: saved.score }),
      store.zAdd(chainsKey(date), { member: user, score: saved.bestChain }),
    ]);
    let streak = await streakFor(user, eligible ? date : today);
    // Archive runs never touch the streak; a grace run never rewinds a newer lastDate.
    if (eligible && (!streak.lastDate || streak.lastDate < date)) {
      const current =
        streak.lastDate === shiftDay(date, -1) ? streak.current + 1 : 1;
      streak = { current, best: Math.max(streak.best, current), lastDate: date };
      await store.set(streakKey(user), JSON.stringify(streak));
    }
    // Reddit calls (each quietly wrapped) run alongside the final reads: latency is max(), not sum().
    const [result, rows, communityGoal, champion, avatarUrl] = await Promise.all([
      resultFor(date, user),
      topFor(date),
      goalFor(date),
      championFor(date, today, user),
      claimed ? refreshAvatar(user) : undefined,
      claimed && eligible && flairOptIn(user).then((on) => on && applyFlair(user, streak)),
    ]);
    if (!result) throw new Error('Accepted result missing');
    const top = avatarUrl
      ? rows.map((entry) => (entry.username === user ? { ...entry, avatarUrl } : entry))
      : rows;
    return c.json<SubmitResponse>({
      type: 'submit',
      result,
      streak,
      top,
      alreadyPlayed,
      communityGoal,
      champion,
    });
  });
  app.get('/api/leaderboard', async (c) => {
    const today = dateKeyOf(deps.now());
    const dateKey = c.req.query('date') ?? (await postDate(today));
    if (!isDateKey(dateKey)) return c.json(error('Invalid puzzle date'), 400);
    const user = await deps.getUsername();
    const [players, top, position, score, communityGoal] = await Promise.all([
      store.zCard(lbKey(dateKey)),
      topFor(dateKey),
      user ? store.zRank(lbKey(dateKey), user) : undefined,
      user ? store.zScore(lbKey(dateKey), user) : undefined,
      goalFor(dateKey),
    ]);
    const me =
      user && position !== undefined && score !== undefined
        ? { username: user, rank: position + 1, score }
        : null;
    return c.json<LeaderboardResponse>({
      type: 'leaderboard',
      dateKey,
      players,
      top,
      me,
      communityGoal,
    });
  });
  app.get('/api/run', async (c) => {
    const target = c.req.query('player');
    if (!isUsername(target)) return c.json(error('Invalid username'), 400);
    const now = deps.now();
    const today = dateKeyOf(now);
    const [viewer, date] = await Promise.all([deps.getUsername(), postDate(today)]);
    const [run, mods, mine, started] = await Promise.all([
      runOf(date, target, 'pick'),
      modsFor(date, today),
      viewer ? store.get(resultKey(date, viewer)) : undefined,
      viewer ? store.get(startKey(date, viewer)) : undefined,
    ]);
    if (!run) return c.json(error('That player has no run on this puzzle'), 404);
    // Anti-copy: moves only reach viewers who can no longer submit for this date (stored result or forfeited).
    // ponytail: an alt account can still play any run and then fetch; upgrade = reject a submit whose moves
    // exactly match another stored run for the date.
    const hiddenReason =
      viewer === null
        ? "Log in and finish this puzzle's ranked run to watch replays"
        : mine === undefined && started === undefined
          ? "Finish this puzzle's ranked run to watch replays"
          : undefined;
    return c.json<RunResponse>({
      type: 'run',
      dateKey: date,
      rival: run.rival,
      moves: hiddenReason ? null : (run.saved.moves ?? null),
      mods,
      ...(hiddenReason ? { hiddenReason } : {}),
    });
  });
  app.post('/api/subscribe', async (c) => {
    const user = await deps.getUsername();
    if (!user) return c.json(error('Log in to join this subreddit'), 401);
    const { subscribe } = deps;
    const done =
      subscribe &&
      (await quietly('subscribe', async () => {
        await subscribe();
        return true;
      }));
    if (!done)
      return c.json<SubscribeResponse>({
        type: 'subscribe',
        ok: false,
        message: subscribe
          ? 'Couldn’t join right now. Please try again.'
          : 'Joining is unavailable in local preview.',
      });
    await store.set(joinedKey(user), '1');
    return c.json<SubscribeResponse>({ type: 'subscribe', ok: true });
  });
  app.post('/api/flair', async (c) => {
    const user = await deps.getUsername();
    if (!user) return c.json(error('Log in to wear your streak as flair'), 401);
    const body: unknown = await c.req.json();
    if (!isObject(body) || typeof body.optIn !== 'boolean')
      return c.json(error('Expected { optIn: boolean }'), 400);
    const { optIn } = body;
    await store.set(flairOptInKey(user), optIn ? '1' : '0');
    const today = dateKeyOf(deps.now());
    const streak = await streakFor(user, today);
    const ranToday = streak.lastDate === today;
    const applied = optIn && ranToday && (await applyFlair(user, streak));
    const message =
      !optIn || applied
        ? undefined
        : ranToday
          ? 'Flair isn’t enabled in this subreddit.'
          : 'Saved. Flair shows after your next ranked run today.';
    return c.json<FlairResponse>({
      type: 'flair',
      optIn,
      applied,
      ...(message ? { message } : {}),
    });
  });
  app.post('/api/twist', async (c) => {
    const user = await deps.getUsername();
    if (!user) return c.json(error('Log in to pick tomorrow’s twist'), 401);
    const body: unknown = await c.req.json();
    if (!isObject(body) || !isTwist(body.twist))
      return c.json(error('Pick either the gold or the combo twist'), 400);
    const today = dateKeyOf(deps.now());
    const date = await postDate(today);
    if (!(await championFor(date, today, user)).canPick)
      return c.json(error('Only today’s #1 can pick tomorrow’s twist'), 403);
    const pick: TwistPick = { twist: body.twist, pickedBy: user };
    await store.set(twistKey(shiftDay(today, 1)), JSON.stringify(pick));
    return c.json<TwistResponse>({
      type: 'twist',
      champion: { canPick: true, picked: pick.twist },
    });
  });
  app.post('/api/comment', async (c) => {
    const user = await deps.getUsername();
    if (!user) return c.json(error('Log in to post a result'), 401);
    // Any body is ignored: the card is built only from the stored, server-replayed result.
    const today = dateKeyOf(deps.now());
    const date = await postDate(today);
    const result = await resultFor(date, user);
    if (!result)
      return c.json(error('Play this puzzle first to post your result'), 404);
    const rule = applyMods(ruleFor(date), await modsFor(date, today));
    const card = shareTextFrom(result, rule, dayNumberOf(date), {
      rank: result.rank,
      total: result.total,
    });
    // Attribution survives playtest, where Devvit may post as the app account.
    const text = `${card}\n\n— u/${user}`;
    if (!deps.postComment)
      return c.json<CommentResponse>({
        type: 'comment',
        ok: false,
        message: 'Comment posting is unavailable in local preview.',
        text,
      });
    const key = `sc:comment:${date}:${user}`;
    if (!(await store.setIfAbsent(key, 'posted')))
      return c.json<CommentResponse>(
        {
          type: 'comment',
          ok: false,
          message: 'You already posted a result on this puzzle.',
        },
        429
      );
    try {
      const posted = await deps.postComment(text);
      return c.json<CommentResponse>({ type: 'comment', ok: true, ...posted, text });
    } catch (err) {
      await store.del(key);
      throw err;
    }
  });
  app.notFound((c) => c.json(error('Not found'), 404));
  return app;
};
