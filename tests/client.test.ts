import { afterEach, describe, expect, it, vi } from 'vitest';
import { INIT_TIMEOUT_MS, flairToast } from '../src/client/api';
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
