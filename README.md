# SumChain

> Drag a chain of tiles that adds up to today's number. 45–60 seconds. Same board for everyone on Reddit.

SumChain is a number-chain puzzle: same board for everyone, one minute. It's built on Reddit's Developer Platform (Devvit Web) as an Interactive Post, for Reddit's Game of the Day Hackathon 2026.
Everyone gets the same board each UTC day and one ranked run of 45–60 seconds. You land on a shared leaderboard and can post a spoiler-free emoji card.

What's unusual is that the subreddit shapes the game. The community goal changes tomorrow's board, today's #1 picks tomorrow's twist, the server replays every run, and you can race or watch anyone on the leaderboard.

## How to play (5-second rules)

1. Press **Play**. The timer (45–60 s by rule) starts on your **first touch**, not on load.
2. **Drag through adjacent tiles** (diagonals allowed unless the daily rule says otherwise). The sum bubble turns **green** when you hit today's target (usually 10).
3. **Release** on the target sum with 2 or more tiles and they clear while new ones fall in. A wrong sum gives a soft shake and costs nothing but time.
4. Drag back onto the previous tile to un-select it. No tile is used twice in one chain. Once the sum overshoots the target, the chain won't grow any further; just slide back one tile.
5. Long chains of small numbers win: `points = 10 × len² × 2^(⭐ in chain) × (1 + 0.2 × combo) × rule multiplier`. Clear again within 2.5 s to build a combo (the combo caps at 10, which is ×3.0).

### Daily Rules (rotating, never the same two days in a row)

> **Want to try all 7 rules now?** Finish (or open) today's run, hit **Practice**, and tap any rule in the picker above the board before your first touch. Practice is never ranked. The daily run stays on today's UTC rule.

| Rule | Effect |
|---|---|
| 🔟 Classic Ten | target 10 |
| ⭐ Gold Rush | gold tiles 3× as common (each ⭐ doubles the chain) |
| 🎯 Fifteen | target 15 |
| ➕ Straight Lines | no diagonals, points ×1.5 |
| ⚡ Blitz | 45 s, points ×1.5 |
| 🍀 Lucky Seven | target 7 |
| 🐟 Small Fry | tiles 1–5 only |

## What's new

### v2.1: race anyone, know your par

- **Yesterday's podium.** The splash shows the top 3 from the day before.
- **A next step on the results screen.** The countdown to the next puzzle sits beside a **Join r/sub** button. Nothing joins unless you tap it.
- **Tap any leaderboard row** for two options. **Race their ghost** starts a practice run on the same board with their pace bar. **Watch their run** plays their moves back at 2×, rebuilt from the stored move log.
- **Replays unlock after your own run.** You can only watch once you've finished (or forfeited) that puzzle's ranked run, so nobody can copy a winning chain before playing.
- **Par.** Each board has a par: the score of a steady-pace bot that takes the longest chain it can find. It's meant to be beaten, and it's the default ghost when there's no rival.
- **Crowd stat.** The results screen can say "Longer best chain than N% of players".

### v2.0.3: pre-deploy polish

The comment button now reads **Post as u/<you>** with a note that it posts a public comment from your account. The flair switch tells you when flair is saved but not applied yet. A slow server shows a Retry button instead of an unranked board. The daily recap names yesterday's champion in bold instead of pinging them with `u/`. If today's post is deleted or removed, the mod menu makes a fresh one. Avatar and flair calls no longer slow down a submit.

### v2.0.2: de-slop and accessibility

Cleanup pass. The chrome emoji on the buttons and HUD are now small SVG icons that look the same on every device. Primary buttons and a few badges got darker text to pass WCAG AA contrast. The mute button and result buttons get bigger tap targets on tall screens. The board, timer and rank result now have proper labels for screen readers. Bonus names are plainer: **Gold + Combo Boost** and **Gold Boost**. Dropped the leftover template notes from the repo.

### v2.0

- Archive posts rank on their own date, with their own leaderboard, goal and comment. A "Today's #M is live" banner jumps to the current post.
- Streak and flair only count a run that *started* on its post's date, so a run begun at 23:59 still counts if it lands after midnight.
- The first touch claims `POST /api/start`. Reload without submitting and the ranked run is gone. Runs sent from a background tab still submit, using `keepalive`.
- Community stakes: 500+ tiles cleared today gives tomorrow's board +15% gold. 5,000+ gives +25% gold and a 3 s combo window. Today's #1 picks tomorrow's twist. Mods are frozen per date, so client and server replay the same board.
- Rivals: share a Challenge link, and race a ghost pace bar against the challenger or today's #1. The daily post opens with a recap of yesterday's champion.
- Streak flair is opt-in. Posted comments end with `u/<you>`.
- v2.0.1: the server builds the posted comment card from your stored, replayed result. The client can't put its own text in it.

