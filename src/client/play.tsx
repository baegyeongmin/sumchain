import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import type { BoardMods, Rival } from '../shared/api';
import { bonusInfo } from '../shared/community';
import {
  COLS,
  MAX_MOVES,
  RULES,
  minMoveGap,
  ROWS,
  applyMove,
  cloneGame,
  findChain,
  isPathShapeValid,
  pathSum,
  previewPoints,
  type GameState,
  type RuleId,
} from '../shared/engine';
import { BonusIcon, ModBadges, TWISTS } from './goal';
import { fmt, reducedMotion, useCountUp } from './hooks';
import { ChainIcon, FlameIcon, GhostIcon, SoundOffIcon, SoundOnIcon } from './icons';
import { rivalAt } from './pace';
import { showToast } from './platform';
import * as sfx from './sfx';

type Phase = 'ready' | 'running' | 'over';

type Fx =
  | { id: number; kind: 'pop'; cell: number; v: number; gold: boolean }
  | { id: number; kind: 'pts'; x: number; y: number; text: string; sub: string };

type Props = {
  initial: GameState;
  tag: string;
  offline: boolean;
  onEnd: (final: GameState) => void;
  onPickRule: ((id: RuleId) => void) | null; // practice only: restart under another rule
  ranked: boolean; // ranked daily run: idle hint stops after the first clear
  rival: Rival | null; // ghost pace bar
  mods: BoardMods | null; // daily board modifiers (badges)
  notice: string | null; // shown over the board until the first touch
  onStart: (() => void) | null; // first touch (ranked start lock)
  onAbandon: ((partial: GameState) => void) | null; // page hidden mid-run with ≥1 move
};

const HIT_RADIUS = 0.36; // × tile size: forgiving, but fast diagonals no longer graze corner neighbours
const IDLE_HINT_MS = 6000;
const SHORT: Record<RuleId, string> = {
  classic: 'Ten',
  goldrush: 'Gold',
  fifteen: '15',
  nodiag: 'Lines',
  blitz: 'Blitz',
  lucky7: 'Seven',
  smallfry: 'Small',
};

const rowOf = (i: number) => Math.floor(i / COLS);
const colOf = (i: number) => i % COLS;
const hue = (v: number) => 195 - (v - 1) * 24; // 1 = cool blue … 9 = hot red
const pct = (n: number, of: number) => `${(n / of) * 100}%`;
// React's CSSProperties has no custom-property keys; spreading avoids a cast.
const vars = (o: Record<`--${string}`, string | number>, base: CSSProperties = {}): CSSProperties => ({ ...base, ...o });

let fxSeq = 0;

