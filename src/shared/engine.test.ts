import { describe, expect, it } from 'vitest';
import {
  CELLS, RULES, applyMove, createDailyGame, dateKeyOf, dayNumberOf, findChain, isAdjacent,
  replay, ruleFor, ruleById, createGame, minMoveGap, shareText, chainPoints, flairFor,
  heavyThreshold, refillCap, comboLabel, bestChain,
} from './engine';

const DAY = '2026-11-25';

describe('dates & rules', () => {
  it('puzzle #1 is launch day and rules rotate without repeats', () => {
    expect(dayNumberOf(DAY)).toBe(1);
    expect(dayNumberOf('2026-11-26')).toBe(2);
    expect(dateKeyOf(Date.UTC(2026, 10, 25, 23, 59))).toBe(DAY);
    const ids = Array.from({ length: 14 }, (_, i) => ruleFor(dateKeyOf(Date.UTC(2026, 10, 25 + i))).id);
    for (let i = 1; i < ids.length; i++) expect(ids[i]).not.toBe(ids[i - 1]);
    expect(new Set(ids).size).toBe(RULES.length);
  });
});

describe('determinism', () => {
  it('same date → same board, different date → different board', () => {
    const a = createDailyGame(DAY), b = createDailyGame(DAY), c = createDailyGame('2026-11-26');
    expect(a.cells).toEqual(b.cells);
    expect(a.cells).not.toEqual(c.cells);
    expect(a.cells).toHaveLength(CELLS);
  });
});

describe('moves & scoring', () => {
  it('adjacency respects diagonals flag', () => {
    expect(isAdjacent(0, 7, true)).toBe(true);
    expect(isAdjacent(0, 7, false)).toBe(false);
    expect(isAdjacent(5, 6, true)).toBe(false); // row wrap
  });

  it('points formula', () => {
    expect(chainPoints(2, 0, 0, RULES[0]!)).toBe(40);
    expect(chainPoints(6, 1, 5, RULES[0]!)).toBe(1440);
  });

  it('playing found chains scores and replays identically on the server', () => {
    for (let d = 0; d < 7; d++) {
      const key = dateKeyOf(Date.UTC(2026, 10, 25 + d));
      const s = createDailyGame(key);
      for (let i = 0; i < 40; i++) {
        const chain = findChain(s);
        expect(chain).not.toBeNull();
        expect(applyMove(s, chain!, i * 1000)).not.toBeNull();
      }
      const r = replay(key, s.moves);
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.state.score).toBe(s.score);
      expect(s.score).toBeGreaterThan(0);
    }
  });

  it('invalid chain leaves state untouched', () => {
    const s = createDailyGame(DAY);
    const before = JSON.stringify(s.cells);
    expect(applyMove(s, [0, 35], 0)).toBeNull();
    expect(applyMove(s, [0], 0)).toBeNull();
    expect(JSON.stringify(s.cells)).toBe(before);
  });
});

describe('anti-cheat replay', () => {
  const good = () => {
    const s = createDailyGame(DAY);
    applyMove(s, findChain(s)!, 500);
    applyMove(s, findChain(s)!, 1500);
    return s.moves;
  };
  it('rejects garbage, fast, late and forged moves', () => {
    expect(replay(DAY, 'x').ok).toBe(false);
    const m = good();
    expect(replay(DAY, m).ok).toBe(true);
    expect(replay(DAY, [m[0], { ...m[1]!, t: m[0]!.t + 10 }]).ok).toBe(false);
    expect(replay(DAY, [{ ...m[0]!, t: 999_999 }]).ok).toBe(false);
    expect(replay(DAY, [m[0], m[0]]).ok).toBe(false);
    expect(replay(DAY, new Array(401).fill(m[0])).ok).toBe(false);
  });
});

