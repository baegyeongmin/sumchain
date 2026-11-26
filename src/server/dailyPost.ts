import { dateKeyOf } from '../shared/engine';

export type DailyPostDeps = {
  redis: {
    get: (key: string) => Promise<string | undefined>;
    set: (
      key: string,
      value: string,
      options?: { nx?: boolean; expiration?: Date }
    ) => Promise<string>;
    del: (key: string) => Promise<void>;
  };
  /** reddit.getPostById; a throw means the post is gone. */
  getPost: (id: string) => Promise<{
    removed: boolean;
    spam: boolean;
    removedByCategory?: string | undefined;
    authorName: string;
  }>;
  /** Submits today's post and returns its id. */
  submitPost: (dateKey: string) => Promise<string>;
  now: () => number;
};

/** False when the stored post was deleted, removed or spammed (or can't be fetched). */
export const isLivePost = async (
  getPost: DailyPostDeps['getPost'],
  id: string
): Promise<boolean> => {
  try {
    const post = await getPost(id);
    return !(
      post.removed ||
      post.spam ||
      post.removedByCategory ||
      post.authorName === '[deleted]'
    );
  } catch {
    return false;
  }
};

/**
 * Today's post id, creating it once. A stored post that is gone is replaced.
 * A 120 s NX lock keeps concurrent triggers from making duplicates.
 */
export const createDailyPost = async ({
  redis,
  getPost,
  submitPost,
  now,
}: DailyPostDeps): Promise<string> => {
  const dateKey = dateKeyOf(now());
  const key = `sc:dailyPost:${dateKey}`;
  const stale = await redis.get(key);
  if (stale && (await isLivePost(getPost, stale))) return stale;
  const lock = `${key}:creating`;
  if (
    (await redis.set(lock, '1', {
      nx: true,
      expiration: new Date(now() + 120_000),
    })) !== 'OK'
  ) {
    const created = await redis.get(key);
    if (created && created !== stale) return created;
    throw new Error('Today’s post is being created; retry shortly');
  }
  try {
    const duplicate = await redis.get(key);
    if (duplicate && duplicate !== stale) return duplicate;
    if (stale) await redis.del(key);
    const id = await submitPost(dateKey);
    await redis.set(key, id);
    await redis.set(`sc:postDate:${id}`, dateKey);
    return id;
  } finally {
    await redis.del(lock);
  }
};
