import { describe, expect, it } from 'vitest';
import { RULES, shareText, type ClearEvent } from '../src/shared/engine';
import { paceTier } from '../src/client/pace';

// One clear per 10 s window with the given points, as Results rebuilds them.
const clears = (pts: number[]): ClearEvent[] =>
  pts.map((points, i) => ({ t: i * 10_000 + 1, points, len: 2, golds: 0, combo: 0, cells: [], tiles: [] }));

describe('on-screen pace heatmap', () => {
  it('uses exactly the tiers of the Reddit share-card emoji strip (boundaries included)', () => {
    const samples = [0, 1, 99, 100, 249, 250, 499, 500, 899, 900, 5000];
    for (let i = 0; i < samples.length; i += 6) {
      const pts = samples.slice(i, i + 6);
      while (pts.length < 6) pts.push(0);
      const strip = [...(shareText({ rule: RULES[0]!, score: 1, bestChain: 2, maxCombo: 0, clears: clears(pts) }, 1).split('\n').at(-1) ?? '')];
      expect(strip).toEqual(pts.map((p) => paceTier(p).emoji));
    }
  });
});
