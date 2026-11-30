// SumChain — deterministic game engine shared by client (play) and server (replay/anti-cheat).
// Pure functions, no DOM / Node APIs. See GAME_DESIGN.md §2-3.
import type { BoardMods, Par } from './api';

export const COLS = 6;
export const ROWS = 6;
export const CELLS = COLS * ROWS;
export const EPOCH_UTC = Date.UTC(2026, 10, 25); // Puzzle #1 = 2026-11-25
export const COMBO_WINDOW_MS = 2500;
export const COMBO_CAP = 10;
export const MIN_MOVE_GAP_MS = 120;
export const MIN_MS_PER_TILE = 45; // a human drag visits each tile
/** Minimum ms between the previous move and a move of `len` tiles (replay rejects faster). */
export const minMoveGap = (len: number): number => Math.max(MIN_MOVE_GAP_MS, len * MIN_MS_PER_TILE);
export const END_GRACE_MS = 1500;
export const MAX_MOVES = 400;

export type RuleId = 'classic' | 'goldrush' | 'fifteen' | 'nodiag' | 'blitz' | 'lucky7' | 'smallfry';

export type Rule = {
  id: RuleId;
  name: string;
  emoji: string;
  description: string;
  target: number;
  durationMs: number;
  diagonals: boolean;
  goldEvery: number; // ~1 in N tiles is gold
  maxValue: number;
  multiplier: number;
  comboWindowMs: number; // v2.0: boosted boards widen it (BoardMods)
};

const base = { target: 10, durationMs: 60_000, diagonals: true, goldEvery: 18, maxValue: 9, multiplier: 1, comboWindowMs: COMBO_WINDOW_MS };

export const RULES: readonly Rule[] = [
  { ...base, id: 'classic', name: 'Classic Ten', emoji: '🔟', description: 'Chains that add up to 10.' },
  { ...base, id: 'goldrush', name: 'Gold Rush', emoji: '⭐', description: 'Gold tiles are 3× as common. Each ⭐ doubles a chain.', goldEvery: 6 },
  { ...base, id: 'fifteen', name: 'Fifteen', emoji: '🎯', description: 'Chains that add up to 15.', target: 15 },
  { ...base, id: 'nodiag', name: 'Straight Lines', emoji: '➕', description: 'No diagonal moves. Points ×1.5.', diagonals: false, multiplier: 1.5 },
  { ...base, id: 'blitz', name: 'Blitz', emoji: '⚡', description: 'Only 45 seconds. Points ×1.5.', durationMs: 45_000, multiplier: 1.5 },
  { ...base, id: 'lucky7', name: 'Lucky Seven', emoji: '🍀', description: 'Chains that add up to 7.', target: 7 },
  { ...base, id: 'smallfry', name: 'Small Fry', emoji: '🐟', description: 'Only tiles 1–5. Go long!', maxValue: 5 },
];

export type Tile = { id: string; v: number; gold: boolean };

export type Move = { path: number[]; t: number }; // cell indices (r*COLS+c), ms since first touch

export type ChainTile = { v: number; gold: boolean };
export type ClearEvent = {
  t: number;
  len: number;
  golds: number;
  combo: number;
  points: number;
  cells: number[];
  tiles: ChainTile[]; // values of the cleared chain, in drag order
};
/** The run's showcase chain: highest points, ties → longer. */
export type BestChain = { tiles: ChainTile[]; points: number };

export type GameState = {
  seed: string;
  rule: Rule;
  cells: Tile[]; // index r*COLS+c, r=0 is the top row
  next: number[]; // per-column spawn counter
  score: number;
  combo: number;
  lastClearT: number;
  bestChain: number;
  maxCombo: number;
  refreshes: number;
  clears: ClearEvent[];
  moves: Move[];
};

// ---------- dates ----------
export const dateKeyOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
export const dayNumberOf = (dateKey: string): number =>
  Math.floor((Date.parse(`${dateKey}T00:00:00Z`) - EPOCH_UTC) / 86_400_000) + 1;
