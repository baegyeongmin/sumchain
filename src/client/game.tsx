import './styles.css';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { InitResponse, MyResult } from '../shared/api';
import { goalProgress } from '../shared/community';
import {
  RULES,
  bestChain,
  createDailyGame,
  createGame,
  dateKeyOf,
  dayNumberOf,
  ruleById,
  ruleFor,
  shareWindows,
  type GameState,
  type Move,
  type RuleId,
} from '../shared/engine';
import { fetchInit, submitRun } from './api';
import { Logo } from './logo';
import { lsGet, lsSet } from './platform';
import { Play } from './play';
import { Results, type Outcome } from './results';

type Boot = { init: InitResponse; offline: boolean };
type Run = { game: GameState; practice: boolean; id: number };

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
    played: null,
    streak: { current: 0, best: 0, lastDate: null },
    players: 0,
    top: [],
    communityGoal: { ...goalProgress(0), subredditName: '' },
  };
};

const fromResult = (r: MyResult) => ({
  score: r.score,
  bestChain: r.bestChain,
  maxCombo: r.maxCombo,
  windows: r.windows,
  best: r.best,
  rank: { rank: r.rank, total: r.total, percentile: r.percentile },
});

const unrankedReason = ({ init, offline }: Boot): string =>
  offline
    ? 'Offline: score not ranked'
    : !init.loggedIn
      ? 'Log in to Reddit to get ranked'
      : init.dateKey !== init.todayKey
        ? "Archive puzzle: only today's board is ranked"
        : 'Not ranked';

const App = () => {
  const [boot, setBoot] = useState<Boot | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [daily, setDaily] = useState<Outcome | null>(null);
  const [practice, setPractice] = useState<Outcome | null>(null);
  const [pending, setPending] = useState<Move[] | null>(null);
  const [practiceRule, setPracticeRule] = useState<RuleId | null>(() => {
    const saved = lsGet('sc:practiceRule');
    return RULES.find((r) => r.id === saved)?.id ?? null;
  });

  // Practice: fresh random board under any of the 7 rules (default: today's). Never submitted.
  const startPractice = (ruleId: RuleId) => {
    setPractice(null);
    const seed = `practice:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    setRun({ game: createGame(seed, ruleById(ruleId)), practice: true, id: Date.now() });
  };

  useEffect(() => {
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
          celebrate: false,
        });
      else setRun({ game: createDailyGame(b.init.dateKey), practice: false, id: 0 });
    };
    fetchInit().then(
      (init) => start({ init, offline: false }),
      () => start({ init: offlineInit(), offline: true }),
    );
  }, []);

  const submit = (b: Boot, moves: Move[]) => {
    setPending(moves);
    setDaily((d) => d && { ...d, status: 'submitting' });
    submitRun({ dateKey: b.init.dateKey, moves }).then(
      (r) => {
        setPending(null);
        setBoot((x) =>
          x && { ...x, init: { ...x.init, ranked: false, played: r.result, streak: r.streak, top: r.top, players: r.result.total, communityGoal: r.communityGoal } },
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
      () => setDaily((d) => d && { ...d, status: 'failed' }),
    );
  };

  if (!boot) return <Loading />;

  if (run) {
    const { init } = boot;
    const tag = run.practice
      ? 'Practice'
      : `#${init.dayNumber} · ${init.ranked && !boot.offline ? 'ranked' : 'unranked'}`;
    const onEnd = (g: GameState) => {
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
        setPractice({ ...base, practice: true, status: 'unranked', note: 'Practice: never submitted', celebrate: false });
        return;
      }
      const best = Number(lsGet('sc:best') ?? 0);
      if (g.score > best) lsSet('sc:best', String(g.score));
      const ranked = init.ranked && !boot.offline;
      setDaily({
        ...base,
        practice: false,
        status: ranked ? 'submitting' : 'unranked',
        note: unrankedReason(boot),
        celebrate: g.score > best,
      });
      if (ranked) submit(boot, g.moves);
    };
    const onPickRule = run.practice
      ? (id: RuleId) => {
          setPracticeRule(id);
          lsSet('sc:practiceRule', id);
          startPractice(id);
        }
      : null;
    return <Play key={run.id} initial={run.game} tag={tag} offline={boot.offline} onEnd={onEnd} onPickRule={onPickRule} />;
  }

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
