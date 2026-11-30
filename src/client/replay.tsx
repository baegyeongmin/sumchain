import { useEffect, useMemo, useRef, useState } from 'react';
import type { RunResponse } from '../shared/api';
import { COLS, ROWS, applyMove, cloneGame, createDailyGame, type Move } from '../shared/engine';
import { fmt } from './hooks';
import { CloseIcon, PauseIcon, PlayIcon } from './icons';
import { dropsAfter, initialDrops, linePoints, replayCursor, replayFrames } from './logic';
import { Tiles, TimerRing } from './play';

const SPEED = 2;
const NONE: Move[] = [];
const EMPTY = new Set<number>();

/** Deterministic 2× replay of a stored run on the real board: createDailyGame + applyMove at each t. */
export const Replay = ({ run, onClose }: { run: RunResponse; onClose: () => void }) => {
  const [initial] = useState(() => createDailyGame(run.dateKey, run.mods));
  const [game, setGame] = useState(initial);
  const [drops, setDrops] = useState(() => initialDrops(initial.cells));
  const [clock, setClock] = useState(0); // replay wall ms
  const [paused, setPaused] = useState(false);
  const moves = run.moves ?? NONE;
  const frames = useMemo(() => replayFrames(moves, SPEED), [moves]);
  const endAt = initial.rule.durationMs / SPEED;
  const done = clock >= endAt;
  const st = useRef({ game: initial, applied: 0, clock: 0 });

  useEffect(() => {
    if (paused || done) return;
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const s = st.current;
      s.clock = Math.min(endAt, s.clock + Math.max(0, now - last));
      last = now;
      const { applied } = replayCursor(frames, s.clock);
      if (applied > s.applied) {
        const next = cloneGame(s.game);
        for (let i = s.applied; i < applied; i++) {
          const m = moves[i];
          if (m) applyMove(next, m.path, m.t);
        }
        setDrops(dropsAfter(s.game, next));
        s.game = next;
        s.applied = applied;
        setGame(next);
      }
      setClock(s.clock);
      if (s.clock < endAt) raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [paused, done, frames, moves, endAt]);

  const { tracing } = replayCursor(frames, clock);
  const path = (tracing === null ? undefined : moves[tracing]?.path) ?? [];
  const left = Math.max(0, initial.rule.durationMs - clock * SPEED);
  const matches = game.score === run.rival.score;
  const name = `u/${run.rival.username}`;

  return (
    <div className="screen play replay">
      <header className="hud">
        <div className="hud-left">
          <div className="rule-chip" title={initial.rule.description}>
            <span aria-hidden="true">{initial.rule.emoji}</span> {initial.rule.name}
          </div>
          <div className="tag">Replay of {name}</div>
        </div>
        <TimerRing left={left} durationMs={initial.rule.durationMs} live={false} />
        <div className="hud-right">
          <div className="score">
            <b>{fmt(game.score)}</b>
            <span>score</span>
          </div>
        </div>
      </header>

      <div className="meter-row replay-ctrl">
        <button className="btn" disabled={done} onClick={() => setPaused((p) => !p)}>
          {paused ? <PlayIcon /> : <PauseIcon />} {paused ? 'Resume' : 'Pause'}
        </button>
        <span className="replay-speed">{SPEED}× speed</span>
        <button className="btn" onClick={onClose}>
          <CloseIcon /> Close
        </button>
      </div>

      <div className="board-wrap">
        <div className="board" role="img" aria-label={`Replay of ${name}'s run, score ${fmt(game.score)}`}>
          <Tiles cells={game.cells} drops={drops} sel={new Set(path)} hint={EMPTY} />
          <svg className="trail" viewBox={`0 0 ${COLS} ${ROWS}`} aria-hidden="true">
            {path.length > 1 && <polyline className="path ok" points={linePoints(path)} />}
          </svg>
          {done && (
            <div className="times-up" role="status">
              <b>Final</b>
              <span>{fmt(game.score)} pts</span>
              {!matches && <small>This replay ends at a different score than the saved {fmt(run.rival.score)}.</small>}
            </div>
          )}
        </div>
      </div>

      <div className="caption">
        {game.clears.length} chains, best {game.bestChain} tiles
      </div>
    </div>
  );
};