export const ruleFor = (dateKey: string): Rule => {
  const n = dayNumberOf(dateKey) - 1;
  return RULES[((n % RULES.length) + RULES.length) % RULES.length]!;
};
export const ruleById = (id: string): Rule => RULES.find((r) => r.id === id) ?? RULES[0]!;
export const msUntilNextPuzzle = (now: number): number => 86_400_000 - (now % 86_400_000);

// ---------- hashing ----------
const fnv1a = (s: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
};
const mix = (x: number): number => {
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
};

// Small numbers are more common so long chains are possible.
const WEIGHTS = [16, 15, 14, 12, 11, 9, 8, 8, 7];

export const tileAt = (seed: string, rule: Rule, col: number, k: number, cap = 9): Tile => {
  const h = mix(fnv1a(`${seed}|${col}|${k}`));
  // values above target-1 could never be cleared
  const ws = WEIGHTS.slice(0, Math.min(rule.maxValue, rule.target - 1, cap));
  const total = ws.reduce((a, b) => a + b, 0);
  let roll = h % total;
  let v = 1;
  for (let i = 0; i < ws.length; i++) {
    roll -= ws[i]!;
    if (roll < 0) {
      v = i + 1;
      break;
    }
  }
  const gold = mix(h ^ 0x9e3779b9) % rule.goldEvery === 0;
  return { id: `${col}:${k}`, v, gold };
};

// Anti-clog, proportional to the target: when the remaining board's average is
// above heavyThreshold, refills draw only 1..refillCap (Ten: >5.5 → 1–4, Seven: >3.85 → 1–3, Fifteen: >5.5 → 1–6).
// Capped at 5.5: tiles top out at 9, so Fifteen's uncapped 8.25 would never trigger
// (simulated late-game chains: 3.6 uncapped vs 4.7 capped).
export const heavyThreshold = (rule: Rule): number => Math.min(rule.target * 0.55, 5.5);
export const refillCap = (rule: Rule): number => Math.max(3, Math.floor(rule.target * 0.4));

// ---------- setup ----------
export const createGame = (seed: string, rule: Rule): GameState => {
  const cells: Tile[] = new Array(CELLS);
  for (let c = 0; c < COLS; c++)
    for (let k = 0; k < ROWS; k++) cells[(ROWS - 1 - k) * COLS + c] = tileAt(seed, rule, c, k);
  const s: GameState = {
    seed, rule, cells, next: new Array<number>(COLS).fill(ROWS),
    score: 0, combo: 0, lastClearT: -Infinity, bestChain: 0, maxCombo: 0, refreshes: 0, clears: [], moves: [],
  };
  ensurePlayable(s);
  return s;
};

export const dailySeed = (dateKey: string): string => `sumchain:${dateKey}`;
// ---------- v2.0 board mods (PM-locked contract; see BoardMods in api.ts) ----------
export const NO_MODS: BoardMods = { bonus: 'none', twist: null, twistBy: null };
export const BOOSTED_COMBO_MS = 3000;
const GOLD_BOOST: Record<BoardMods['bonus'], number> = { none: 0, gold: 0.15, super: 0.25 };
const TWIST_GOLD_BOOST = 0.15;
/** Deterministic: same (rule, mods) → same Rule on client and server. */
export const applyMods = (rule: Rule, mods: BoardMods): Rule => {
  const boost = GOLD_BOOST[mods.bonus] + (mods.twist === 'gold' ? TWIST_GOLD_BOOST : 0);
  const wide = mods.bonus === 'super' || mods.twist === 'combo';
  return {
    ...rule,
    goldEvery: boost > 0 ? Math.max(2, Math.round(rule.goldEvery / (1 + boost))) : rule.goldEvery,
    comboWindowMs: wide ? Math.max(rule.comboWindowMs, BOOSTED_COMBO_MS) : rule.comboWindowMs,
  };
};
export const createDailyGame = (dateKey: string, mods: BoardMods = NO_MODS): GameState =>
  createGame(dailySeed(dateKey), applyMods(ruleFor(dateKey), mods));