export const Play = ({ initial, tag, offline, onEnd, onPickRule, ranked, rival, mods, notice, onStart, onAbandon }: Props) => {
  const [game, setGame] = useState(initial);
  const [phase, setPhase] = useState<Phase>('ready');
  const [t0, setT0] = useState<number | null>(null);
  const [path, setPath] = useState<number[]>([]);
  const [preview, setPreview] = useState(0);
  const [fx, setFx] = useState<Fx[]>([]);
  const [drops, setDrops] = useState<Record<string, [rows: number, delayMs: number]>>(() =>
    Object.fromEntries(initial.cells.map((t, i) => [t.id, [ROWS, colOf(i) * 45 + (ROWS - rowOf(i)) * 25]])),
  );
  const [idle, setIdle] = useState(false);
  const [activity, setActivity] = useState(0);
  const [muted, setMutedState] = useState(sfx.isMuted());

  const gameRef = useRef(game);
  const phaseRef = useRef<Phase>('ready');
  const t0Ref = useRef<number | null>(null);
  const pathRef = useRef<number[]>([]);
  const boardRef = useRef<HTMLDivElement>(null);
  const rectRef = useRef<DOMRect | null>(null);
  const lastPt = useRef<{ x: number; y: number } | null>(null);
  const pointerId = useRef<number | null>(null);
  const fanfareRef = useRef<number | null>(null); // pending onEnd timer during the "Time!" fanfare
  const cbs = useRef({ onStart, onAbandon });
  useEffect(() => {
    cbs.current = { onStart, onAbandon };
  });

  // Honest backgrounding: leaving mid-run (or during the "Time!" fanfare) ends it and hands the
  // run to the server via the keepalive path, exactly once.
  useEffect(() => {
    if (phase === 'ready') return;
    const bail = (e: Event) => {
      if (e.type !== 'pagehide' && document.visibilityState !== 'hidden') return;
      const abandon = cbs.current.onAbandon;
      if (!abandon) return;
      if (fanfareRef.current !== null) {
        // Finished run, onEnd not fired yet: cancel it and submit the full run now.
        clearTimeout(fanfareRef.current);
        fanfareRef.current = null;
        abandon(gameRef.current);
        return;
      }
      if (phaseRef.current !== 'running' || gameRef.current.moves.length === 0) return;
      phaseRef.current = 'over';
      setPhase('over');
      abandon(gameRef.current);
    };
    document.addEventListener('visibilitychange', bail);
    window.addEventListener('pagehide', bail);
    return () => {
      document.removeEventListener('visibilitychange', bail);
      window.removeEventListener('pagehide', bail);
    };
  }, [phase]);

  const rule = game.rule;
  const target = rule.target;
  const score = useCountUp(game.score, 450);
  const hint = useMemo(() => findChain(game), [game]);

  // Re-hint after a few idle seconds.
  useEffect(() => {
    if (phase !== 'running') return;
    const id = setTimeout(() => setIdle(true), IDLE_HINT_MS);
    return () => clearTimeout(id);
  }, [activity, phase]);

  const poke = () => {
    setIdle(false);
    setActivity((a) => a + 1);
  };

  const setP = (p: number[]) => {
    pathRef.current = p;
    setPath(p);
    const start = t0Ref.current;
    setPreview(start === null || p.length < 2 ? 0 : previewPoints(gameRef.current, p, performance.now() - start));
  };

  const visit = (cell: number) => {
    const p = pathRef.current;
    const g = gameRef.current;
    if (cell === p[p.length - 1]) return;
    if (p.length >= 2 && cell === p[p.length - 2]) {
      const np = p.slice(0, -1);
      setP(np);
      sfx.tick(pathSum(g, np), target);
      return;
    }
    // Overshoot guard: once over the target, only backtracking (handled above) is allowed.
    if (pathSum(g, p) > target) return;
    const np = [...p, cell];
    if (!isPathShapeValid(g, np)) return;
    setP(np);
    const sum = pathSum(g, np);
    sfx.tick(sum, target);
    if (sum === target && np.length >= 2) {
      sfx.ding();
      sfx.haptic(8);
    }
  };

  const hit = (x: number, y: number, cs: number): number | null => {
    const c = Math.floor(x / cs);
    const r = Math.floor(y / cs);
    if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return null;
    return Math.hypot(x - (c + 0.5) * cs, y - (r + 0.5) * cs) <= HIT_RADIUS * cs ? r * COLS + c : null;
  };

  // Sample the segment since the last event so fast swipes don't skip tiles.
  const track = (e: PointerEvent) => {
    const rect = rectRef.current;
    if (!rect) return;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const prev = lastPt.current ?? { x, y };
    const cs = rect.width / COLS;
    const steps = Math.max(1, Math.ceil(Math.hypot(x - prev.x, y - prev.y) / (cs * 0.2)));
    for (let s = 1; s <= steps; s++) {
      const cell = hit(prev.x + ((x - prev.x) * s) / steps, prev.y + ((y - prev.y) * s) / steps, cs);
      if (cell !== null) visit(cell);
    }
    lastPt.current = { x, y };
  };

  const shake = () => {
    if (!reducedMotion())
      boardRef.current?.animate(
        [{ translate: '0' }, { translate: '-7px' }, { translate: '6px' }, { translate: '-4px' }, { translate: '0' }],
        { duration: 320, easing: 'ease-out' },
      );
  };

  const release = () => {
    const p = pathRef.current;
    lastPt.current = null;
    setP([]);
    const start = t0Ref.current;
    const g = gameRef.current;
    if (phaseRef.current !== 'running' || start === null || p.length < 2 || g.moves.length >= MAX_MOVES) return;
    const lastT = g.moves[g.moves.length - 1]?.t ?? -Infinity;
    // Server rejects moves closer than minMoveGap(len); nudge rather than lose the run.
    const t = Math.max(Math.round(performance.now() - start), lastT + minMoveGap(p.length));
    const next = cloneGame(g);
    const ev = applyMove(next, p, t);
    if (!ev) {
      sfx.buzz();
      sfx.haptic([20, 40, 20]);
      shake();
      return;
    }
    gameRef.current = next;
    setGame(next);
    poke();

    // New tiles fall in from above by as many rows as were spawned in their column.
    const prevIds = new Set(g.cells.map((t) => t.id));
    const spawned = new Array<number>(COLS).fill(0);
    next.cells.forEach((t, i) => {
      if (!prevIds.has(t.id)) spawned[colOf(i)] = (spawned[colOf(i)] ?? 0) + 1;
    });
    const d: Record<string, [number, number]> = {};
    next.cells.forEach((t, i) => {
      if (!prevIds.has(t.id)) d[t.id] = [spawned[colOf(i)] ?? 1, 0];
    });
    setDrops(d);
    if (next.refreshes > g.refreshes) showToast('No chains left: fresh board');

    const cx = p.reduce((a, i) => a + colOf(i) + 0.5, 0) / p.length;
    const cy = p.reduce((a, i) => a + rowOf(i) + 0.5, 0) / p.length;
    const born: Fx[] = p.map((cell) => ({ id: ++fxSeq, kind: 'pop', cell, v: g.cells[cell]?.v ?? 0, gold: !!g.cells[cell]?.gold }));
    const sub = [ev.golds ? `⭐×${2 ** ev.golds}` : '', ev.combo ? `combo ×${(1 + 0.2 * ev.combo).toFixed(1)}` : '']
      .filter(Boolean)
      .join(' ');
    born.push({ id: ++fxSeq, kind: 'pts', x: cx, y: cy, text: `+${fmt(ev.points)}`, sub });
    setFx((f) => [...f, ...born]);
    const ids = new Set(born.map((b) => b.id));
    setTimeout(() => setFx((f) => f.filter((x) => !ids.has(x.id))), 950);

    sfx.clear(ev.len);
    if (ev.combo >= 1) sfx.riser(ev.combo);
    sfx.haptic(15);
  };

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (phaseRef.current === 'over' || pointerId.current !== null) return;
    sfx.unlockAudio();
    e.currentTarget.setPointerCapture(e.pointerId);
    pointerId.current = e.pointerId;
    rectRef.current = e.currentTarget.getBoundingClientRect();
    lastPt.current = null;
    if (phaseRef.current === 'ready') {
      const now = performance.now();
      t0Ref.current = now;
      setT0(now);
      phaseRef.current = 'running';
      setPhase('running');
      cbs.current.onStart?.();
    }
    poke();
    track(e);
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerId === pointerId.current) track(e);
  };
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== pointerId.current) return;
    pointerId.current = null;
    release();
  };
  // The OS took the gesture (scroll, swipe-back, call): drop the path, never commit it.
  const onCancel = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== pointerId.current) return;
    pointerId.current = null;
    lastPt.current = null;
    setP([]);
  };

  const finish = () => {
    if (phaseRef.current !== 'running') return;
    phaseRef.current = 'over';
    setPhase('over');
    // Discard any in-progress drag.
    const pid = pointerId.current;
    if (pid !== null && boardRef.current?.hasPointerCapture(pid)) boardRef.current.releasePointerCapture(pid);
    pointerId.current = null;
    setP([]);
    sfx.fanfare();
    sfx.haptic([30, 60, 30]);
    fanfareRef.current = window.setTimeout(() => {
      fanfareRef.current = null;
      onEnd(gameRef.current);
    }, 1500);
  };

  const last = game.clears[game.clears.length - 1];
  const sum = pathSum(game, path);
  const bubbleState = sum === target ? (path.length >= 2 ? 'ok' : '') : sum > target ? 'over' : '';
  const tail = path[path.length - 1];
  // Ranked fairness: after the first clear the idle hint is practice-only.
  const showHint =
    hint !== null && path.length === 0 && (phase === 'ready' || (phase === 'running' && idle && !(ranked && game.clears.length > 0)));
  const win = rule.comboWindowMs;
  const hintSet = new Set(showHint ? hint : []);
  const pathSet = new Set(path);
  const hot = last !== undefined && last.combo >= 3;
  const points = (cells: readonly number[]) =>
    cells.map((i) => `${colOf(i) + 0.5},${rowOf(i) + 0.5}`).join(' ');

  return (
    <div className={`screen play ${phase}`}>
      {hot && <div key={game.clears.length} className="edge-glow" style={{ animationDuration: `${win}ms` }} />}
      <header className="hud">
        <div className="hud-left">
          <div className="rule-chip" title={rule.description}>
            <span aria-hidden="true">{rule.emoji}</span> {rule.name}
          </div>
          <div className="tag">
            {tag}
            {offline && <span className="chip-offline">offline</span>}
            {mods && <ModIcons mods={mods} />}
          </div>
        </div>
        <Timer t0={t0} durationMs={rule.durationMs} onEnd={finish} />
        <div className="hud-right">
          <div className="score">
            <b>{fmt(score)}</b>
            <span>score</span>
          </div>
          <button
            className="icon-btn"
            aria-label={muted ? 'Unmute' : 'Mute'}
            onClick={() => {
              sfx.setMuted(!muted);
              setMutedState(!muted);
            }}
          >
            {muted ? <SoundOffIcon /> : <SoundOnIcon />}
          </button>
        </div>
      </header>

      <div className="meter-row">
        {phase === 'ready' && onPickRule ? (
          <div className="rule-picker" role="radiogroup" aria-label="Practice rule">
            {RULES.map((r) => (
              <button
                key={r.id}
                role="radio"
                aria-checked={r.id === rule.id}
                aria-label={r.name}
                className={r.id === rule.id ? 'on' : ''}
                title={`${r.name}: ${r.description}`}
                onClick={() => r.id !== rule.id && onPickRule(r.id)}
              >
                <span aria-hidden="true">{r.emoji}</span>
                {r.id === rule.id && <span className="rp-name">{SHORT[r.id]}</span>}
              </button>
            ))}
          </div>
        ) : last ? (
          <div key={game.clears.length} className={`combo ${hot ? 'hot' : ''}`} style={{ animationDuration: `${win}ms` }}>
            <span className="combo-label">
              {hot && (
                <span className="flames">
                  <FlameIcon />
                </span>
              )}
              {last.combo ? `COMBO ${last.combo}` : 'NICE!'} <em>next ×{(1 + 0.2 * Math.min(last.combo + 1, 10)).toFixed(1)}</em>
            </span>
            <span className="combo-bar">
              <i style={{ animationDuration: `${win}ms` }} />
            </span>
          </div>
        ) : phase === 'ready' && mods && (mods.bonus !== 'none' || mods.twist) ? (
          <ModBadges mods={mods} compact />
        ) : (
          <div className="goal">
            Target <b>{target}</b> with 2+ tiles
          </div>
        )}
      </div>

      <div className="board-wrap">
        <p id="board-help" className="sr-only">
          Drag across touching tiles whose numbers add up to {target}.
        </p>
        <div
          ref={boardRef}
          className="board"
          role="group"
          aria-label="Game board"
          aria-describedby="board-help"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onCancel}
          onContextMenu={(e) => e.preventDefault()}
        >
          <div className="tiles">
            {game.cells
              .map((tile, i) => ({ tile, i }))
              .sort((a, b) => tileOrder(a.tile.id) - tileOrder(b.tile.id))
              .map(({ tile, i }) => {
                const drop = drops[tile.id];
                return (
                  <div
                    key={tile.id}
                    className="tile"
                    style={{ transform: `translate(${colOf(i) * 100}%, ${rowOf(i) * 100}%)` }}
                  >
                    <div
                      className={`face${tile.gold ? ' gold' : ''}${pathSet.has(i) ? ' sel' : ''}${hintSet.has(i) ? ' hint' : ''}${drop ? ' fall' : ''}`}
                      style={vars({ '--h': hue(tile.v), '--drop': drop?.[0] ?? 0, '--delay': `${drop?.[1] ?? 0}ms` })}
                    >
                      {tile.v}
                      {tile.gold && <span className="star">★</span>}
                    </div>
                  </div>
                );
              })}
          </div>

          <svg className="trail" viewBox={`0 0 ${COLS} ${ROWS}`} aria-hidden="true">
            {showHint && <polyline className="hint-line" points={points(hint)} />}
            {path.length > 1 && <polyline className={`path ${bubbleState}`} points={points(path)} />}
          </svg>

          {showHint && <Ghost chain={hint} />}

          <div className="fx" aria-hidden="true">
            {fx.map((f) =>
              f.kind === 'pop' ? (
                <div
                  key={f.id}
                  className={`pop${f.gold ? ' gold' : ''}`}
                  style={vars({ '--h': hue(f.v) }, { left: pct(colOf(f.cell), COLS), top: pct(rowOf(f.cell), ROWS) })}
                >
                  <span>{f.v}</span>
                  {!reducedMotion() &&
                    [0, 1, 2, 3, 4, 5, 6].map((k) => <i key={k} style={vars({ '--a': `${k * 51 + (f.cell % 7) * 9}deg` })} />)}
                </div>
              ) : (
                <div key={f.id} className="pts" style={{ left: pct(f.x, COLS), top: pct(f.y, ROWS) }}>
                  {f.text}
                  {f.sub && <small>{f.sub}</small>}
                </div>
              ),
            )}
          </div>

          {tail !== undefined && (
            <div
              className={`bubble ${bubbleState}${rowOf(tail) === 0 ? ' below' : ''}`}
              style={{
                left: pct(colOf(tail) + 0.5, COLS),
                top: pct(rowOf(tail) + (rowOf(tail) === 0 ? 1 : 0), ROWS),
              }}
            >
              {sum}
              <span>/{target}</span>
              {bubbleState === 'ok' && preview > 0 && <em>+{fmt(preview)}</em>}
            </div>
          )}

          {phase === 'ready' && notice && <div className="notice">{notice}</div>}

          {phase === 'over' && (
            <div className="times-up" role="status">
              <b>Time!</b>
              <span>{fmt(game.score)} pts</span>
            </div>
          )}
        </div>
      </div>

      <div className="caption">
        {rival && t0 !== null ? (
          <GhostBar rival={rival} t0={t0} score={game.score} />
        ) : showHint ? (
          <>
            Drag tiles that add up to <b>{target}</b>
          </>
        ) : phase === 'ready' ? (
          'Touch the board to start'
        ) : (
          <>
            Longer chains score way more <ChainIcon />
          </>
        )}
      </div>
    </div>
  );
};

