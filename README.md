# ⛓️ SumChain

> **Drag a chain of tiles that adds up to today's number. 60 seconds. Same board for all of Reddit.**

SumChain is a daily puzzle-score-attack built on **Reddit Developer Platform (Devvit Web)** as an Interactive Post for *Reddit's Game of the Day Hackathon 2026*.
Everyone gets the **same deterministic board** every UTC day, plays **one ranked 60-second run**, and competes on a **community leaderboard** — then brags with a **spoiler-free emoji card**.

## How to play (5-second rules)

1. Press **Play**. The timer (60 s) starts on your **first touch**, not on load.
2. **Drag through adjacent tiles** (diagonals allowed unless the daily rule says otherwise). The sum bubble turns **green** when you hit today's target (usually 10).
3. **Release** on the target sum with ≥ 2 tiles → tiles clear, new ones fall in. Wrong sum → soft shake, no penalty besides lost time.
4. Drag back onto the previous tile to un-select it. No tile is used twice in one chain. Once the sum overshoots the target, the chain won't grow any further; just slide back one tile.
5. Long chains of small numbers win: `points = 10 × len² × 2^(⭐ in chain) × (1 + 0.2 × combo) × rule multiplier`. Clear again within 2.5 s to build a combo (cap ×10 → ×3.0).

### Daily Rules (rotating, never the same two days in a row)

> 🧑‍⚖️ **Judges: try all 7 rules right now.** Finish (or open) today's run → **🎯 Practice · all 7 rules** → tap any rule emoji in the picker above the board before your first touch. Practice is never ranked; the daily run stays locked to today's UTC rule.

| Rule | Effect |
|---|---|
| 🔟 Classic Ten | target 10 |
| ⭐ Gold Rush | gold tiles 3× as common (each ⭐ doubles the chain) |
| 🎯 Fifteen | target 15 |
| ➕ Straight Lines | no diagonals, points ×1.5 |
| ⚡ Blitz | 45 s, points ×1.5 |
| 🍀 Lucky Seven | target 7 |
| 🐟 Small Fry | tiles 1–5 only |

## What's new in v2.0

- **Every post stays alive:** archive posts rank on their own date (leaderboard, goal, comment); a `🔥 Today's #M is live → Play` bridge jumps to today's post. Streak and flair only count a run that started on its post's own date (a run started at 23:59 still counts when it lands after midnight).
- **No free mulligans:** the first touch claims `POST /api/start`; a reload without submitting forfeits the ranked run. Backgrounded runs submit honestly with `keepalive`.
- **Real stakes:** 500+ community tiles today → tomorrow's board gets ✨ +15% gold; 5,000+ → 🔥 +25% gold and a 3.0 s combo window. Today's #1 picks tomorrow's 👑 twist. Mods are frozen per date so client and server replay identically.
- **Rivals:** ⚔️ Challenge links (`showShareSheet`) and a live 👻 ghost pace bar vs the challenger or today's #1; the daily post opens with a 🏆 recap of yesterday's champion.
- **Consent first:** streak flair is opt-in; posted comments end with `— u/<you>`.
- **Honest comment cards (v2.0.1):** the server builds the posted card from your stored, replayed result. The client can't put its own text in it.

## Why it fits the judging criteria