describe('share & flair', () => {
  it('share card is spoiler-free and well-formed', () => {
    const s = createDailyGame(DAY);
    applyMove(s, findChain(s)!, 3000);
    const txt = shareText(s, 1, { rank: 4, total: 100 });
    expect(txt.split('\n')).toHaveLength(4);
    expect(txt).toContain('SumChain #1');
    expect(txt).toContain('Top 4%');
    expect(txt).not.toMatch(/\d:\d/); // no tile ids / board info
  });
  it('flair thresholds', () => {
    expect(flairFor(0)).toBeNull();
    expect(flairFor(1)?.title).toBe('Spark');
    expect(flairFor(3)?.title).toBe('Linker');
    expect(flairFor(7)?.title).toBe('Weaver');
    expect(flairFor(14)?.title).toBe('Chain Master');
    expect(flairFor(31)?.title).toBe('Grandmaster');
  });
});

describe('balance', () => {
  it('no tile can exceed target-1 (lucky7 never spawns uncleareable 7+)', () => {
    const s = createGame('lucky', ruleById('lucky7'));
    for (let i = 0; i < 40; i++) applyMove(s, findChain(s)!, i * 1000);
    expect(Math.max(...s.cells.map((t) => t.v))).toBeLessThanOrEqual(6);
  });
  it('minMoveGap scales with chain length', () => {
    expect(minMoveGap(2)).toBe(120);
    expect(minMoveGap(8)).toBe(360);
  });
});

describe('v1.1 polish', () => {
  it('anti-clog is proportional to the target', () => {
    const t = (id: string) => ruleById(id);
    expect(heavyThreshold(t('classic'))).toBeCloseTo(5.5);
    expect(heavyThreshold(t('lucky7'))).toBeCloseTo(3.85);
    expect(heavyThreshold(t('fifteen'))).toBeCloseTo(5.5); // capped: 8.25 is unreachable with 1–9 tiles
    expect(refillCap(t('classic'))).toBe(4);
    expect(refillCap(t('lucky7'))).toBe(3);
    expect(refillCap(t('fifteen'))).toBe(6);
  });

  it('refills after a heavy board never exceed refillCap (every rule)', () => {
    let heavyMoves = 0;
    for (const rule of RULES) {
      const s = createGame(`clog:${rule.id}`, rule);
      for (let i = 0; i < 50; i++) {
        const chain = findChain(s)!;
        const cleared = new Set(chain);
        const rest = s.cells.filter((_, j) => !cleared.has(j));
        const heavy = rest.reduce((a, x) => a + x.v, 0) / rest.length > heavyThreshold(rule);
        const before = new Set(s.cells.map((x) => x.id));
        const refreshes = s.refreshes;
        applyMove(s, chain, i * 1000);
        if (!heavy || s.refreshes !== refreshes) continue; // a full refresh draws uncapped tiles
        heavyMoves++;
        for (const x of s.cells) if (!before.has(x.id)) expect(x.v).toBeLessThanOrEqual(refillCap(rule));
      }
    }
    expect(heavyMoves).toBeGreaterThan(0);
  });

  it('combo label: omitted at 0, multiplier shown above 0', () => {
    expect(comboLabel(0)).toBeNull();
    expect(comboLabel(6)).toBe('Combo 6 (×2.2)');
    const s = createDailyGame(DAY);
    applyMove(s, findChain(s)!, 1000);
    expect(s.maxCombo).toBe(0);
    expect(shareText(s, 1)).not.toMatch(/Combo|x0/);
    applyMove(s, findChain(s)!, 2000);
    expect(s.maxCombo).toBe(1);
    expect(shareText(s, 1)).toContain('⚡ Combo 1 (×1.2)');
  });

  it('bestChain tracks the highest-scoring chain with its tile values', () => {
    expect(bestChain([])).toBeNull();
    const s = createDailyGame(DAY);
    for (let i = 0; i < 10; i++) applyMove(s, findChain(s)!, i * 4000);
    const best = bestChain(s.clears)!;
    expect(best.points).toBe(Math.max(...s.clears.map((c) => c.points)));
    expect(best.tiles.reduce((a, x) => a + x.v, 0)).toBe(s.rule.target);
    const r = replay(DAY, s.moves);
    expect(r.ok && bestChain(r.state.clears)).toEqual(best);
  });
});
