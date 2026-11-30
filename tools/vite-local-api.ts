import { getRequestListener } from '@hono/node-server';
import type { Plugin } from 'vite';
import { createApp, isDateKey } from '../src/server/app';
import { memoryStore } from '../src/server/core/store';
import { dateKeyOf } from '../src/shared/engine';
import type { BoardMods } from '../src/shared/api';

// Local-only avatar stand-in so avatar rendering can be tested: any snoo_* user gets a tiny SVG.
const fakeAvatar = (name: string): string =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="16" fill="#ff4500"/><text x="16" y="21" font-size="14" text-anchor="middle" fill="#fff" font-family="sans-serif">${name.charAt(5).toUpperCase() || 'S'}</text></svg>`
  )}`;

// One in-memory store per Vite process; request identity is captured per request.
export const localApi = (): Plugin => {
  const store = memoryStore();
  return {
    name: 'sumchain-local-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        if (!url.pathname.startsWith('/api/')) {
          next();
          return;
        }
        const cookies = new Map(
          (req.headers.cookie ?? '').split(';').map((part) => {
            const [key, ...value] = part.trim().split('=');
            return [key, value.join('=')];
          })
        );
        let page: URL | null = null;
        try {
          page = req.headers.referer ? new URL(req.headers.referer) : null;
        } catch {
          /* No page overrides. */
        }
        let cookieUser: string | undefined;
        try {
          cookieUser = decodeURIComponent(cookies.get('sc_local_user') ?? '');
        } catch {
          /* Ignore malformed cookies. */
        }
        const rawUser =
          url.searchParams.get('user') ??
          page?.searchParams.get('user') ??
          cookieUser;
        const username = rawUser ? rawUser.slice(0, 40) : 'local_tester';
        // Date comes only from the URL: a sticky cookie silently turned later runs into archive (unranked) mode.
        const rawDate = url.searchParams.get('date') ?? page?.searchParams.get('date');
        const date = isDateKey(rawDate) ? rawDate : null;
        // ?bonus=gold|super and/or ?twist=gold|combo[&twistBy=name] force this date's frozen mods (local only).
        const param = (key: string) => url.searchParams.get(key) ?? page?.searchParams.get(key) ?? null;
        const rawBonus = param('bonus');
        const rawTwist = param('twist');
        if (rawBonus !== null || rawTwist !== null) {
          const twist = rawTwist === 'gold' || rawTwist === 'combo' ? rawTwist : null;
          const mods: BoardMods = {
            bonus: rawBonus === 'gold' || rawBonus === 'super' ? rawBonus : 'none',
            twist,
            twistBy: twist ? (param('twistBy') ?? 'champ').slice(0, 40) : null,
          };
          await store.set(`sc:mods:${date ?? dateKeyOf(Date.now())}`, JSON.stringify(mods));
        }
        res.setHeader('Set-Cookie', [
          `sc_local_user=${encodeURIComponent(username)}; Path=/; SameSite=Lax`,
          'sc_local_date=; Path=/; Max-Age=0', // expire cookies left by older previews
        ]);
        const app = createApp({
          store,
          getUsername: async () => (username === 'anonymous' ? null : username),
          getPostDateKey: async () => date,
          now: Date.now,
          getSubredditName: async () => 'sumchain_dev', // local preview stand-in
          getTodayPostId: async () => 't3_localtoday', // shows the archive bridge locally
          getAvatarUrl: async (name) => (name.startsWith('snoo_') ? fakeAvatar(name) : undefined),
          subscribe: async () => {}, // local stand-in: Join always succeeds
          // Local stand-in for a subreddit with user flair enabled; ?flair=off previews the disabled case.
          ...(param('flair') === 'off' ? {} : { setUserFlair: async () => {} }),
        });
        void getRequestListener(app.fetch)(req, res);
      });
    },
  };
};
