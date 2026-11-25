// HTTP contract between client (src/client) and server (src/server + local preview). PM-owned.
import type { GoalProgress } from './community';
import type { BestChain, Move, RuleId } from './engine';

export type LeaderboardEntry = { rank: number; username: string; score: number; avatarUrl?: string };

/** Subreddit Daily Community Goal: tiles cleared by all ranked runs for the puzzle date. */
export type CommunityGoal = GoalProgress & { subredditName: string };

export type Streak = { current: number; best: number; lastDate: string | null };

export type MyResult = {
  score: number;
  rank: number; // 1-based
  total: number; // players today
  percentile: number; // 1..100, "Top N%"
  bestChain: number;
  maxCombo: number;
  windows: number[]; // points per 10s window (for share card)
  best: BestChain | null; // showcase chain (null for runs stored before v1.1)
};

/** GET /api/init */
export type InitResponse = {
  type: 'init';
  username: string; // 'anonymous' when logged out
  loggedIn: boolean;
  dateKey: string; // puzzle date for THIS post (UTC YYYY-MM-DD)
  todayKey: string; // current UTC date
  dayNumber: number;
  ruleId: RuleId;
  ranked: boolean; // true if this post's puzzle is today's AND user hasn't played yet AND logged in
  played: MyResult | null; // user's result for dateKey if already played
  streak: Streak;
  players: number; // total players for dateKey
  top: LeaderboardEntry[]; // top 10 for dateKey
  communityGoal: CommunityGoal;
};

/** POST /api/submit  body: SubmitRequest */
export type SubmitRequest = { dateKey: string; moves: Move[] };

export type SubmitResponse = {
  type: 'submit';
  result: MyResult; // server-computed (replayed) result
  streak: Streak;
  top: LeaderboardEntry[];
  alreadyPlayed: boolean; // true → result is the earlier stored run, this submission was ignored
  communityGoal: CommunityGoal;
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

/** POST /api/comment  body: CommentRequest — posts the share card as a comment on this post */
export type CommentRequest = { text: string };
export type CommentResponse = { type: 'comment'; ok: boolean; url?: string; message?: string };

export type ErrorResponse = { status: 'error'; message: string };
