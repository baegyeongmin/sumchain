// v2.1 pure helpers: par/crowd copy, leaderboard row actions, replay scheduling, tile drops.
import { COLS, ROWS, type GameState, type Move, type Tile } from '../shared/engine';
import { fmt } from './hooks';

export const colOf = (i: number) => i % COLS;
export const rowOf = (i: number) => Math.floor(i / COLS);

/** "+1,880 over par" / "320 under par" / "Right on par". */
export const parDelta = (score: number, par: number): string =>
  score > par ? `+${fmt(score - par)} over par` : score < par ? `${fmt(par - score)} under par` : 'Right on par';

export const crowdText = (pct: number): string => `Longer best chain than ${pct}% of players`;

/** Leaderboard rows open race/watch actions, except your own row (and never offline). */
export const rowActionable = (username: string, me: string, offline: boolean): boolean => !offline && username !== me;

/** Replay clock: each move shows its path for `traceMs` (wall time), then clears at t / speed. */
export type Frame = { traceAt: number; at: number };
export const replayFrames = (moves: readonly Move[], speed = 2, traceMs = 220): Frame[] =>
  moves.map((m, i) => {
    const at = m.t / speed;
    const prev = i > 0 ? (moves[i - 1]?.t ?? 0) / speed : 0;
    return { traceAt: Math.max(prev, at - traceMs), at };
  });

/** At replay wall time `clock`: how many moves are applied, and which one (if any) is being traced. */
export const replayCursor = (frames: readonly Frame[], clock: number): { applied: number; tracing: number | null } => {
  let applied = 0;
  while (applied < frames.length && (frames[applied]?.at ?? Infinity) <= clock) applied++;
  const next = frames[applied];
  return { applied, tracing: next && next.traceAt <= clock ? applied : null };
};

/** Fall-in animation: [rows to fall, delay ms] per tile id. */
export type Drops = Record<string, [rows: number, delayMs: number]>;
export const initialDrops = (cells: readonly Tile[]): Drops =>
  Object.fromEntries(cells.map((t, i) => [t.id, [ROWS, colOf(i) * 45 + (ROWS - rowOf(i)) * 25]]));
/** New tiles fall in from above by as many rows as were spawned in their column. */
export const dropsAfter = (prev: GameState, next: GameState): Drops => {
  const prevIds = new Set(prev.cells.map((t) => t.id));
  const spawned = new Array<number>(COLS).fill(0);
  next.cells.forEach((t, i) => {
    if (!prevIds.has(t.id)) spawned[colOf(i)] = (spawned[colOf(i)] ?? 0) + 1;
  });
  const d: Drops = {};
  next.cells.forEach((t, i) => {
    if (!prevIds.has(t.id)) d[t.id] = [spawned[colOf(i)] ?? 1, 0];
  });
  return d;
};

export const linePoints = (cells: readonly number[]) => cells.map((i) => `${colOf(i) + 0.5},${rowOf(i) + 0.5}`).join(' ');
