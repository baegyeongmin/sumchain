import { describe, expect, it } from 'vitest';
import { createApp } from './app';
import { memoryStore } from './core/store';
import { createDailyGame, findChain } from '../shared/engine';
import type { CommentResponse, SubmitResponse } from '../shared/api';

const date = '2026-11-25';
const setup = (postComment?: (text: string) => Promise<{ url?: string }>) =>
  createApp({
    store: memoryStore(),
    getUsername: async () => 'alice',
    getPostDateKey: async () => date,
    now: () => Date.parse(`${date}T12:00:00Z`),
    ...(postComment ? { postComment } : {}),
  });
const post = (app: ReturnType<typeof createApp>, path: string, body: unknown) =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('concurrent writes and retry boundaries', () => {
  it('keeps one immutable score when two different runs arrive together', async () => {
    const app = setup();
    const path = findChain(createDailyGame(date));
    expect(path).not.toBeNull();
    const responses = await Promise.all([
      post(app, '/api/submit', { dateKey: date, moves: [] }),
      post(app, '/api/submit', { dateKey: date, moves: [{ path, t: 1000 }] }),
    ]);
    const results: SubmitResponse[] = await Promise.all(
      responses.map((response) => response.json())
    );
    expect(results.filter((response) => !response.alreadyPlayed)).toHaveLength(
      1
    );
    expect(results[0]?.result.score).toBe(results[1]?.result.score);
    expect(
      results.every(
        (response) =>
          response.result.total === 1 && response.streak.current === 1
      )
    ).toBe(true);
  });

  it('allows only one concurrent Reddit comment and retries a failed attempt', async () => {
    let calls = 0;
    let fail = true;
    const app = setup(async () => {
      calls++;
      if (fail) throw new Error('Reddit unavailable');
      return { url: 'https://www.reddit.com/comments/example' };
    });
    const body = {};
    await post(app, '/api/submit', { dateKey: date, moves: [] });
    expect((await post(app, '/api/comment', body)).status).toBe(500);
    fail = false;
    const responses = await Promise.all([
      post(app, '/api/comment', body),
      post(app, '/api/comment', body),
    ]);
    const results: CommentResponse[] = await Promise.all(
      responses.map((response) => response.json())
    );
    expect(results.filter((response) => response.ok)).toHaveLength(1);
    expect(calls).toBe(2);
  });

  it('rejects normalized invalid dates without reserving a ranked run', async () => {
    const app = setup();
    expect(
      (await post(app, '/api/submit', { dateKey: '2026-02-30', moves: [] }))
        .status
    ).toBe(400);
    expect(
      (await post(app, '/api/submit', { dateKey: date, moves: [] })).status
    ).toBe(200);
  });
});
