import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type {
  CommentResponse,
  ErrorResponse,
  InitResponse,
  LeaderboardEntry,
  LeaderboardResponse,
  MyResult,
  Streak,
  SubmitResponse,
} from '../shared/api';
import {
  bestChain,
  dateKeyOf,
  dayNumberOf,
  replay,
  ruleFor,
  shareWindows,
} from '../shared/engine';
import type { Store } from './core/store';

export type AppDeps = {
  store: Store;
  getUsername: () => Promise<string | null>;
  getPostDateKey: () => Promise<string | null>;
  now: () => number;
  postComment?: (text: string) => Promise<{ url?: string }>;
};

type SavedResult = Pick<
  MyResult,
  'score' | 'bestChain' | 'maxCombo' | 'windows'
> & { best?: MyResult['best'] };
const emptyStreak = (): Streak => ({ current: 0, best: 0, lastDate: null });
const resultKey = (date: string, user: string): string =>
  `kc:result:${date}:${user}`;
const streakKey = (user: string): string => `kc:streak:${user}`;
const lbKey = (date: string): string => `kc:lb:${date}`;
export const isDateKey = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(`${value}T00:00:00Z`)) &&
  dateKeyOf(Date.parse(`${value}T00:00:00Z`)) === value;
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

export const createApp = (deps: AppDeps): Hono => {
  const app = new Hono();
  const { store } = deps;
  const error = (message: string): ErrorResponse => ({
    status: 'error',
    message,
  });
  const postDate = async (today: string): Promise<string> => {
    const date = await deps.getPostDateKey();
    if (date !== null && !isDateKey(date))
      throw new Error('Invalid post puzzle date');
    return date ?? today;
  };
  const streakFor = async (
    user: string | null,
    today: string
  ): Promise<Streak> => {
    const raw = user ? await store.get(streakKey(user)) : undefined;
    const saved: Streak = raw ? JSON.parse(raw) : emptyStreak();
    const yesterday = dateKeyOf(Date.parse(`${today}T00:00:00Z`) - 86_400_000);
    return saved.lastDate && saved.lastDate < yesterday
      ? { ...saved, current: 0 }
      : saved;
  };
  const topFor = async (date: string): Promise<LeaderboardEntry[]> =>
    (await store.zRange(lbKey(date), 0, 9)).map((entry, i) => ({
      rank: i + 1,
      username: entry.member,
      score: entry.score,
    }));
  const resultFor = async (
    date: string,
    user: string | null
  ): Promise<MyResult | null> => {
    const raw = user ? await store.get(resultKey(date, user)) : undefined;
    if (!raw || !user) return null;
    const saved: SavedResult = JSON.parse(raw);
    const [position, total] = await Promise.all([
      store.zRank(lbKey(date), user),
      store.zCard(lbKey(date)),
    ]);
    const rank = (position ?? 0) + 1;
    return {
      ...saved,
      best: saved.best ?? null,
      rank,
      total,
      percentile: Math.max(1, Math.ceil((rank / Math.max(1, total)) * 100)),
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
    console.error('Karma Chain API error', err);
    return c.json(error('Something went wrong. Please try again.'), 500);
  });
  app.get('/api/init', async (c) => {
    const todayKey = dateKeyOf(deps.now());
    const [user, dateKey] = await Promise.all([
      deps.getUsername(),
      postDate(todayKey),
    ]);
    const [played, streak, players, top] = await Promise.all([
      resultFor(dateKey, user),
      streakFor(user, todayKey),
      store.zCard(lbKey(dateKey)),
      topFor(dateKey),
    ]);
    return c.json<InitResponse>({
      type: 'init',
      username: user ?? 'anonymous',
      loggedIn: user !== null,
      dateKey,
      todayKey,
      dayNumber: dayNumberOf(dateKey),
      ruleId: ruleFor(dateKey).id,
      ranked: user !== null && dateKey === todayKey && played === null,
      played,
      streak,
      players,
      top,
    });
  });
  app.post('/api/submit', async (c) => {
    const user = await deps.getUsername();
    if (!user) return c.json(error('Log in to submit a ranked run'), 401);
    const body: unknown = await c.req.json();
    if (!isObject(body) || !isDateKey(body.dateKey))
      return c.json(error('Invalid puzzle date'), 400);
    const today = dateKeyOf(deps.now());
    const date = body.dateKey;
    if (date !== today || date !== (await postDate(today)))
      return c.json(error('Only today’s post accepts ranked runs'), 400);
    const key = resultKey(date, user);
    let raw = await store.get(key);
    let alreadyPlayed = raw !== undefined;
    if (raw === undefined) {
      const checked = replay(date, body.moves);
      if (!checked.ok) return c.json(error(checked.error), 400);
      const s = checked.state;
      const saved: SavedResult = {
        score: s.score,
        bestChain: s.bestChain,
        maxCombo: s.maxCombo,
        windows: shareWindows(s),
        best: bestChain(s.clears),
      };
      const encoded = JSON.stringify(saved);
      // Atomic claim: simultaneous requests cannot replace the first accepted run.
      alreadyPlayed = !(await store.setIfAbsent(key, encoded));
      raw = alreadyPlayed ? await store.get(key) : encoded;
    }
    if (!raw) throw new Error('Accepted result missing');
    const saved: SavedResult = JSON.parse(raw);
    // Idempotent writes also repair a retry after a partially completed request.
    await store.zAdd(lbKey(date), { member: user, score: saved.score });
    let streak = await streakFor(user, today);
    if (streak.lastDate !== date) {
      const yesterday = dateKeyOf(Date.parse(`${date}T00:00:00Z`) - 86_400_000);
      const current = streak.lastDate === yesterday ? streak.current + 1 : 1;
      streak = {
        current,
        best: Math.max(streak.best, current),
        lastDate: date,
      };
      await store.set(streakKey(user), JSON.stringify(streak));
    }
    const [result, top] = await Promise.all([
      resultFor(date, user),
      topFor(date),
    ]);
    if (!result) throw new Error('Accepted result missing');
    return c.json<SubmitResponse>({
      type: 'submit',
      result,
      streak,
      top,
      alreadyPlayed,
    });
  });
  app.get('/api/leaderboard', async (c) => {
    const today = dateKeyOf(deps.now());
    const dateKey = c.req.query('date') ?? (await postDate(today));
    if (!isDateKey(dateKey)) return c.json(error('Invalid puzzle date'), 400);
    const user = await deps.getUsername();
    const [players, top, position, score] = await Promise.all([
      store.zCard(lbKey(dateKey)),
      topFor(dateKey),
      user ? store.zRank(lbKey(dateKey), user) : undefined,
      user ? store.zScore(lbKey(dateKey), user) : undefined,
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
    });
  });
  app.post('/api/comment', async (c) => {
    const user = await deps.getUsername();
    if (!user) return c.json(error('Log in to post a result'), 401);
    const body: unknown = await c.req.json();
    if (
      !isObject(body) ||
      typeof body.text !== 'string' ||
      !body.text.startsWith('Karma Chain #') ||
      body.text.length > 500 ||
      !body.text.trim()
    )
      return c.json(
        error('Expected a Karma Chain result of at most 500 characters'),
        400
      );
    if (!deps.postComment)
      return c.json<CommentResponse>({
        type: 'comment',
        ok: false,
        message: 'Comment posting is unavailable in local preview.',
      });
    const key = `kc:comment:${dateKeyOf(deps.now())}:${user}`;
    if (!(await store.setIfAbsent(key, 'posted')))
      return c.json<CommentResponse>(
        {
          type: 'comment',
          ok: false,
          message: 'You already posted a result today.',
        },
        429
      );
    try {
      const result = await deps.postComment(body.text);
      return c.json<CommentResponse>({ type: 'comment', ok: true, ...result });
    } catch (err) {
      await store.del(key);
      throw err;
    }
  });
  app.notFound((c) => c.json(error('Not found'), 404));
  return app;
};
