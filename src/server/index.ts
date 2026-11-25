import {
  context,
  createServer,
  getServerPort,
  reddit,
  redis,
} from '@devvit/web/server';
import { getRequestListener } from '@hono/node-server';
import type { UiResponse } from '@devvit/web/shared';
import { dateKeyOf, dayNumberOf, ruleFor } from '../shared/engine';
import { createApp } from './app';
import { redisStore } from './core/redisStore';

const app = createApp({
  store: redisStore(redis),
  getUsername: async () => (await reddit.getCurrentUsername()) ?? null,
  getPostDateKey: async () => {
    if (!context.postId) return null;
    const mapped = await redis.get(`sc:postDate:${context.postId}`);
    if (mapped) return mapped;
    return typeof context.postData?.dateKey === 'string'
      ? context.postData.dateKey
      : null;
  },
  now: Date.now,
  postComment: async (text) => {
    if (!context.postId) throw new Error('A post is required to comment');
    const comment = await reddit.submitComment({
      id: context.postId,
      text,
      runAs: 'USER',
    });
    return { url: comment.url };
  },
  getSubredditName: async () => context.subredditName ?? null,
  setUserFlair: async (username, text) => {
    if (!context.subredditName) return;
    await reddit.setUserFlair({ subredditName: context.subredditName, username, text });
  },
  getAvatarUrl: (username) => reddit.getSnoovatarUrl(username),
});

const createDailyPost = async (): Promise<string> => {
  const dateKey = dateKeyOf(Date.now());
  const key = `sc:dailyPost:${dateKey}`;
  const existing = await redis.get(key);
  if (existing) return existing;
  const lock = `${key}:creating`;
  if (
    (await redis.set(lock, '1', {
      nx: true,
      expiration: new Date(Date.now() + 120_000),
    })) !== 'OK'
  ) {
    const created = await redis.get(key);
    if (created) return created;
    throw new Error('Today’s post is being created; retry shortly');
  }
  try {
    const duplicate = await redis.get(key);
    if (duplicate) return duplicate;
    const rule = ruleFor(dateKey);
    const post = await reddit.submitCustomPost({
      title: `SumChain #${dayNumberOf(dateKey)} — ${rule.emoji} ${rule.name} | Can you beat today's board?`,
      entry: 'default',
      postData: { dateKey },
    });
    await redis.set(key, post.id);
    await redis.set(`sc:postDate:${post.id}`, dateKey);
    return post.id;
  } finally {
    await redis.del(lock);
  }
};

app.post('/internal/menu/create-post', async (c) => {
  const id = await createDailyPost();
  return c.json<UiResponse>({
    navigateTo: `https://www.reddit.com/comments/${id.slice(3)}`,
  });
});
app.post('/internal/triggers/install', async (c) => {
  await createDailyPost();
  return c.json({ status: 'ok' });
});
app.post('/internal/scheduler/daily-post', async (c) => {
  await createDailyPost();
  return c.json({ status: 'ok' });
});

createServer(getRequestListener(app.fetch)).listen(getServerPort());
