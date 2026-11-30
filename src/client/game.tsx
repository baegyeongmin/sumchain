import './styles.css';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { BoardMods, InitResponse, MyResult, RunResponse } from '../shared/api';
import { goalProgress } from '../shared/community';
import {
  NO_MODS,
  RULES,
  bestChain,
  createDailyGame,
  createGame,
  dateKeyOf,
  dayNumberOf,
  parFor,
  ruleById,
  ruleFor,
  shareWindows,
  type GameState,
  type Move,
  type RuleId,
} from '../shared/engine';
import { HttpError, fetchInit, startRun, submitRun, submitRunKeepalive } from './api';
import { Logo } from './logo';
import { lsGet, lsSet } from './platform';
import { Play, type Pace } from './play';
import { Replay } from './replay';
import { Results, type Outcome } from './results';

type Boot = { init: InitResponse; offline: boolean };
type Run = {
  game: GameState;
  practice: boolean;
  id: number;
  notice: string | null;
  ghost: Pace | null;
  mods: BoardMods | null; // badges: the daily board's modifiers
  tag: string | null; // HUD tag override (ghost race)
};

// Daily board: race the rival, else par.
const dailyGhost = (init: InitResponse): Pace =>
  init.rival ? { label: `u/${init.rival.username}`, windows: init.rival.windows } : { label: 'Par', windows: init.par.windows };

const offlineInit = (): InitResponse => {
  const today = dateKeyOf(Date.now());
  return {
    type: 'init',
    username: 'you',
    loggedIn: false,
    dateKey: today,
    todayKey: today,
    dayNumber: dayNumberOf(today),
    ruleId: ruleFor(today).id,
    ranked: false,
    forfeited: false,
    streakEligible: false,
    played: null,
    streak: { current: 0, best: 0, lastDate: null },
    players: 0,
    top: [],
    communityGoal: { ...goalProgress(0), subredditName: '' },
    todayDayNumber: dayNumberOf(today),
    mods: NO_MODS,
    rival: null,
    champion: { canPick: false, picked: null },
    flairOptIn: false,
    yesterday: null,
    par: parFor(today, NO_MODS),
    subscribed: false,
  };
};

const fromResult = (r: MyResult) => ({
  score: r.score,
  bestChain: r.bestChain,
  maxCombo: r.maxCombo,
  windows: r.windows,
  best: r.best,
  rank: { rank: r.rank, total: r.total, percentile: r.percentile },
  chainBeatPct: r.chainBeatPct,
});

const unrankedReason = ({ init, offline }: Boot): string =>
  offline
    ? 'Offline: score not ranked'
    : !init.loggedIn
      ? 'Log in to Reddit to get ranked'
      : 'Not ranked';

const FORFEIT_NOTE = "You left today's ranked run early, so it can't be replayed. Practice is open.";

