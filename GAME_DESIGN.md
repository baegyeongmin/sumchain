# SUMCHAIN — Game Design (LOCKED v1.0, 2026-11-25)

> **One line:** *Drag a chain of tiles that adds up to today's number. 60 seconds. Same board for all of Reddit.*

## 1. Concept selection (3 candidates → 1)

| Candidate | Pitch | UX (5-sec rules) | Polish risk | Reddit-y | Fresh daily | Verdict |
|---|---|---|---|---|---|---|
| **A. SumChain** | 60s score attack: drag paths of number tiles that sum to the daily target; cleared tiles fall, combos chain | ★★★ "add up to 10" is instantly understood | Low (grid + DOM/CSS anims) | ★★★ wide score spread → meaningful leaderboard & percentile, brag-able share card | ★★★ daily seed + **daily rule modifier** (7 rotating rules) | **WINNER** |
| B. Word Ladder Daily | change one letter per step to reach the target word | ★★ | Medium (needs dictionary bundle) | ★★ binary solve/fail, weak leaderboard | ★★ | rejected: dictionary weight, little spread |
| C. Orbit Timing | tap to launch rings into gaps | ★★★ | High (physics feel, fairness across devices/frame rates) | ★★ | ★ seed matters little | rejected: frame-rate fairness, not a "puzzle of the day" |