| Pillar | What SumChain does |
|---|---|
| **Delightful UX** | No tutorial: a ghost finger demonstrates a chain on load and after 6 s idle. Rising synth tick per tile (Web Audio, no assets), particle bursts, chord arpeggios, combo flames, haptics, confetti on a personal best. Results show a **miniature of your best chain** (e.g. `2★ 5 1 2 · +320`). Tight 0.36-tile hit radius + overshoot guard so fast diagonal swipes never grab the wrong tile. Mute toggle; honours `prefers-reduced-motion`. |
| **Polish** | One fixed 6×6 grid scaled with CSS `min(vw, vh)`; no scrolling; pointer events (mouse + touch, `touch-action: none`); lightweight inline splash, heavy game code only in the expanded view. Original chain-link logo, no Reddit trademarks. |
| **Reddit-y** | Its own identity (an original number-chain game, not a game *about* Reddit). Plays as a community: the **Subreddit Daily Community Goal** pools every ranked run's cleared tiles into one shared bar (`r/sub · 927 / 1,500 tiles`), with auto-scaling milestones so a 20-member test sub and a 2M-member sub both feel close to the next goal. Opt-in **real subreddit user flair** for your streak (✨ Spark · 🔗 Linker · ⚡ Weaver · 🔥 Chain Master · 👑 Grandmaster), **Snoovatars** on the top 10, `u/username` daily leaderboard with rank + "Top N%", one-tap **Copy result** and **Post as comment** share card. |
| **Fresh recurring content** | UTC-date deterministic seed (Puzzle #N), 7 rotating Daily Rules, a post auto-created every 00:00 UTC by the Devvit scheduler, plus unlimited unranked Practice with a **7-rule picker** (every rule playable today). |

### Spoiler-free share card

```
SumChain #12 ⭐ Gold Rush
🔥 2,340 pts · #4 · Top 3%
⛓️ Best chain 7 · ⚡ Combo 6 (×2.2)
🟨🟧🟥🟥🟧🟨
```
One emoji per 10 s window (⬛ 0 · 🟦 <250 · 🟩 <600 · 🟨 <1200 · 🟧 <2200 · 🟥 ≥2200). No board is revealed. `Top N%` appears only when you're ahead of someone (never for a lone #1 or last place). The combo stat is omitted when you never chained a combo (no "x0").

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

The client never sends a score. It sends the **move log** (`{ path, t }[]`). The server rebuilds the day's board from the date seed and **re-simulates every move** with the same engine, computing the score itself. Rejected if: a chain is invalid for the board, moves arrive faster than a human can drag them (gap < max(120 ms, 45 ms × chain length)), any move is later than duration + 1.5 s, there are > 400 moves, or (with a start record) the submit arrives later than the start deadline or sooner than the run could have been played. Every score is re-simulated on the server from the move log, and impossible runs are rejected. A bot that plays legal moves at human speed is not stopped. Tile spawns come from a per-column hash stream (`tileAt(seed, col, k)`), so identical moves always produce identical boards. One ranked run per user per day (atomic first-write claim in Redis).

### Community goal & Reddit-native hooks

* **Community goal:** every accepted (server-replayed) ranked run adds its exact cleared-tile count to `sc:goal:{date}` with an atomic `incrBy`, once per player per day. Milestones run 200 → 500 → 1,500 → 5,000 → 15,000 → 50,000, then every next 50k (`src/shared/community.ts`). The bar sits under Play on the splash and at the foot of the results leaderboard.
* **User flair (opt-in, default off):** once you turn on *Wear streak as flair*, each streak-eligible ranked run calls `reddit.setUserFlair` with e.g. `🔗 Linker · 3d`. It's best effort: a flair failure (flair disabled, permissions) never fails the submit.
* **Snoovatars:** fetched once per accepted run with `reddit.getSnoovatarUrl` and cached at `sc:avatar:{user}`, so reads never call Reddit. A deterministic colored initial is shown when there's no avatar or the image can't load.

### Board balance

Tile values never exceed `target − 1` (so Lucky Seven never spawns un-clearable 7–9s). Anti-clog is **proportional to the target**: when the remaining board's average exceeds `min(target × 0.55, 5.5)`, refills draw only `1 … max(3, ⌊target × 0.4⌋)` (Ten: >5.5 → 1–4 · Seven: >3.85 → 1–3 · Fifteen: >5.5 → 1–6). Both rules are deterministic functions of the board, so the server replay stays exact.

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
npm test                 # vitest: engine, extra engine properties, API
npm run build            # vite → dist/client + dist/server/index.cjs
npm run verify           # all three
node scripts/smoke.mjs   # boots the local preview and checks /splash.html, /game.html, /api/init
```

## Deploy to Reddit

```bash
npm run login            # devvit login (one-time)
npm run deploy           # typecheck + tests + devvit upload
npm run dev -- r/<your_test_subreddit>   # live playtest
```
Then, in your test subreddit, open the mod menu → **SumChain: create today's post**. (Do not run `devvit publish` during the hackathon — judging uses the private test subreddit.)

## Tests

| Suite | Covers |
|---|---|
| `src/shared/engine.test.ts` | dates, rule rotation, determinism, scoring, replay, share card, flair, v1.1: proportional anti-clog (every rule, per-move refill cap), combo label 0 vs >0, best-chain tracking + replay parity |
| `tests/engine.extra.test.ts` | no dead boards over 7 rules × 30 days, value ranges, no-diagonal rule, Blitz time limit, gold doubling, combo window/cap, 60-move replay parity |
| `src/server/app.test.ts` | concurrent double-submit / comment races, invalid calendar dates |
| `tests/api.test.ts` | init / submit / forged runs / double submit / streaks / leaderboard ordering / server-built comment card + rate limit |
| `tests/v20.test.ts` | archive ranking, midnight grace, start lock / forfeit, avatar cache, flair opt-in, comment attribution, frozen board mods + replay parity, champion's pick, rival, recap, share text |
| `tests/pace.test.ts` | share-card strip and on-screen pace heatmap use the same v2.0 thresholds |

## Tech

React 19 · plain CSS · Vite · Hono · Devvit Web 0.15 · Redis · Web Audio API (all sounds synthesized, zero external assets, zero API keys).

License: BSD-3-Clause.