const App = () => {
  const [boot, setBoot] = useState<Boot | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [daily, setDaily] = useState<Outcome | null>(null);
  const [practice, setPractice] = useState<Outcome | null>(null);
  const [pending, setPending] = useState<Move[] | null>(null);
  const [watch, setWatch] = useState<RunResponse | null>(null);
  const [practiceRule, setPracticeRule] = useState<RuleId | null>(() => {
    const saved = lsGet('sc:practiceRule');
    return RULES.find((r) => r.id === saved)?.id ?? null;
  });

  // Practice: fresh random board under any of the 7 rules (default: today's). Never submitted.
  const startPractice = (ruleId: RuleId, notice: string | null = null) => {
    setPractice(null);
    const seed = `practice:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    setRun({ game: createGame(seed, ruleById(ruleId)), practice: true, id: Date.now(), notice, ghost: null, mods: null, tag: null });
  };
  // Race a picked player's ghost on the same date's board, as practice (never submitted).
  const race = (r: RunResponse) => {
    setPractice(null);
    const label = `u/${r.rival.username}`;
    setRun({
      game: createDailyGame(r.dateKey, r.mods),
      practice: true,
      id: Date.now(),
      notice: null,
      ghost: { label, windows: r.rival.windows },
      mods: r.mods,
      tag: `Practice vs ${label}`,
    });
  };

  const [initFailed, setInitFailed] = useState(false);
  const start = (b: Boot) => {
    setBoot(b);
    const played = b.init.played;
    if (played)
      setDaily({
        practice: false,
        rule: ruleById(b.init.ruleId),
        dayNumber: b.init.dayNumber,
        ...fromResult(played),
        status: 'ranked',
        note: '',
        retry: false,
        celebrate: false,
      });
    else if (b.init.forfeited) startPractice(b.init.ruleId, FORFEIT_NOTE);
    else
      setRun({
        game: createDailyGame(b.init.dateKey, b.init.mods),
        practice: false,
        id: 0,
        notice: null,
        ghost: dailyGhost(b.init),
        mods: b.init.mods,
        tag: null,
      });
  };
  // A slow cold start must not silently drop a logged-in player into an unranked board: ask first.
  const load = () =>
    void fetchInit().then(
      (init) => start({ init, offline: false }),
      () => setInitFailed(true),
    );
  useEffect(load, []);
  const retry = () => {
    setInitFailed(false);
    load();
  };

  const submit = (b: Boot, moves: Move[]) => {
    setPending(moves);
    setDaily((d) => d && { ...d, status: 'submitting' });
    submitRun({ dateKey: b.init.dateKey, moves }).then(
      (r) => {
        setPending(null);
        setBoot((x) =>
          x && {
            ...x,
            init: {
              ...x.init,
              ranked: false,
              played: r.result,
              streak: r.streak,
              top: r.top,
              players: r.result.total,
              communityGoal: r.communityGoal,
              champion: r.champion,
            },
          },
        );
        setDaily(
          (d) =>
            d && {
              ...d,
              ...fromResult(r.result),
              status: 'ranked',
              celebrate: d.celebrate || r.result.percentile <= 10,
            },
        );
      },
      // Server said no → show its reason; only network errors / timeouts are worth a retry.
      (e: unknown) => {
        const http = e instanceof HttpError;
        const note = http ? e.message : "Couldn't reach the server.";
        setDaily((d) => d && { ...d, status: 'failed', note, retry: !http });
      },
    );
  };

  if (!boot)
    return initFailed ? (
      <div className="screen loading init-failed" role="alert">
        <Logo size={72} />
        <p>Couldn't reach the server.</p>
        <div className="act-row">
          <button className="btn-primary" onClick={retry}>
            Retry
          </button>
          <button className="btn" onClick={() => start({ init: offlineInit(), offline: true })}>
            Play unranked
          </button>
        </div>
      </div>
    ) : (
      <Loading />
    );

  if (run) {
    const { init } = boot;
    const tag = run.tag ?? (run.practice
      ? 'Practice'
      : `#${init.dayNumber} · ${init.ranked && !boot.offline ? 'ranked' : 'unranked'}`);
    const ranked = !run.practice && init.ranked && !boot.offline;
    const onEnd = (g: GameState, abandoned = false) => {
      setRun(null);
      const base = {
        rule: g.rule,
        dayNumber: init.dayNumber,
        score: g.score,
        bestChain: g.bestChain,
        maxCombo: g.maxCombo,
        windows: shareWindows(g),
        best: bestChain(g.clears),
        rank: null,
      };
      if (run.practice) {
        setPractice({ ...base, practice: true, status: 'unranked', note: 'Practice: never submitted', retry: false, celebrate: false });
        return;
      }
      const best = Number(lsGet('sc:best') ?? 0);
      if (g.score > best) lsSet('sc:best', String(g.score));
      setDaily({
        ...base,
        practice: false,
        status: ranked ? 'submitting' : 'unranked',
        note: unrankedReason(boot),
        retry: false,
        celebrate: g.score > best,
      });
      if (!ranked) return;
      if (!abandoned) {
        submit(boot, g.moves);
        return;
      }
      // Page is hiding: keepalive survives an unload; if the page comes back, fetch the stored result.
      const req = { dateKey: init.dateKey, moves: g.moves };
      submitRunKeepalive(req);
      const back = () => {
        if (document.visibilityState !== 'visible') return;
        document.removeEventListener('visibilitychange', back);
        submit(boot, req.moves);
      };
      document.addEventListener('visibilitychange', back);
    };
    const onPickRule = run.practice && !run.ghost
      ? (id: RuleId) => {
          setPracticeRule(id);
          lsSet('sc:practiceRule', id);
          startPractice(id);
        }
      : null;
    return (
      <Play
        key={run.id}
        initial={run.game}
        tag={tag}
        offline={boot.offline}
        onEnd={onEnd}
        onPickRule={onPickRule}
        ranked={ranked}
        ghost={run.ghost}
        mods={run.mods}
        notice={run.notice}
        onStart={ranked ? () => void startRun({ dateKey: init.dateKey }).catch(() => undefined) : null}
        onAbandon={ranked ? (g) => onEnd(g, true) : null}
      />
    );
  }

  if (watch) return <Replay run={watch} onClose={() => setWatch(null)} />;
  const shown = practice ?? daily;
  if (!shown) return <Loading />;
  return (
    <Results
      key={shown.practice ? 'p' : 'd'}
      outcome={shown}
      init={boot.init}
      offline={boot.offline}
      onPractice={() => startPractice(practiceRule ?? ruleFor(boot.init.todayKey).id)}
      onBack={practice && daily ? () => setPractice(null) : null}
      onRetry={() => pending && submit(boot, pending)}
      onRace={race}
      onWatch={setWatch}
    />
  );
};

const Loading = () => (
  <div className="screen loading">
    <Logo size={72} />
    <p className="pulse">Loading today's board…</p>
  </div>
);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