// ---------- rules ----------
export const isAdjacent = (a: number, b: number, diagonals: boolean): boolean => {
  const dr = Math.abs(Math.floor(a / COLS) - Math.floor(b / COLS));
  const dc = Math.abs((a % COLS) - (b % COLS));
  if (a === b || dr > 1 || dc > 1) return false;
  return diagonals || dr + dc === 1;
};

export const pathSum = (s: GameState, path: readonly number[]): number =>
  path.reduce((acc, i) => acc + (s.cells[i]?.v ?? 0), 0);

/** Structural validity of a (possibly partial) path: in bounds, unique, adjacent. */
export const isPathShapeValid = (s: GameState, path: readonly number[]): boolean => {
  const seen = new Set<number>();
  for (let i = 0; i < path.length; i++) {
    const p = path[i]!;
    if (!Number.isInteger(p) || p < 0 || p >= CELLS || seen.has(p)) return false;
    if (i > 0 && !isAdjacent(path[i - 1]!, p, s.rule.diagonals)) return false;
    seen.add(p);
  }
  return true;
};

export const isValidChain = (s: GameState, path: readonly number[]): boolean =>
  path.length >= 2 && isPathShapeValid(s, path) && pathSum(s, path) === s.rule.target;

export const chainPoints = (len: number, golds: number, combo: number, rule: Rule): number =>
  Math.round(10 * len * len * 2 ** golds * (1 + 0.2 * combo) * rule.multiplier);

/** Points the chain WOULD score if released at time t (for UI preview). */
export const previewPoints = (s: GameState, path: readonly number[], t: number): number => {
  const combo = t - s.lastClearT <= s.rule.comboWindowMs ? Math.min(s.combo + 1, COMBO_CAP) : 0;
  const golds = path.filter((i) => s.cells[i]?.gold).length;
  return chainPoints(path.length, golds, combo, s.rule);
};

const neighbors = (i: number, diagonals: boolean): number[] => {
  const out: number[] = [];
  const r = Math.floor(i / COLS), c = i % COLS;
  for (let dr = -1; dr <= 1; dr++)
    for (let dc = -1; dc <= 1; dc++) {
      const rr = r + dr, cc = c + dc;
      if ((dr || dc) && rr >= 0 && rr < ROWS && cc >= 0 && cc < COLS && (diagonals || !dr || !dc)) out.push(rr * COLS + cc);
    }
  return out;
};

/** Finds a valid chain (prefers longer ones) or null. Used for hints and dead-board detection. */
export const findChain = (s: GameState, budget = 30_000): number[] | null => {
  let best: number[] | null = null;
  let nodes = 0;
  const target = s.rule.target;
  const path: number[] = [];
  const used = new Set<number>();
  const dfs = (i: number, sum: number): void => {
    if (nodes++ > budget) return;
    if (sum === target) {
      if (path.length >= 2 && (!best || path.length > best.length)) best = [...path];
      return;
    }
    for (const n of neighbors(i, s.rule.diagonals)) {
      const v = s.cells[n]!.v;
      if (used.has(n) || sum + v > target) continue;
      used.add(n); path.push(n);
      dfs(n, sum + v);
      used.delete(n); path.pop();
    }
  };
  for (let i = 0; i < CELLS && nodes <= budget; i++) {
    used.add(i); path.push(i);
    dfs(i, s.cells[i]!.v);
    used.delete(i); path.pop();
  }
  return best;
};

const spawn = (s: GameState, c: number, cap?: number): Tile => tileAt(s.seed, s.rule, c, s.next[c]!++, cap);

/** Replaces the whole board with fresh tiles until a chain exists (deterministic). */
const ensurePlayable = (s: GameState): void => {
  for (let guard = 0; guard < 20 && !findChain(s, 5_000); guard++) {
    for (let r = ROWS - 1; r >= 0; r--) for (let c = 0; c < COLS; c++) s.cells[r * COLS + c] = spawn(s, c);
    s.refreshes++;
  }
};

/**
 * Applies a chain at time t. Returns the ClearEvent, or null if invalid (state untouched).
 * Mutates `s` (callers in React should clone first via cloneGame).
 */
