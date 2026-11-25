import { describe, expect, it } from 'vitest';
import { RULES, shareText, type ClearEvent } from '../src/shared/engine';
import { paceTier } from '../src/client/pace';

// One clear per 10 s window with the given points, as Results rebuilds them.
const clears = (pts: number[]): ClearEvent[] =>
  pts.map((points, i) => ({ t: i * 10_000 + 1, points, len: 2, golds: 0, combo: 0, cells: [], tiles: [] }));
const strip = (pts: number[]): string[] =>
  [...(shareText({ rule: RULES[0]!, score: 1, bestChain: 2, maxCombo: 0, clears: clears(pts) }, 1).split('\n').at(-1) ?? '')];

describe('pace tiers (v2.0 calibration)', () => {
  // Boundaries on both sides of every threshold: 0 ⬛, <250 🟦, <600 🟩, <1200 🟨, <2200 🟧, ≥2200 🟥.
  const samples = [0, 1, 249, 250, 599, 600, 1199, 1200, 2199, 2200, 9000, 0];
  const expected = ['⬛', '🟦', '🟦', '🟩', '🟩', '🟨', '🟨', '🟧', '🟧', '🟥', '🟥', '⬛'];

  it('share-card strip uses the calibrated thresholds', () => {
    expect([...strip(samples.slice(0, 6)), ...strip(samples.slice(6))]).toEqual(expected);
  });

  it('on-screen heatmap (src/client/pace.ts) never drifts from the share card', () => {
    expect(samples.map((p) => paceTier(p).emoji)).toEqual(expected);
  });
});
