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
import { createApp, recapText } from './app';
import { redisStore } from './core/redisStore';

const store = redisStore(redis);
const app = createApp({
  store,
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
  getTodayPostId: async () =>
    (await redis.get(`sc:dailyPost:${dateKeyOf(Date.now())}`)) ?? null,
});

const isPostId = (id: string): id is `t3_${string}` => id.startsWith('t3_');

/** Yesterday's champion, posted once as the app on today's post. Never breaks post creation. */
const postRecap = async (postId: string): Promise<void> => {
  const lock = `sc:recap:${dateKeyOf(Date.now())}`;
  try {
    const text = await recapText(store, dateKeyOf(Date.now()));
    if (!text || !isPostId(postId) || !(await store.setIfAbsent(lock, postId)))
      return;
    try {
      await reddit.submitComment({ id: postId, text });
    } catch (err) {
      await store.del(lock); // let the next trigger retry
      throw err;
    }
  } catch (err) {
    console.warn('SumChain: daily recap failed', err);
  }
};
const createDailyPostWithRecap = async (): Promise<string> => {
  const id = await createDailyPost();
  await postRecap(id);
  return id;
};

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
  const id = await createDailyPostWithRecap();
  return c.json<UiResponse>({
    navigateTo: `https://www.reddit.com/comments/${id.slice(3)}`,
  });
});
app.post('/internal/triggers/install', async (c) => {
  await createDailyPostWithRecap();
  return c.json({ status: 'ok' });
});
app.post('/internal/scheduler/daily-post', async (c) => {
  await createDailyPostWithRecap();
  return c.json({ status: 'ok' });
});

createServer(getRequestListener(app.fetch)).listen(getServerPort());