export const applyMove = (s: GameState, path: readonly number[], t: number): ClearEvent | null => {
  if (!isValidChain(s, path)) return null;
  const combo = t - s.lastClearT <= s.rule.comboWindowMs ? Math.min(s.combo + 1, COMBO_CAP) : 0;
  const golds = path.filter((i) => s.cells[i]!.gold).length;
  const points = chainPoints(path.length, golds, combo, s.rule);
  const tiles = path.map((i) => ({ v: s.cells[i]!.v, gold: s.cells[i]!.gold }));
  const cleared = new Set(path);
  // deterministic anti-clog: if the remaining board is heavy, refills are small
  let rest = 0;
  for (let i = 0; i < CELLS; i++) if (!cleared.has(i)) rest += s.cells[i]!.v;
  const cap = rest / (CELLS - cleared.size) > heavyThreshold(s.rule) ? refillCap(s.rule) : 9;
  // gravity per column
  for (let c = 0; c < COLS; c++) {
    const keep: Tile[] = [];
    for (let r = ROWS - 1; r >= 0; r--) if (!cleared.has(r * COLS + c)) keep.push(s.cells[r * COLS + c]!);
    for (let r = ROWS - 1, k = 0; r >= 0; r--, k++) s.cells[r * COLS + c] = k < keep.length ? keep[k]! : spawn(s, c, cap);
  }
  const ev: ClearEvent = { t, len: path.length, golds, combo, points, cells: [...path], tiles };
  s.score += points;
  s.combo = combo;
  s.maxCombo = Math.max(s.maxCombo, combo);
  s.lastClearT = t;
  s.bestChain = Math.max(s.bestChain, path.length);
  s.clears.push(ev);
  s.moves.push({ path: [...path], t });
  ensurePlayable(s);
  return ev;
};

export const cloneGame = (s: GameState): GameState => ({
  ...s,
  cells: [...s.cells],
  next: [...s.next],
  clears: [...s.clears],
  moves: [...s.moves],
});

// ---------- replay (server anti-cheat) ----------
export type ReplayResult =
  | { ok: true; state: GameState }
  | { ok: false; error: string };

export const replay = (dateKey: string, moves: unknown, mods: BoardMods = NO_MODS): ReplayResult => {
  if (!Array.isArray(moves)) return { ok: false, error: 'moves must be an array' };
  if (moves.length > MAX_MOVES) return { ok: false, error: 'too many moves' };
  const s = createDailyGame(dateKey, mods);
  let prevT = -Infinity;
  for (const m of moves as unknown[]) {
    if (typeof m !== 'object' || m === null) return { ok: false, error: 'bad move' };
    const { path, t } = m as { path?: unknown; t?: unknown };
    if (typeof t !== 'number' || !Number.isFinite(t) || t < 0) return { ok: false, error: 'bad timestamp' };
    if (t > s.rule.durationMs + END_GRACE_MS) return { ok: false, error: 'move after time limit' };
    if (!Array.isArray(path) || path.length > CELLS || !path.every((p) => typeof p === 'number'))
      return { ok: false, error: 'bad path' };
    if (t - prevT < minMoveGap(path.length)) return { ok: false, error: 'moves too fast' };
    if (!applyMove(s, path as number[], t)) return { ok: false, error: 'invalid chain' };
    prevT = t;
  }
  return { ok: true, state: s };
};

export const bestChain = (clears: readonly ClearEvent[]): BestChain | null => {
  let best: ClearEvent | null = null;
  for (const c of clears) if (!best || c.points > best.points || (c.points === best.points && c.len > best.len)) best = c;
  return best && { tiles: best.tiles, points: best.points };
};

// ---------- v2.1 par ----------
/** Par calibration: base ms per clear (+0.1 s per tile). Higher = weaker par; 2300 ≈ 2.6 s per clear. */
export const PAR_PACE_MS = 2300;
/**
 * A steady "good human" bot on this board: always the longest chain findChain sees, PAR_PACE_MS + 0.1 s per
 * tile per clear, and every 3rd clear a think pause that drops the combo. Deterministic; a few ms of CPU.
 */