## What makes it fun, and fair

Everyone plays the same board, so "I got 2,340" actually means something. You can swap notes on a tricky layout and nobody got a luckier draw. A run lasts 45–60 seconds. Long chains of small numbers pay off far more than quick short ones, so each drag is a small gamble: reach for six tiles or bank a safe three.

There's no tutorial. A ghost finger shows one chain when the board loads, and again after a few idle seconds. Each tile you add plays a slightly higher synth tick (Web Audio, no sound files). After the run you see a miniature of your best chain, like `2★ 5 1 2 · +320`, plus a pace strip that matches the emoji card you can paste.

The server doesn't trust the client. It gets your move log, rebuilds the day's board from the date seed and replays every move to compute the score itself. See the anti-cheat section below for what gets rejected. The subreddit also shares one daily goal bar that fills as people clear tiles, and a rotating set of 7 rules keeps the board from going stale. A scheduled post goes up every 00:00 UTC.

### Spoiler-free share card

```
SumChain #12 ⭐ Gold Rush
🔥 2,340 pts · #4 · Top 3%
⛓️ Best chain 7 · ⚡ Combo 6 (×2.2)
🟨🟧🟥🟥🟧🟨
```
One emoji per 10 s window (⬛ 0 · 🟦 <250 · 🟩 <600 · 🟨 <1200 · 🟧 <2200 · 🟥 ≥2200). No board is revealed. `Top N%` appears only when you're ahead of someone (never for a lone #1 or last place). The combo stat is omitted when you never chained a combo (no "x0").

## Data we store

- **Per player:** Reddit username, Snoovatar URL, each run's score summary (score, best chain, combo, pace strip, start time), the move log of each accepted run, streak, flair opt-in, whether you posted a result comment, whether you tapped Join, and the twist you picked as #1.
- **Where:** this installation's Devvit Redis only, so each subreddit's data is separate. Move logs are replayed to check the score, then kept with the run so other players can watch it after they've played.
- **Never stored:** email, IP address, location, device data, messages, or anything about your other Reddit activity. Nothing is sent outside Reddit.

## For moderators

- **Install:** add the app to your subreddit from its page on developers.reddit.com. Installing creates today's post, and the scheduler posts a new one every 00:00 UTC.
- **Create today's post:** mod menu → **SumChain: create today's post**. If today's post exists it opens it. If it was deleted or removed, a fresh one is created.
- **Join button:** needs no mod setup. The app declares the `SUBSCRIBE_TO_SUBREDDIT` user permission in `devvit.json`.
- **Streak flair:** turn on Mod Tools → User flair → *Enable user flair in this community*. Players still opt in themselves (default off), and the game works without it.

## Architecture

```
 Reddit post (iframe)                          Devvit serverless (Node 22, Hono)
┌──────────────────────────┐   fetch /api/*   ┌──────────────────────────────────┐
│ splash.html  (inline)    │ ───────────────▶ │ GET  /api/init                   │
│ game.html    (expanded)  │                  │ POST /api/submit  ─┐ re-simulate │
│  React 19 + plain CSS    │ ◀─────────────── │ GET  /api/leaderboard│ with the  │
│  plays with shared engine│   JSON (types    │ POST /api/comment   │ shared     │
└────────────┬─────────────┘   in api.ts)     │                     ▼ engine     │
             │ imports                        │   Redis: sc:lb:{date} (ZSET),    │
             ▼                                │   per-user result/streak keys    │
      src/shared/engine.ts  ◀── same code ───▶│   Scheduler: 0 0 * * * UTC post  │
      src/shared/api.ts                       └──────────────────────────────────┘
```

* `src/shared` — pure, deterministic engine (board generation, rules, scoring, replay, share card) + the HTTP contract. Used by **both** client and server.
* `src/server` — Hono app (`createApp`) with an injectable store; Devvit wiring (Redis, menu item, scheduler, install trigger) lives in `index.ts`.
* `src/client` — React UI; splash is kept tiny, the game lives in the expanded entrypoint.

### Anti-cheat: the server replays your run

The client never sends a score. It sends the **move log** (`{ path, t }[]`). The server rebuilds the day's board from the date seed and **re-simulates every move** with the same engine, computing the score itself. Rejected if: a chain is invalid for the board, moves arrive faster than a human can drag them (gap < max(120 ms, 45 ms × chain length)), any move is later than duration + 1.5 s, there are > 400 moves, or (with a start record) the submit arrives later than the start deadline or sooner than the run could have been played. A bot that plays legal moves at human speed is not stopped.

Replays are gated. `GET /api/run?player=<name>` returns another player's moves only to a viewer who can no longer submit for that date (a stored result, or a forfeited start). A logged-out viewer, or one who still has the ranked run to play, gets the pace bar but no moves. That stops copying a top chain; an alt account can still play first and then fetch. Tile spawns come from a per-column hash stream (`tileAt(seed, col, k)`), so identical moves always produce identical boards. One ranked run per user per day (atomic first-write claim in Redis).

