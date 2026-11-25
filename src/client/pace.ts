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
  pts <= 0 ? 0 : pts < 100 ? 1 : pts < 250 ? 2 : pts < 500 ? 3 : pts < 900 ? 4 : 5;

export const paceTier = (pts: number): PaceTier => TIERS[paceLevel(pts)]!;