export const parRun = (dateKey: string, mods: BoardMods = NO_MODS): GameState => {
  const s = createDailyGame(dateKey, mods);
  for (let t = 0, i = 1; ; i++) {
    const path = findChain(s);
    if (!path) break;
    const quick = PAR_PACE_MS + 100 * path.length;
    t += i % 3 === 0 ? Math.max(quick, s.rule.comboWindowMs + 400) : quick;
    if (t > s.rule.durationMs) break;
    applyMove(s, path, t);
  }
  return s;
};
export const parFor = (dateKey: string, mods: BoardMods = NO_MODS): Par => {
  const s = parRun(dateKey, mods);
  return { score: s.score, windows: shareWindows(s) };
};

// ---------- share card ----------
/** "Combo 6 (×2.2)", or null when no combo happened (never show a scary "x0"). */
export const comboLabel = (maxCombo: number): string | null =>
  maxCombo > 0 ? `Combo ${maxCombo} (×${(1 + 0.2 * maxCombo).toFixed(1)})` : null;
// v2.0 calibration: strong players still get a varied strip. src/client/pace.ts mirrors it (tests/pace.test.ts).
const windowEmoji = (pts: number): string =>
  pts <= 0 ? '⬛' : pts < 250 ? '🟦' : pts < 600 ? '🟩' : pts < 1200 ? '🟨' : pts < 2200 ? '🟧' : '🟥';

export const shareWindows = (s: Pick<GameState, 'clears' | 'rule'>): number[] => {
  const n = Math.ceil(s.rule.durationMs / 10_000);
  const w = new Array<number>(n).fill(0);
  for (const c of s.clears) w[Math.min(n - 1, Math.floor(c.t / 10_000))]! += c.points;
  return w;
};

export const shareText = (
  s: Pick<GameState, 'clears' | 'rule' | 'score' | 'bestChain' | 'maxCombo'>,
  dayNumber: number,
  rank?: { rank: number; total: number },
): string => {
  const pct = rank ? Math.max(1, Math.ceil((rank.rank / rank.total) * 100)) : null;
  // Last place (or a lone #1) isn't "Top 100%": just "#N".
  const pctPart = rank && rank.total > 1 && rank.rank < rank.total ? ` · Top ${pct}%` : '';
  const rankPart = rank ? ` · #${rank.rank}${pctPart}` : '';
  return [
    `SumChain #${dayNumber} ${s.rule.emoji} ${s.rule.name}`,
    `🔥 ${s.score.toLocaleString('en-US')} pts${rankPart}`,
    [`⛓️ Best chain ${s.bestChain}`, comboLabel(s.maxCombo) && `⚡ ${comboLabel(s.maxCombo)}`].filter(Boolean).join(' · '),
    shareWindows(s).map(windowEmoji).join(''),
  ].join('\n');
};

/** The same card from a stored result's per-window totals (shareText only reads clear t + points). */
export const shareTextFrom = (
  r: { score: number; bestChain: number; maxCombo: number; windows: readonly number[] },
  rule: Rule,
  dayNumber: number,
  rank?: { rank: number; total: number },
): string =>
  shareText(
    {
      rule,
      score: r.score,
      bestChain: r.bestChain,
      maxCombo: r.maxCombo,
      clears: r.windows.map((points, i) => ({ t: i * 10_000, points, len: 0, golds: 0, combo: 0, cells: [], tiles: [] })),
    },
    dayNumber,
    rank,
  );

// ---------- flair ----------
export const FLAIRS = [
  { min: 30, title: 'Grandmaster', emoji: '👑' },
  { min: 14, title: 'Chain Master', emoji: '🔥' },
  { min: 7, title: 'Weaver', emoji: '⚡' },
  { min: 3, title: 'Linker', emoji: '🔗' },
  { min: 1, title: 'Spark', emoji: '✨' },
] as const;
export const flairFor = (streak: number) => FLAIRS.find((f) => streak >= f.min) ?? null;