Why A wins all 4 pillars:
- **Delightful UX** — no tutorial: a ghost finger draws a valid chain on load; the running sum bubble turns green exactly at the target. Every tile tick plays a rising synth note; clears burst into particles; combo meter flames.
- **Polish** — single fixed 6×6 grid scaled with CSS `min(vw, vh)`; zero scrolling; pointer events (mouse + touch) with `touch-action: none`.
- **Reddit-y** — one ranked run per day → daily ZSET leaderboard, `u/username`, rank + percentile, streak flair titles, spoiler-free emoji share card, one-tap "post result as comment".
- **Fresh** — UTC-date deterministic seed (puzzle #N), a rotating **Daily Rule**, auto-created daily post at 00:00 UTC via scheduler, unlimited unranked Practice.

## 2. Core rules (the whole game)
- Board: **6 columns × 6 rows** of tiles, each with a value **1–9** (some are ⭐ gold).
- Drag through **adjacent tiles** (8 directions unless the daily rule says otherwise). Can't reuse a tile in one chain; dragging back onto the previous tile un-selects the last tile (backtrack).
- Release when the chain sums **exactly to the target** (default 10) and has **≥ 2 tiles** → tiles clear, tiles above fall, new tiles drop in.
- Overshoot / wrong sum on release → soft shake, no penalty except lost time.
- **Timer: 60 s, starts on first touch** (not on load).
- If the board has no valid chain, it auto-refreshes (new tiles from the same deterministic streams).

### Scoring
```
points = round( 10 × len² × 2^(gold tiles in chain) × comboMult × rule.multiplier )
comboMult = 1 + 0.2 × combo        combo = consecutive clears each ≤ 2.5 s after the previous (cap 10 → ×3.0)
```
Long chains of small numbers are the skill expression (a 6-tile chain = 360 vs a 2-tile chain = 40).

### Fairness / determinism
- `dateKey = YYYY-MM-DD (UTC)`, `dayNumber = days since 2026-11-25 + 1` (Puzzle #1 = launch day).
- Tile stream per column: the k-th tile ever spawned in column c is `tileAt(seed, c, k)` (hash-based). Everyone gets the same board and the same refills for the same moves.
- Server **re-simulates** the submitted move log with the shared engine and computes the score itself (client score is never trusted). Move timestamps must be monotonic, ≥ 120 ms apart, within duration + 1.5 s grace; max 400 moves.

## 3. Daily Rules (cycle by dayNumber, fixed order → never the same two days in a row)
| id | Name | Effect |
|---|---|---|
| classic | 🔟 Classic Ten | target 10 |
| goldrush | ⭐ Gold Rush | target 10, gold tiles 3× as common |
| fifteen | 🎯 Fifteen | target 15 |
| nodiag | ➕ Straight Lines | target 10, no diagonal moves, points ×1.5 |
| blitz | ⚡ Blitz | target 10, 45 s, points ×1.5 |
| lucky7 | 🍀 Lucky Seven | target 7 |
| smallfry | 🐟 Small Fry | target 10, values 1–5 only |

## 4. Screens & flow
1. **Splash (inline post, light):** title, `Puzzle #N · <rule emoji+name>`, players today, your streak 🔥, big **Play** button → expanded mode. If already played: your score + rank + "See leaderboard".
2. **Game (expanded):** header (rule chip, timer ring, score with count-up), 6×6 board, running-sum bubble following the chain, combo meter. Ghost-finger hint on load and after 6 s idle.
3. **Results:** big score count-up, rank `#12 of 348 · Top 4%`, streak + flair title, best-chain mini tile pill (v1.1), combo (hidden at 0), **Copy result** & **Post as comment**, Top-10 leaderboard (you highlighted), **Practice** button, countdown to next puzzle.
4. **Practice:** random seed, today's rule by default plus a **7-rule picker** (before first touch; last choice remembered), never submitted, labelled "PRACTICE". *(v1.1)*

## 5. Community layer
- Leaderboard: Redis ZSET `sc:lb:{dateKey}` member=username score=points. One ranked run per user per day.
- Streak: consecutive UTC days played. Flair titles (v1.4, in-world, also set as **real subreddit user flair**): 1 ✨ Spark · 3 🔗 Linker · 7 ⚡ Weaver · 14 🔥 Chain Master · 30 👑 Grandmaster.
- **Subreddit Daily Community Goal (v1.4):** total tiles cleared by all ranked runs today; milestones 200/500/1.5k/5k/15k/50k, then +50k. Shown on splash and results.
- **Snoovatars (v1.4)** on the top 10 (cached at submit; colored-initial fallback).
- Share card (spoiler-free — no board, only performance shape; one emoji per 10 s window):
```
SumChain #12 ⭐ Gold Rush
🔥 2,340 pts · #4 · Top 3%
⛓️ Best chain 7 · ⚡ Combo 6 (×2.2)      ← combo part omitted when max combo is 0 (v1.1)
🟨🟧🟥🟥🟧🟨
```
  window emoji by points in that window (v2.0): ⬛ 0 · 🟦 <250 · 🟩 <600 · 🟨 <1200 · 🟧 <2200 · 🟥 ≥2200. `Top N%` is dropped for last place and for a lone #1 (shown only when `total > 1 && rank < total`).

### 5.1 v2.0 rules
- **Ranking per post date:** any post whose date ≤ today accepts one ranked run per user (`sc:result:{date}:{user}`, atomic NX) on its own leaderboard / goal / comment limit. Streak + flair: a run with a start record counts when it **started** inside its post date and was submitted within the start deadline; without a start record, only today's board or yesterday's within `durationMs + 5 s` past UTC midnight.
- **Start lock:** `sc:start:{date}:{user}` on first touch; start without result → forfeited (Practice only). A submit must land within duration + 1.5 s + 60 s of the start, and not sooner than the last move's `t` − 10 s (generous because /api/start is fire-and-forget).
- **Board mods:** `sc:mods:{date}` is frozen the first time the date is served as today: `bonus` from yesterday's goal (≥500 ✨ gold: gold tiles +15%; ≥5,000 🔥 super: +25% and 3.0 s combo window) and the champion's `twist` from `sc:twist:{date}` (✨ +15% gold or ⚡ 3.0 s combo). Archive dates without a snapshot play unmodded.
- **Champion's Pick:** today's #1 (on today's post) writes `sc:twist:{tomorrow}` and may change it while #1.
- **Rival:** `?challenger=` with a stored result, else the first top-10 entry that isn't the viewer; their 10 s windows drive the ghost pace bar.
- **Comment card (v2.0.1):** `POST /api/comment` ignores the body; the server builds the card with `shareTextFrom` from the stored result (404 if you haven't played that post's date), appends `— u/<user>`, once per post date.
- **Recap:** the scheduler's new post gets one app comment naming yesterday's #1 (`sc:recap:{today}` lock).

### 5.2 v2.1: par, replays, podium
- **Par:** `parFor(dateKey, mods)` in `src/shared/engine.ts` returns `{ score, windows }`. The bot (`parRun`) plays that date's board with that date's mods. Each clear it takes the longest chain `findChain` sees, and the clock advances by `PAR_PACE_MS` (2300) plus 100 ms per tile. Every 3rd clear it pauses at least a combo window plus 400 ms, which drops the combo. It stops when time runs out. `PAR_PACE_MS` is the one calibration constant: raise it for a weaker par, lower it for a stronger one. It is deterministic and cheap, so the server computes it once per date and serves it in `/api/init` (`par`). It's a beatable target, not a proven maximum, and it's the default ghost when there is no rival.
- **Crowd stat:** `chainBeatPct` on the stored result is the share of the *other* players whose best chain is strictly shorter. Ties don't count, and it's omitted when you're the only player or the result predates v2.1.
- **Replays:** each accepted run's move log is stored with its result. `GET /api/run?player=` serves the moves only to a viewer who can no longer submit for that date (stored result or forfeited start). Everyone else gets the rival's pace bar and a `hiddenReason`. The client rebuilds the run with `createDailyGame` and `applyMove`, so it matches the server's replay. This is an anti-copy rule: you can't read a winning chain before you've played the puzzle.
- **Podium:** `/api/init` includes the top 3 of the day before the post's date (`yesterday`), or null when nobody played.
- **Join:** results show a **Join r/sub** button that calls `POST /api/subscribe` only on a tap.

## 6. Feel spec (juice)
- Tile select: scale 1.08 + glow, synth tick whose pitch rises with running sum.
- Exact sum: bubble turns green + soft "ding" preview. Overshoot: bubble red.
- Clear: tiles pop (scale→0) with particle burst, floating `+points`, chord arpeggio (longer chain = more notes), haptic `vibrate(15)`.
- Fall: tiles animate down with slight bounce (CSS transform transition keyed by stable tile id).
- Combo ≥ 3: meter flames, screen-edge glow. Last 10 s: timer turns red, tick each second.
- End: fanfare, confetti if personal best / top 10%.
- Respect `prefers-reduced-motion` (no shake/confetti) and a mute toggle (persisted in localStorage).

## 7. Visual identity
Dark UI (#0b1416 Reddit-dark-ish bg), Orangered accent `#ff4500`, tiles as rounded squares colored by value (cool→warm gradient), gold tiles with ⭐ shimmer. Font: system UI stack, heavy numerals. No Reddit trademarks/Snoo art — original "chain-link" logo in CSS/SVG.
