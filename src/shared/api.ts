// HTTP contract between client (src/client) and server (src/server + local preview). PM-owned (v2.1 locked).
import type { BonusId, GoalProgress } from './community';
import type { BestChain, Move, RuleId } from './engine';

export type LeaderboardEntry = { rank: number; username: string; score: number; avatarUrl?: string };

/** Subreddit Daily Community Goal: tiles cleared by all ranked runs for the puzzle date. */
export type CommunityGoal = GoalProgress & { subredditName: string };

export type Streak = { current: number; best: number; lastDate: string | null };

export type MyResult = {
  score: number;
  rank: number; // 1-based
  total: number; // players for this puzzle date
  percentile: number; // 1..100, "Top N%" (client hides it when rank === total && total > 1)
  bestChain: number;
  maxCombo: number;
  windows: number[]; // points per 10s window (share card + ghost pace)
  best: BestChain | null; // showcase chain (null for runs stored before v1.1)
  /** v2.1 crowd stat: % of the OTHER players whose best chain is shorter than yours (absent when total <= 1). */
  chainBeatPct?: number;
};

/**
 * v2.1 heuristic par for one date's board: the score of a deterministic steady-pace greedy bot playing
 * that board with that date's mods (shared engine parFor). A clear, beatable target, not a proven max.
 */
export type Par = { score: number; windows: number[] };

/** v2.1: the podium of the day before this post's date (up to 3 entries). */
export type Yesterday = { dateKey: string; dayNumber: number; top: LeaderboardEntry[] };

// ---------- v2.0: deterministic board modifiers ----------
export type TwistId = 'gold' | 'combo'; // champion's pick: ✨ Extra Gold | ⚡ Extended Combo (3.0s)

/**
 * Modifiers for ONE puzzle date. The server freezes them in `sc:mods:{date}` the first time that
 * date is served while it is today (bonus from the previous day's goal, twist from `sc:twist:{date}`).
 * Archive dates without a snapshot get NO_MODS. Client `createDailyGame(dateKey, mods)` and server
 * `replay(dateKey, moves, mods)` MUST receive the same object, or scores diverge.
 */
export type BoardMods = {
  bonus: BonusId; // community bonus earned by the previous day's goal
  twist: TwistId | null;
  twistBy: string | null; // username of the champion who picked the twist
};

/** Champion's Pick: today's #1 (on today's post) chooses tomorrow's twist; can change it while #1. */
export type ChampionState = { canPick: boolean; picked: TwistId | null };

/** Someone to race: a challenger from share data, else today's #1 (never the viewer). */
export type Rival = {
  username: string;
  score: number;
  windows: number[]; // their points per 10s window, for the ghost pace bar
  avatarUrl?: string;
  source: 'challenge' | 'top' | 'pick'; // v2.1 'pick' = chosen by tapping a leaderboard row
};

/** Payload passed through showShareSheet({ data }) and read back via getShareData(). JSON, ≤1024 chars. */
export type ChallengeData = { c: string; s: number; d: string }; // challenger, score, dateKey

/** GET /api/init[?challenger=<username>] */
export type InitResponse = {
  type: 'init';
  username: string; // 'anonymous' when logged out
  loggedIn: boolean;
  myAvatarUrl?: string; // viewer's Snoovatar (best effort, cached)
  dateKey: string; // puzzle date for THIS post (UTC YYYY-MM-DD)
  todayKey: string; // current UTC date
  dayNumber: number;
  ruleId: RuleId;
  /** Logged in, not played, not forfeited, dateKey <= todayKey. Archive posts rank on their own date. */
  ranked: boolean;
  forfeited: boolean; // a ranked run was started (POST /api/start) and never submitted
  streakEligible: boolean; // this post's run can extend the streak / flair (today's post, or midnight grace)
  played: MyResult | null; // user's result for dateKey if already played
  streak: Streak;
  players: number; // total players for dateKey
  top: LeaderboardEntry[]; // top 10 for dateKey
  communityGoal: CommunityGoal;
  todayPostId?: string; // t3_… of today's daily post (absent in local preview / if not created yet)
  todayDayNumber: number;
  mods: BoardMods; // for dateKey
  rival: Rival | null;
  champion: ChampionState;
  flairOptIn: boolean;
  // ---------- v2.1 ----------
  yesterday: Yesterday | null; // null when nobody played the previous day
  par: Par; // for dateKey with this date's mods
  subscribed: boolean; // the viewer already tapped Join via this app (best effort; Reddit has no cheap check)
};

/** POST /api/start  body: StartRequest. Called on the first touch of a ranked run (idempotent). */
export type StartRequest = { dateKey: string };
export type StartResponse = { type: 'start'; ok: boolean };

/** POST /api/submit  body: SubmitRequest (also sent with keepalive on pagehide for a partial run) */
export type SubmitRequest = { dateKey: string; moves: Move[] };

export type SubmitResponse = {
  type: 'submit';
  result: MyResult; // server-computed (replayed) result
  streak: Streak;
  top: LeaderboardEntry[];
  alreadyPlayed: boolean; // true → result is the earlier stored run, this submission was ignored
  communityGoal: CommunityGoal;
  champion: ChampionState;
};

/** GET /api/leaderboard?date=YYYY-MM-DD */
export type LeaderboardResponse = {
  type: 'leaderboard';
  dateKey: string;
  players: number;
  top: LeaderboardEntry[];
  me: LeaderboardEntry | null;
  communityGoal: CommunityGoal;
};

/**
 * POST /api/comment  body: CommentRequest (empty object; v2.0.1).
 * The server builds the spoiler-free card itself with shareText() from the STORED result for this
 * post's date (404 if the user has no result), appends "— u/<user>" and returns the posted text.
 */
export type CommentRequest = Record<string, never>;
export type CommentResponse = { type: 'comment'; ok: boolean; url?: string; message?: string; text?: string };

/** POST /api/flair  body: FlairRequest. Opt-in streak flair (default off). applied = flair was set now. */
export type FlairRequest = { optIn: boolean };
/** v2.0.3: message explains a not-applied opt-in (e.g. flair disabled, or no ranked run today). */
export type FlairResponse = { type: 'flair'; optIn: boolean; applied: boolean; message?: string };

/** POST /api/twist  body: TwistRequest. 403 unless champion.canPick. */
export type TwistRequest = { twist: TwistId };
export type TwistResponse = { type: 'twist'; champion: ChampionState };

/**
 * v2.1 GET /api/run?player=<username>  (this post's date). Another player's stored run, for
 * "Race u/x's ghost" (rival.windows) and "Watch u/x's run" (moves, replayed client-side with
 * createDailyGame(dateKey, mods) + applyMove; deterministic, same as the server's replay).
 * moves is null when hidden (the viewer is logged in and still has today's ranked run to play: no
 * spoilers) or when the run was stored before v2.1. 404 when that user has no run for the date.
 */
export type RunResponse = {
  type: 'run';
  dateKey: string;
  rival: Rival; // source: 'pick'
  moves: Move[] | null;
  mods: BoardMods;
  hiddenReason?: string; // set when moves are withheld
};

/** v2.1 POST /api/subscribe (empty body). Explicit user tap only: subscribes the viewer to this subreddit. */
export type SubscribeRequest = Record<string, never>;
export type SubscribeResponse = { type: 'subscribe'; ok: boolean; message?: string };

export type ErrorResponse = { status: 'error'; message: string };
