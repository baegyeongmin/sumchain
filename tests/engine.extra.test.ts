import { describe, expect, it } from 'vitest';
import {
  COMBO_CAP, COMBO_WINDOW_MS, MIN_MOVE_GAP_MS, MIN_MS_PER_TILE, RULES, applyMove, chainPoints, createDailyGame, dateKeyOf, findChain,
  isPathShapeValid, replay, ruleById, ruleFor, type GameState,
} from '../src/shared/engine';

const day = (n: number) => dateKeyOf(Date.UTC(2026, 10, 25 + n));
const dayWithRule = (id: string) => {
  for (let n = 0; n < RULES.length; n++) if (ruleFor(day(n)).id === id) return day(n);
  throw new Error(`no day for rule ${id}`);
};
const assertBoard = (s: GameState) => {
  expect(findChain(s), `dead board ${s.seed} ${s.rule.id}`).not.toBeNull();
  for (const t of s.cells) {
    expect(t.v).toBeGreaterThanOrEqual(1);
    expect(t.v).toBeLessThanOrEqual(s.rule.maxValue);
  }
};
const play = (s: GameState, t: number) => applyMove(s, findChain(s)!, t)!;

describe('no dead boards, values in range', () => {
  it('all 7 rules over 30 days: after create and after each move', () => {
    for (let n = 0; n < 30; n++) {
      const s = createDailyGame(day(n));
      assertBoard(s);
      for (let i = 0; i < 12; i++) {
        expect(play(s, i * 1000)).not.toBeNull();
        assertBoard(s);
      }
    }
  });
  it('covers every rule within the 30 days', () => {
    expect(new Set(Array.from({ length: 30 }, (_, n) => ruleFor(day(n)).id)).size).toBe(RULES.length);
  });
});

describe('rule specifics', () => {
  it('nodiag rejects diagonal chains even when the sum is right; classic accepts them', () => {
    const force = (key: string) => {
      const s = createDailyGame(key);
      s.cells[0] = { id: 'x:0', v: 5, gold: false };
      s.cells[7] = { id: 'x:1', v: 5, gold: false }; // diagonal neighbour of cell 0
      return s;
    };
    const nd = force(dayWithRule('nodiag'));
    expect(nd.rule.diagonals).toBe(false);
    expect(isPathShapeValid(nd, [0, 7])).toBe(false);
    expect(applyMove(nd, [0, 7], 0)).toBeNull();
    const cl = force(dayWithRule('classic'));
    expect(applyMove(cl, [0, 7], 0)).not.toBeNull();
  });

  it('nodiag boards are always solvable with orthogonal-only chains', () => {
    const s = createDailyGame(dayWithRule('nodiag'));
    for (let i = 0; i < 20; i++) {
      const c = findChain(s)!;
      for (let j = 1; j < c.length; j++) {
        const a = c[j - 1]!, b = c[j]!;
        expect(Math.abs(Math.floor(a / 6) - Math.floor(b / 6)) + Math.abs((a % 6) - (b % 6))).toBe(1);
      }
      play(s, i * 1000);
    }
  });

  it('blitz replay rejects t > 46.5 s, accepts exactly 46.5 s', () => {
    const key = dayWithRule('blitz');
    expect(ruleById('blitz').durationMs).toBe(45_000);
    const s = createDailyGame(key);
    const path = findChain(s)!;
    expect(replay(key, [{ path, t: 46_500 }]).ok).toBe(true);
    expect(replay(key, [{ path, t: 46_501 }]).ok).toBe(false);
    // same time is fine on a 60 s rule
    const ck = dayWithRule('classic');
    const cp = findChain(createDailyGame(ck))!;
    expect(replay(ck, [{ path: cp, t: 46_501 }]).ok).toBe(true);
  });

  it('smallfry only spawns 1..5', () => {
    const s = createDailyGame(dayWithRule('smallfry'));
    for (let i = 0; i < 20; i++) {
      play(s, i * 1000);
      expect(s.cells.every((t) => t.v <= 5)).toBe(true);
    }
  });
});

describe('scoring', () => {
  it('gold doubles each time (formula and live engine)', () => {
    const r = RULES[0]!;
    expect(chainPoints(3, 0, 0, r)).toBe(90);
    expect(chainPoints(3, 1, 0, r)).toBe(180);
    expect(chainPoints(3, 2, 0, r)).toBe(360);
    expect(chainPoints(4, 1, 0, ruleById('nodiag'))).toBe(Math.round(10 * 16 * 2 * 1.5));
    const s = createDailyGame(dayWithRule('goldrush'));
    let seenGold = false;
    for (let i = 0; i < 30; i++) {
      const ev = play(s, i * 5000); // 5 s apart → combo 0
      if (ev.golds > 0) seenGold = true;
      expect(ev.points).toBe(chainPoints(ev.len, ev.golds, 0, s.rule));
    }
    expect(seenGold).toBe(true);
  });

  it('combo window boundary: 2500 ms keeps combo, 2501 ms resets', () => {
    const run = (gap: number) => {
      const s = createDailyGame(day(0));
      play(s, 1000);
      return play(s, 1000 + gap);
    };
    expect(COMBO_WINDOW_MS).toBe(2500);
    expect(run(2500).combo).toBe(1);
    expect(run(2501).combo).toBe(0);
  });

  it('combo caps at 10 (x3.0)', () => {
    const s = createDailyGame(day(0));
    let last = play(s, 0);
    for (let i = 1; i <= 15; i++) last = play(s, i * 200);
    expect(s.maxCombo).toBe(COMBO_CAP);
    expect(last.combo).toBe(COMBO_CAP);
    expect(last.points).toBe(chainPoints(last.len, last.golds, COMBO_CAP, s.rule));
    expect(chainPoints(2, 0, COMBO_CAP, RULES[0]!)).toBe(120); // 40 * 3.0
  });

  it('replay rejects a long chain released too soon after the previous move', () => {
    const key = day(0);
    const s = createDailyGame(key);
    play(s, 1000);
    const long = findChain(s)!;
    expect(long.length * MIN_MS_PER_TILE).toBeGreaterThan(MIN_MOVE_GAP_MS); // needs a chain of ≥3 tiles
    const need = Math.max(MIN_MOVE_GAP_MS, long.length * MIN_MS_PER_TILE);
    const first = s.moves[0]!;
    expect(replay(key, [first, { path: long, t: 1000 + need - 1 }]).ok).toBe(false);
    expect(replay(key, [first, { path: long, t: 1000 + need }]).ok).toBe(true);
  });

  it('replay of a 60-move session equals the live score', () => {
    for (const n of [0, 2, 4]) {
      const key = day(n);
      const s = createDailyGame(key);
      let t = 0;
      for (let i = 0; i < 60; i++) {
        const chain = findChain(s)!;
        t += Math.max(i % 2 ? 1200 : 300, chain.length * MIN_MS_PER_TILE);
        if (t > s.rule.durationMs) break;
        applyMove(s, chain, t);
      }
      expect(s.moves.length).toBeGreaterThanOrEqual(30);
      const r = replay(key, JSON.parse(JSON.stringify(s.moves)));
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(r.state.score).toBe(s.score);
        expect(r.state.maxCombo).toBe(s.maxCombo);
        expect(r.state.bestChain).toBe(s.bestChain);
      }
    }
  });
});
