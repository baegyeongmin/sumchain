// Boots the local preview via Vite's JS API, checks the pages + /api/init, then closes the server.
// Usage: node scripts/smoke.mjs   (needs vite.local.config.ts from kc-server)
import { createServer } from 'vite';

const fail = (msg) => {
  console.error(`✗ ${msg}`);
  process.exitCode = 1;
};
const ok = (msg) => console.log(`✓ ${msg}`);

const server = await createServer({
  configFile: 'vite.local.config.ts',
  server: { port: 0, strictPort: false, host: '127.0.0.1' },
  logLevel: 'warn',
});
try {
  await server.listen();
  const addr = server.httpServer?.address();
  if (!addr || typeof addr === 'string') throw new Error('server has no TCP address');
  const base = `http://127.0.0.1:${addr.port}`;

  for (const page of ['/splash.html', '/game.html']) {
    const res = await fetch(base + page);
    const html = await res.text();
    if (res.status !== 200) fail(`${page} → ${res.status}`);
    else if (!/<div id="root"|<script/.test(html)) fail(`${page} has no root/script`);
    else ok(`${page} 200 (${html.length} bytes)`);
  }

  const res = await fetch(`${base}/api/init`);
  const body = await res.json();
  const shape = {
    type: 'init', username: 'string', loggedIn: 'boolean', dateKey: 'string', todayKey: 'string',
    dayNumber: 'number', ruleId: 'string', ranked: 'boolean', players: 'number',
  };
  const bad = Object.entries(shape).filter(([k, t]) => (k === 'type' ? body[k] !== t : typeof body[k] !== t));
  if (res.status !== 200) fail(`/api/init → ${res.status}`);
  else if (bad.length) fail(`/api/init bad fields: ${bad.map(([k]) => k).join(', ')}`);
  else if (!Array.isArray(body.top) || typeof body.streak?.current !== 'number') fail('/api/init missing top/streak');
  else if (!/^\d{4}-\d{2}-\d{2}$/.test(body.dateKey)) fail(`/api/init bad dateKey ${body.dateKey}`);
  else ok(`/api/init 200 (user=${body.username}, #${body.dayNumber} ${body.ruleId})`);

  if (typeof body.mods?.bonus !== 'string' || typeof body.champion?.canPick !== 'boolean' || body.todayPostId !== 't3_localtoday')
    fail('/api/init missing v2.0 mods/champion/todayPostId');
  else ok(`/api/init v2.0 fields (bonus=${body.mods.bonus}, ranked=${body.ranked})`);

  const start = await fetch(`${base}/api/start?user=smoke_${Date.now()}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ dateKey: body.dateKey }),
  });
  const startBody = await start.json();
  if (start.status !== 200 || startBody.type !== 'start' || startBody.ok !== true) fail(`/api/start → ${start.status}`);
  else ok('/api/start 200');

  const lb = await fetch(`${base}/api/leaderboard?date=${body.dateKey}`);
  const lbBody = await lb.json();
  if (lb.status !== 200 || lbBody.type !== 'leaderboard' || !Array.isArray(lbBody.top)) fail('/api/leaderboard bad response');
  else ok('/api/leaderboard 200');
} catch (e) {
  fail(e instanceof Error ? e.stack ?? e.message : String(e));
} finally {
  await server.close();
}
console.log(process.exitCode ? 'SMOKE FAILED' : 'SMOKE OK');
