import { afterEach, describe, expect, it, vi } from 'vitest';
import { INIT_TIMEOUT_MS, flairToast } from '../src/client/api';
import { crowdText, parDelta, replayCursor, replayFrames, rowActionable } from '../src/client/logic';
import { copyText } from '../src/client/platform';

afterEach(() => vi.unstubAllGlobals());

describe('v2.0.3 client', () => {
  it('/api/init waits 15 s before giving up (M1)', () => {
    expect(INIT_TIMEOUT_MS).toBe(15_000);
  });

  it('copyText resolves false when clipboard and execCommand both throw (L8)', async () => {
    const boom = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.reject(new Error('denied')) } });
    vi.stubGlobal('document', {
      createElement: () => ({ style: {}, select: () => undefined, remove: () => undefined }),
      body: { appendChild: (x: unknown) => x },
      execCommand: boom,
    });
    await expect(copyText('hi')).resolves.toBe(false);
  });

  it('flair toast always gives feedback (M9)', () => {
    const r = { type: 'flair' as const };
    expect(flairToast({ ...r, optIn: true, applied: true })).toBe('Streak flair is on');
    expect(flairToast({ ...r, optIn: true, applied: false })).toBe('Saved. Flair shows after your next ranked run today.');
    expect(flairToast({ ...r, optIn: true, applied: false, message: 'User flair is off in this subreddit' })).toBe(
      'User flair is off in this subreddit',
    );
    expect(flairToast({ ...r, optIn: false, applied: false })).toBe('Streak flair is off');
  });
});

describe('v2.1 client helpers', () => {
  it('par delta text', () => {
    expect(parDelta(8080, 6200)).toBe('+1,880 over par');
    expect(parDelta(5880, 6200)).toBe('320 under par');
    expect(parDelta(6200, 6200)).toBe('Right on par');
  });

  it('crowd text', () => {
    expect(crowdText(72)).toBe('Longer best chain than 72% of players');
  });

  it('row actions are never on your own row (or offline)', () => {
    expect(rowActionable('sum_queen', 'me', false)).toBe(true);
    expect(rowActionable('me', 'me', false)).toBe(false);
    expect(rowActionable('sum_queen', 'me', true)).toBe(false);
  });

  it('replay scheduler: moves -> frames at 2x, traced before each clear', () => {
    const moves = [
      { path: [0, 1], t: 1000 },
      { path: [2, 3], t: 1300 },
      { path: [4, 5], t: 9000 },
    ];
    const f = replayFrames(moves, 2, 220);
    expect(f.map((x) => x.at)).toEqual([500, 650, 4500]);
    // trace starts traceMs early, but never before the previous clear
    expect(f.map((x) => x.traceAt)).toEqual([280, 500, 4280]);
    expect(replayCursor(f, 0)).toEqual({ applied: 0, tracing: null });
    expect(replayCursor(f, 300)).toEqual({ applied: 0, tracing: 0 });
    expect(replayCursor(f, 500)).toEqual({ applied: 1, tracing: 1 });
    expect(replayCursor(f, 1000)).toEqual({ applied: 2, tracing: null });
    expect(replayCursor(f, 99_999)).toEqual({ applied: 3, tracing: null });
    expect(replayCursor(replayFrames([]), 10)).toEqual({ applied: 0, tracing: null });
  });
});
