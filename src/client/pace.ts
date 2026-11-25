// On-screen pace heatmap tiers. Thresholds mirror the share-card emoji in
// shareText (src/shared/engine.ts); tests/pace.test.ts keeps them in sync.
export type PaceTier = { name: string; emoji: string };

const TIERS: readonly PaceTier[] = [
  { name: 'idle', emoji: '⬛' },
  { name: 'warm-up', emoji: '🟦' },
  { name: 'steady', emoji: '🟩' },
  { name: 'good', emoji: '🟨' },
  { name: 'hot', emoji: '🟧' },
  { name: 'on fire', emoji: '🟥' },
];

export const paceLevel = (pts: number): number =>
  pts <= 0 ? 0 : pts < 250 ? 1 : pts < 600 ? 2 : pts < 1200 ? 3 : pts < 2200 ? 4 : 5;

export const paceTier = (pts: number): PaceTier => TIERS[paceLevel(pts)]!;

/** Rival's cumulative score `ms` into their run: linear interpolation inside each 10 s window. */
export const rivalAt = (windows: readonly number[], ms: number): number => {
  const k = Math.max(0, ms) / 10_000;
  const i = Math.floor(k);
  let sum = 0;
  for (let j = 0; j < Math.min(i, windows.length); j++) sum += windows[j] ?? 0;
  return Math.round(sum + (windows[i] ?? 0) * (k - i));
};
