// Inline feed view: keep it light. Only tree-shakeable constants/helpers come from the engine.
import './styles.css';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { InitResponse } from '../shared/api';
import { dateKeyOf, dayNumberOf, ruleById, ruleFor } from '../shared/engine';
import { fetchInit } from './api';
import { GoalBar } from './goal';
import { fmt } from './hooks';
import { Logo } from './logo';
import { expandGame } from './platform';

const DECOR = [3, 7, 1, 5, 2, 8, 4, 6];

const Splash = () => {
  const [init, setInit] = useState<InitResponse | null>(null);
  useEffect(() => {
    fetchInit().then(setInit, () => undefined); // offline: render from the local clock
  }, []);

  const [today] = useState(() => dateKeyOf(Date.now()));
  const dateKey = init?.dateKey ?? today;
  const rule = init ? ruleById(init.ruleId) : ruleFor(dateKey);
  const day = init?.dayNumber ?? dayNumberOf(dateKey);
  const played = init?.played;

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
        Puzzle #{day} · {rule.emoji} {rule.name}
      </p>
      <p className="splash-desc">
        Drag tiles that add up to <b>{rule.target}</b>. {rule.durationMs / 1000} seconds.{' '}
        {!rule.description.includes('add up') && rule.description}
      </p>
      <div className="splash-stats">
        <span>👥 {init && init.players > 0 ? `${fmt(init.players)} played today` : 'Be the first today!'}</span>
        {init && init.streak.current > 0 && <span>🔥 {init.streak.current}-day streak</span>}
      </div>
      {played ? (
        <>
          <p className="splash-played">
            You scored <b>{fmt(played.score)}</b> · #{played.rank} of {fmt(played.total)}
          </p>
          <button className="btn-primary" onClick={(e) => expandGame(e.nativeEvent)}>
            View results
          </button>
        </>
      ) : (
        <button className="btn-primary btn-play" onClick={(e) => expandGame(e.nativeEvent)}>
          ▶ Play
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
