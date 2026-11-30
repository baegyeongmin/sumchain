// Inline feed view: keep it light. Only tree-shakeable constants/helpers come from the engine.
import './styles.css';
import { StrictMode, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import type { BoardMods, InitResponse } from '../shared/api';
import { COLS, NO_MODS, createDailyGame, dateKeyOf, dayNumberOf, findChain, ruleById, ruleFor } from '../shared/engine';
import { fetchInit } from './api';
import { Avatar } from './avatar';
import { GoalBar, ModBadges } from './goal';
import { fmt } from './hooks';
import { FlameIcon, PlayIcon, PlayersIcon, SwordsIcon, TargetIcon } from './icons';
import { Logo } from './logo';
import { expandGame, loginPrompt, openPost } from './platform';

const DECOR = [3, 7, 1, 5, 2, 8, 4, 6];
const MINI_ROWS = 3;
const MINI = COLS * MINI_ROWS;

// Top 3 rows of today's real board, with a glowing trace looping over a valid chain inside them.
const MiniBoard = ({ dateKey, mods }: { dateKey: string | null; mods: BoardMods }) => {
  const board = useMemo(() => {
    if (dateKey === null) return null;
    const g = createDailyGame(dateKey, mods);
    // Cells below the preview can't be part of the chain: make them unreachable for findChain.
    const chain = findChain({ ...g, cells: g.cells.map((c, i) => (i < MINI ? c : { ...c, v: 99 })) }, 5_000);
    return { cells: g.cells.slice(0, MINI), chain: chain ?? [] };
  }, [dateKey, mods]);
  const order = new Map(board?.chain.map((c, k) => [c, k]));
  return (
    <div className="mini" aria-hidden="true">
      {Array.from({ length: MINI }, (_, i) => {
        const t = board?.cells[i];
        const k = order.get(i);
        const style: CSSProperties = t ? { animationDelay: `${(k ?? 0) * 0.22}s`, ...{ '--h': 195 - (t.v - 1) * 24 } } : {};
        return (
          <i key={i} className={`${t?.gold ? 'gold' : ''}${k !== undefined ? ' lit' : ''}${t ? '' : ' empty'}`} style={style}>
            {t?.v}
          </i>
        );
      })}
      {board && board.chain.length > 1 && (
        <svg viewBox={`0 0 ${COLS} ${MINI_ROWS}`} preserveAspectRatio="none">
          <polyline pathLength={1} points={board.chain.map((c) => `${(c % COLS) + 0.5},${Math.floor(c / COLS) + 0.5}`).join(' ')} />
        </svg>
      )}
    </div>
  );
};

const Splash = () => {
  const [init, setInit] = useState<InitResponse | null>(null);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    fetchInit().then(setInit, () => setOffline(true)); // offline: render from the local clock
  }, []);

  const [today] = useState(() => dateKeyOf(Date.now()));
  const dateKey = init?.dateKey ?? today;
  const rule = init ? ruleById(init.ruleId) : ruleFor(dateKey);
  const day = init?.dayNumber ?? dayNumberOf(dateKey);
  const played = init?.played;
  const rival = !played && !init?.forfeited && init?.rival;
  const todayPost = init && init.dateKey !== init.todayKey ? init.todayPostId : undefined;

  return (
    <div className="screen splash">
      <div className="splash-decor" aria-hidden="true">
        {DECOR.map((v, i) => (
          <span key={i} style={{ left: `${6 + i * 12}%`, animationDelay: `${-i * 1.7}s`, filter: `hue-rotate(${-v * 24}deg)` }}>
            {v}
          </span>
        ))}
      </div>
      <div className="brand">
        <Logo size={44} />
        <h1>
          SUM<span>CHAIN</span>
        </h1>
      </div>
      <p className="splash-rule">
        Puzzle #{day}
        <span className="sp">
          {rule.emoji} {rule.name}
        </span>
      </p>
      <p className="splash-desc">
        Drag tiles that add up to <b>{rule.target}</b>. {rule.durationMs / 1000} seconds.{' '}
        {!rule.description.includes('add up') && rule.description}
      </p>
      {init && <ModBadges mods={init.mods} />}
      <MiniBoard dateKey={init?.dateKey ?? (offline ? today : null)} mods={init?.mods ?? NO_MODS} />
      <div className="splash-stats">
        <span>
          <PlayersIcon /> {init && init.players > 0 ? `${fmt(init.players)} played` : 'Be the first'}
        </span>
        {init && init.streak.current > 0 && <span>
            <FlameIcon /> {init.streak.current}-day streak
          </span>}
      </div>
      {init?.yesterday && init.yesterday.top.length > 0 && (
        <div className="podium-row">
          <span className="podium-label">Yesterday's #{init.yesterday.dayNumber} podium</span>
          <ol>
            {init.yesterday.top.slice(0, 3).map((e) => (
              <li key={e.username}>
                <span className={`lb-rank podium p${e.rank}`}>{e.rank}</span>
                <Avatar username={e.username} url={e.avatarUrl} />
                <span className="podium-name">u/{e.username}</span>
                <b>{fmt(e.score)}</b>
              </li>
            ))}
          </ol>
        </div>
      )}
      {rival && (
        <p className="splash-rival">
          {rival.source === 'challenge' ? (
            <>
              <SwordsIcon /> <b>u/{rival.username}</b> challenged you to beat <b>{fmt(rival.score)}</b>
            </>
          ) : (
            <>
              Score to beat: <Avatar username={rival.username} url={rival.avatarUrl} /> <b>u/{rival.username}</b> <b className="sp">{fmt(rival.score)}</b>
            </>
          )}
        </p>
      )}
      {played ? (
        <>
          <p className="splash-played">
            You scored <b>{fmt(played.score)}</b>
            <span className="sp">
              #{played.rank} of {fmt(played.total)}
            </span>
          </p>
          <button className="btn-primary" onClick={(e) => expandGame(e.nativeEvent)}>
            View results
          </button>
        </>
      ) : init?.forfeited ? (
        <>
          <p className="splash-played muted">You left this ranked run early. Practice is open.</p>
          <button className="btn-primary" onClick={(e) => expandGame(e.nativeEvent)}>
            <TargetIcon /> Practice
          </button>
        </>
      ) : (
        <button className="btn-primary btn-play" onClick={(e) => expandGame(e.nativeEvent)}>
          <PlayIcon /> Play
        </button>
      )}
      {init && !init.loggedIn && (
        <button className="btn btn-login" onClick={loginPrompt}>
          Log in to Reddit
        </button>
      )}
      {todayPost && init && (
        <button className="btn btn-today" onClick={() => openPost(todayPost)}>
          <FlameIcon /> Play today's #{init.todayDayNumber}
        </button>
      )}
      {init && <GoalBar goal={init.communityGoal} />}
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>,
);