// Tile ids are `${col}:${k}`; rendering in a stable order keeps React from moving
// DOM nodes (which would cancel their fall transitions).
const tileOrder = (id: string): number => {
  const [c, k] = id.split(':');
  return Number(c) * 100_000 + Number(k);
};

const Timer = ({ t0, durationMs, onEnd }: { t0: number | null; durationMs: number; onEnd: () => void }) => {
  const [left, setLeft] = useState(durationMs);
  const endRef = useRef(onEnd);
  useEffect(() => {
    endRef.current = onEnd;
  });
  useEffect(() => {
    if (t0 === null) return;
    let raf = 0;
    let lastSec = Math.ceil(durationMs / 1000);
    const loop = () => {
      const rem = Math.max(0, durationMs - (performance.now() - t0));
      setLeft(Math.ceil(rem / 100) * 100);
      const sec = Math.ceil(rem / 1000);
      if (sec !== lastSec) {
        lastSec = sec;
        if (sec <= 10 && sec > 0) sfx.countdown(sec);
      }
      if (rem <= 0) {
        endRef.current();
        return;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [t0, durationMs]);

  const secs = Math.ceil(left / 1000);
  const C = 2 * Math.PI * 21;
  return (
    <div className={`timer${secs <= 10 && t0 !== null ? ' urgent' : ''}`} role="timer" aria-label={`${secs} seconds left`}>
      <svg viewBox="0 0 50 50">
        <circle className="timer-bg" cx="25" cy="25" r="21" />
        <circle
          className="timer-fg"
          cx="25"
          cy="25"
          r="21"
          strokeDasharray={C}
          strokeDashoffset={C * (1 - left / durationMs)}
        />
      </svg>
      <b key={secs <= 10 ? secs : 0}>{secs}</b>
    </div>
  );
};

// Ghost: live race against the rival's interpolated score at the same elapsed time.
const GhostBar = ({ rival, t0, score }: { rival: Rival; t0: number; score: number }) => {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const tickId = setInterval(() => setElapsed(performance.now() - t0), 250);
    return () => clearInterval(tickId);
  }, [t0]);
  const diff = score - rivalAt(rival.windows, elapsed);
  return (
    <span className={`ghost-bar ${diff >= 0 ? 'ahead' : 'behind'}`}>
      <GhostIcon /> vs u/{rival.username} <b className="sp">{diff >= 0 ? `+${fmt(diff)} ahead` : `−${fmt(-diff)} behind`}</b>
    </span>
  );
};

const ModIcons = ({ mods }: { mods: BoardMods }) => {
  const bonus = bonusInfo(mods.bonus);
  const title = [bonus?.name, mods.twist && `Twist: ${TWISTS[mods.twist].label}`].filter(Boolean).join(' · ');
  if (!title) return null;
  return (
    <span className="mod-icons" title={title}>
      {bonus && <BonusIcon id={bonus.id} />}
      {mods.twist && '👑'}
    </span>
  );
};

const pos = (i: number) => `translate(${colOf(i) * 100}%, ${rowOf(i) * 100}%)`;

const Ghost = ({ chain }: { chain: number[] }) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    const first = chain[0];
    const lastCell = chain[chain.length - 1];
    if (!el || first === undefined || lastCell === undefined || reducedMotion()) return;
    const step = 420;
    const dur = 700 + step * (chain.length - 1) + 900;
    const frames: Keyframe[] = [
      { transform: pos(first), opacity: 0, offset: 0 },
      { transform: pos(first), opacity: 1, offset: 350 / dur },
      ...chain.map((c, k) => ({ transform: pos(c), opacity: 1, offset: (700 + step * k) / dur })),
      { transform: pos(lastCell), opacity: 0, offset: 1 },
    ];
    const a = el.animate(frames, { duration: dur, iterations: Infinity, easing: 'ease-in-out' });
    return () => a.cancel();
  }, [chain]);
  return (
    <div ref={ref} className="ghost" style={{ transform: pos(chain[0] ?? 0) }} aria-hidden="true">
      <span />
    </div>
  );
};