### Community goal & Reddit-native hooks

* **Community goal:** every accepted (server-replayed) ranked run adds its exact cleared-tile count to `sc:goal:{date}` with an atomic `incrBy`, once per player per day. Milestones run 200, 500, 1,500, 5,000, 15,000, 50,000, then every next 50k (`src/shared/community.ts`). The bar sits under Play on the splash and at the foot of the results leaderboard.
* **User flair (opt-in, default off):** once you turn on *Wear streak as flair*, each streak-eligible ranked run calls `reddit.setUserFlair` with e.g. `🔗 Linker · 3d`. It's best effort: a flair failure (flair disabled, permissions) never fails the submit.
* **Join r/sub:** the results screen has a **Join** button. Tapping it calls `reddit.subscribeToCurrentSubreddit` as the user (`SUBSCRIBE_TO_SUBREDDIT`). It never runs without a tap, and a Reddit failure shows a retry message.
* **Snoovatars:** fetched once per accepted run with `reddit.getSnoovatarUrl` and cached at `sc:avatar:{user}`, so reads never call Reddit. A deterministic colored initial is shown when there's no avatar or the image can't load.

### Board balance

Tile values never exceed `target − 1` (so Lucky Seven never spawns un-clearable 7–9s). Anti-clog is **proportional to the target**: when the remaining board's average exceeds `min(target × 0.55, 5.5)`, refills draw only `1 … max(3, ⌊target × 0.4⌋)` (Ten: above 5.5 draws 1–4. Seven: above 3.85 draws 1–3. Fifteen: above 5.5 draws 1–6). Both rules are deterministic functions of the board, so the server replay stays exact.

Greedy-bot simulation, average chain length over moves 40–60 (30 boards per rule): Classic 4.19 · Gold Rush 4.18 · Fifteen 4.70 · Straight Lines 4.05 · Blitz 4.20 · **Lucky Seven 3.52 (was 2.53)** · Small Fry 3.63. The 5.5 cap matters: tiles top out at 9, so an uncapped Fifteen threshold (8.25) never fires, and late chains drop to 3.60.

## Run locally (no Reddit account needed)

```bash
npm install
npm run dev:local        # standalone preview with an in-memory store
# http://localhost:5173/splash.html   http://localhost:5173/game.html
# ?user=alice  switches user, ?date=2026-11-25 loads a past puzzle, ranked on its own date
```

Quality gates:

```bash
npm run typecheck        # tsc --build
npm test                 # vitest: 119 tests across 10 files
npm run build            # vite build: dist/client + dist/server/index.cjs
npm run verify           # all three
node scripts/smoke.mjs   # boots the local preview and checks /splash.html, /game.html, /api/init
```

## Deploy to Reddit

```bash
npm run login            # devvit login (one-time)
npm run deploy           # typecheck + tests + devvit upload
npm run dev -- r/<your_test_subreddit>   # live playtest
```
Then, in your test subreddit, open the mod menu and pick **SumChain: create today's post**. (Don't run `devvit publish` during the hackathon. Judging uses a public test subreddit with fewer than 200 members. A private one needs the `dr-admin-approve` app.)

## Tests

| Suite | Covers |
|---|---|
| `src/shared/engine.test.ts` | dates, rule rotation, determinism, scoring, replay, share card, flair, v1.1: proportional anti-clog (every rule, per-move refill cap), combo label 0 vs >0, best-chain tracking + replay parity |
| `tests/engine.extra.test.ts` | no dead boards over 7 rules × 30 days, value ranges, no-diagonal rule, Blitz time limit, gold doubling, combo window/cap, 60-move replay parity |
| `src/server/app.test.ts` | concurrent double-submit / comment races, invalid calendar dates |
| `tests/api.test.ts` | init / submit / forged runs / double submit / streaks / leaderboard ordering / server-built comment card + rate limit |
| `tests/v20.test.ts` | archive ranking, midnight grace, start lock / forfeit, avatar cache, flair opt-in, comment attribution, frozen board mods + replay parity, champion's pick, rival, recap, share text |
| `tests/v203.test.ts` | deleted/removed daily post recovery + lock, parallel avatar/flair on submit, flair feedback messages |
| `tests/v21.test.ts` | par (deterministic, beatable, follows mods), yesterday's podium, crowd stat, `/api/run` replay gating, subscribe, payload sizes |
| `tests/pace.test.ts` | share-card strip and on-screen pace heatmap use the same v2.0 thresholds |

## Tech

React 19, plain CSS, Vite, Hono, Devvit Web 0.15, Redis and the Web Audio API. All sounds are synthesized: no external assets, no API keys.

License: BSD-3-Clause.
