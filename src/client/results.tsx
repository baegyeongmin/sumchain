import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { ChampionState, CommunityGoal, InitResponse, LeaderboardEntry, RunResponse, TwistId } from '../shared/api';
import { Avatar } from './avatar';
import { GoalBar, TWISTS } from './goal';
import { comboLabel, flairFor, msUntilNextPuzzle, shareText, type BestChain, type ClearEvent, type Rule } from '../shared/engine';
import { fetchLeaderboard, fetchRun, flairToast, pickTwist, postComment, setFlair, subscribe } from './api';
import { fmt, fmtDur, reducedMotion, useCountUp, useNow } from './hooks';
import {
  BoltIcon,
  ChainIcon,
  CloseIcon,
  CommentIcon,
  CopyIcon,
  EyeIcon,
  FlameIcon,
  GhostIcon,
  JoinIcon,
  PlayersIcon,
  SwordsIcon,
  TargetIcon,
} from './icons';
import { crowdText, parDelta, rowActionable } from './logic';
import { paceLevel, paceTier } from './pace';
import { copyText, loginPrompt, lsGet, lsSet, openPost, share as shareSheet, showToast } from './platform';

export type Outcome = {
  practice: boolean;
  rule: Rule;
  dayNumber: number;
  score: number;
  bestChain: number;
  maxCombo: number;
  windows: number[];
  best: BestChain | null;
  rank: { rank: number; total: number; percentile: number } | null;
  status: 'ranked' | 'submitting' | 'failed' | 'unranked';
  note: string; // why it isn't ranked, or the server's reason when status is 'failed'
  retry: boolean; // failed on the network (not a server refusal): offer Retry
  celebrate: boolean;
  chainBeatPct?: number | undefined; // crowd stat (ranked daily only)
};

type Props = {
  outcome: Outcome;
  init: InitResponse;
  offline: boolean;
  onPractice: () => void;
  onBack: (() => void) | null;
  onRetry: () => void;
  onRace: (run: RunResponse) => void;
  onWatch: (run: RunResponse) => void;
};

// shareText only reads t + points from clears; rebuild them from the per-window totals.
const clearsOf = (windows: number[]): ClearEvent[] =>
  windows.map((points, i) => ({ t: i * 10_000, points, len: 0, golds: 0, combo: 0, cells: [], tiles: [] }));

export const Results = ({ outcome: o, init, offline, onPractice, onBack, onRetry, onRace, onWatch }: Props) => {
  const shown = useCountUp(o.score, 1200, 0);
  const now = useNow(1000);
  const [posted, setPosted] = useState<'idle' | 'posting' | 'done'>('idle');
  const [copied, setCopied] = useState(false);
  const [fresh, setFresh] = useState<{ top: LeaderboardEntry[]; players: number; goal: CommunityGoal } | null>(null);
  const board = fresh ?? { top: init.top, players: init.players, goal: init.communityGoal };
  const [flairPick, setFlairPick] = useState<boolean | null>(null);
  const flairOn = flairPick ?? init.flairOptIn;
  const [champPick, setChampPick] = useState<ChampionState | null>(null);
  const champ = champPick ?? init.champion;
  const [picking, setPicking] = useState(false);
  const archive = init.dateKey !== init.todayKey;
  const ranked = !o.practice && o.status === 'ranked' && !offline;
  const [sheet, setSheet] = useState<LeaderboardEntry | null>(null);
  const sub = init.communityGoal.subredditName;
  const joinKey = `sc:joined:${sub}`;
  const [join, setJoin] = useState<'idle' | 'joining' | 'done'>('idle');
  const canJoin = init.loggedIn && !offline && !!sub && !init.subscribed && (join === 'done' || lsGet(joinKey) !== '1');

  // Keep the leaderboard fresh while the results screen is open.
  useEffect(() => {
    if (offline) return;
    const id = setInterval(() => {
      fetchLeaderboard().then(
        (r) => setFresh({ top: r.top, players: r.players, goal: r.communityGoal }),
        () => undefined,
      );
    }, 30_000);
    return () => clearInterval(id);
  }, [offline]);

  const share = shareText(
    { rule: o.rule, score: o.score, bestChain: o.bestChain, maxCombo: o.maxCombo, clears: clearsOf(o.windows) },
    o.dayNumber,
    o.rank ?? undefined,
  );
  const flair = flairFor(init.streak.current);
  const combo = comboLabel(o.maxCombo);

  const copy = async () => {
    if (await copyText(share).catch(() => false)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else showToast("Couldn't copy, sorry");
  };
  const comment = async () => {
    setPosted('posting');
    try {
      const r = await postComment({});
      if (!r.ok) throw new Error(r.message ?? 'Could not post');
      setPosted('done');
      showToast('Posted to the thread');
    } catch (e) {
      setPosted('idle');
      showToast(e instanceof Error ? e.message : 'Could not post');
    }
  };
  const challenge = () =>
    void shareSheet(
      { c: init.username, s: o.score, d: init.dateKey },
      `⚔️ I scored ${fmt(o.score)} on SumChain #${o.dayNumber}. Think you can beat me?`,
    );
  const toggleFlair = async () => {
    const want = !flairOn;
    setFlairPick(want); // optimistic
    try {
      const r = await setFlair({ optIn: want });
      setFlairPick(r.optIn);
      showToast(flairToast(r));
    } catch (e) {
      setFlairPick(!want);
      showToast(e instanceof Error ? e.message : "Couldn't update flair");
    }
  };
  const joinSub = async () => {
    setJoin('joining');
    try {
      const r = await subscribe({});
      if (!r.ok) throw new Error(r.message ?? `Couldn't join r/${sub}`);
      lsSet(joinKey, '1');
      setJoin('done');
    } catch (e) {
      setJoin('idle');
      showToast(e instanceof Error ? e.message : `Couldn't join r/${sub}`);
    }
  };
  const pick = async (twist: TwistId) => {
    setPicking(true);
    try {
      setChampPick((await pickTwist({ twist })).champion);
      showToast(`Tomorrow's twist: ${TWISTS[twist].label}`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Couldn't save your pick");
    } finally {
      setPicking(false);
    }
  };

  return (
    <div className="screen results">
      {o.celebrate && !reducedMotion() && <Confetti />}
      <section className="res-main">
        <div className="res-head">
          {o.practice ? (
            <span className="badge-practice">PRACTICE</span>
          ) : (
            <span className="res-title">SumChain #{o.dayNumber}</span>
          )}
          <span className="rule-badge" title={o.rule.description}>
            {o.rule.emoji} {o.rule.name}
          </span>
        </div>
        <div className="res-score">
          <b>{fmt(shown)}</b>
          <span>points</span>
        </div>
        {!o.practice && init.par.score > 0 && (
          <p className="res-par">
            Par {fmt(init.par.score)}
            <b className={`sp ${o.score >= init.par.score ? 'up' : 'down'}`}>{parDelta(o.score, init.par.score)}</b>
          </p>
        )}

        <div className="res-rank" role="status">
          {o.practice ? (
            <span className="rank-pill muted">Practice: doesn't affect daily rank</span>
          ) : o.status === 'ranked' && o.rank ? (
            <span className="rank-pill">
              <b>#{o.rank.rank}</b> of {fmt(o.rank.total)}
              {o.rank.total > 1 && o.rank.rank < o.rank.total && (
                <>
                  <b className="top">Top {o.rank.percentile}%</b>
                </>
              )}
            </span>
          ) : o.status === 'submitting' ? (
            <span className="rank-pill muted pulse">Ranking your run…</span>
          ) : o.status === 'failed' ? (
            <span className="rank-pill muted">
              <span className="warn">{o.note}</span>
              {o.retry && (
                <button className="btn-link" onClick={onRetry}>
                  Retry
                </button>
              )}
            </span>
          ) : !init.loggedIn && !offline ? (
            <button className="btn btn-login" onClick={loginPrompt}>
              Log in to Reddit to get ranked
            </button>
          ) : (
            <span className="rank-pill muted">{o.note}</span>
          )}
        </div>

        <div className="res-stats">
          {o.best ? (
            <ChainPill best={o.best} />
          ) : (
            <span className="stat-chip">
              <ChainIcon /> Best chain <b>{o.bestChain}</b>
            </span>
          )}
          {!!o.chainBeatPct && (
            <span className="stat-chip crowd">
              <PlayersIcon /> <span className="crowd-txt">{crowdText(o.chainBeatPct)}</span>
            </span>
          )}
          {combo && (
            <span className="stat-chip">
              <BoltIcon /> <b>{combo}</b>
            </span>
          )}
          {!o.practice && init.streak.current > 0 && (
            <span className="stat-chip">
              <FlameIcon />
              <span>
                <b>{init.streak.current}</b>-day
                {flair ? (
                  <span className="sp">
                    {flair.emoji} {flair.title}
                  </span>
                ) : (
                  ' streak'
                )}
              </span>
            </span>
          )}
        </div>
        <Pace windows={o.windows} seconds={o.rule.durationMs / 1000} />

        <div className="res-actions">
          {o.practice ? (
            <div className="act-row">
              <button className="btn-primary" onClick={onPractice}>
                <TargetIcon /> Practice again
              </button>
              {onBack && (
                <button className="btn" onClick={onBack}>
                  ← Today's result
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="act-row">
                <button className="btn-primary" aria-label="Copy result" onClick={() => void copy()}>
                  {copied ? (
                    '✓ Copied'
                  ) : (
                    <>
                      <CopyIcon /> <span className="lbl-long">Copy result</span>
                      <span className="lbl-short">Copy</span>
                    </>
                  )}
                </button>
                {ranked && init.loggedIn && (
                  <button className="btn" onClick={challenge}>
                    <SwordsIcon /> Challenge
                  </button>
                )}
                {ranked && (
                  <button
                    className="btn btn-post"
                    aria-label={`Post a public comment as u/${init.username}`}
                    title={`Post as u/${init.username}`}
                    disabled={posted !== 'idle'}
                    onClick={() => void comment()}
                  >
                    {posted === 'done' ? (
                      '✓ Posted'
                    ) : posted === 'posting' ? (
                      'Posting…'
                    ) : (
                      <>
                        <CommentIcon /> <span className="post-long">Post as u/{init.username}</span>
                        <span className="post-short">Post</span>
                      </>
                    )}
                  </button>
                )}
              </div>
              {ranked && posted !== 'done' && <p className="post-note muted">Posts a public comment as u/{init.username}</p>}
              <div className="sub-row">
                <button className="btn btn-sub" onClick={onPractice}>
                  <TargetIcon /> Practice<span className="lbl-long"> all 7 rules</span>
                </button>
                {ranked && init.loggedIn && (
                  <label className="switch">
                    Wear streak as flair
                    <input type="checkbox" role="switch" checked={flairOn} onChange={() => void toggleFlair()} />
                  </label>
                )}
              </div>
            </>
          )}
        </div>
        {archive && !o.practice ? (
          <div className="archive">
            {ranked && !init.streakEligible && (
              <span className="muted">Ranked on #{o.dayNumber}'s board. Streaks count on today's post.</span>
            )}
            {init.todayPostId && (
              <button className="btn btn-today" onClick={() => init.todayPostId && openPost(init.todayPostId)}>
                <FlameIcon /> Play today's #{init.todayDayNumber}
              </button>
            )}
          </div>
        ) : (
          <div className="next">
            <span className="next-time">
              Next puzzle in <b>{fmtDur(msUntilNextPuzzle(now))}</b>
            </span>
            {canJoin &&
              (join === 'done' ? (
                <span className="join" role="status">
                  Joined r/{sub}
                </span>
              ) : (
                <span className="join">
                  <button className="btn-join" disabled={join === 'joining'} onClick={() => void joinSub()}>
                    <JoinIcon /> Join r/{sub}
                  </button>
                  <span className="join-why"> to get tomorrow's board in your feed</span>
                </span>
              ))}
          </div>
        )}
      </section>

      <section className="res-board">
        <h2>
          {archive ? `#${init.dayNumber} top 10` : "Today's top 10"} <span>{fmt(board.players)} played</span>
        </h2>
        {champ.canPick && !offline && (
          <div className="champ" role="radiogroup" aria-label="Pick tomorrow's twist">
            <span>👑 Pick tomorrow's twist</span>
            {TWIST_IDS.map((t) => (
              <button
                key={t}
                role="radio"
                aria-checked={champ.picked === t}
                className={champ.picked === t ? 'on' : ''}
                disabled={picking}
                onClick={() => champ.picked !== t && void pick(t)}
              >
                <span className="lbl-long">{TWISTS[t].label}</span>
                <span className="lbl-short">{TWISTS[t].short}</span>
              </button>
            ))}
          </div>
        )}
        <Leaderboard
          top={board.top}
          me={init.username}
          myAvatar={init.myAvatarUrl}
          myRank={o.practice ? null : o.rank}
          myScore={o.score}
          offline={offline}
          onPick={setSheet}
        />
        <GoalBar goal={board.goal} compact />
      </section>
      {sheet && (
        <RowSheet key={sheet.username} entry={sheet} onClose={() => setSheet(null)} onRace={onRace} onWatch={onWatch} />
      )}
    </div>
  );
};

const TWIST_IDS: readonly TwistId[] = ['gold', 'combo'];

const tileBg = (v: number) => {
  const h = 195 - (v - 1) * 24; // same scale as the board
  return `linear-gradient(160deg, hsl(${h} 85% 68%), hsl(${h} 72% 48%))`;
};

// 10-second heat cells; same tiers as the share-card emoji (see pace.ts).
const Pace = ({ windows, seconds }: { windows: number[]; seconds: number }) => (
  <div className="pace" role="img" aria-label={`Points per 10 seconds: ${windows.map(fmt).join(', ')}`}>
    <div className="pace-head">
      <span>{seconds}s pace</span>
      <span className="pace-ends">
        0s<i>→</i>
        {seconds}s
      </span>
    </div>
    <div className="pace-cells">
      {windows.map((pts, i) => (
        <span
          key={i}
          className={`pace-cell lv${paceLevel(pts)}`}
          title={`${i * 10}–${Math.min((i + 1) * 10, seconds)}s: ${fmt(pts)} pts (${paceTier(pts).name})`}
        />
      ))}
    </div>
  </div>
);

// Miniature of the run's best chain: tiles in drag order + its points.
const ChainPill = ({ best }: { best: BestChain }) => (
  <span className="chain-pill stat-chip" aria-label={`Best chain: ${best.tiles.map((t) => t.v).join(', ')} for ${best.points} points`}>
    <span className="chain-label">
      <ChainIcon /> Best
    </span>
    {best.tiles.map((t, i) => (
      <i key={i} className={t.gold ? 'gold' : ''} style={t.gold ? undefined : { background: tileBg(t.v) }}>
        {t.v}
      </i>
    ))}
    <b>+{fmt(best.points)}</b>
  </span>
);

const Leaderboard = ({
  top,
  me,
  myAvatar,
  myRank,
  myScore,
  offline,
  onPick,
}: {
  top: LeaderboardEntry[];
  me: string;
  myAvatar: string | undefined;
  myRank: Outcome['rank'];
  myScore: number;
  offline: boolean;
  onPick: (e: LeaderboardEntry) => void;
}) => {
  if (top.length === 0) return <p className="muted lb-empty">No ranked runs yet. Be the first.</p>;
  const inTop = top.some((e) => e.username === me);
  return (
    <ol className="lb">
      {top.map((e) => {
        const cells = (
          <>
            <span className={`lb-rank${e.rank <= 3 ? ` podium p${e.rank}` : ''}`}>{e.rank}</span>
            <Avatar username={e.username} url={e.avatarUrl} />
            <span className="lb-name">u/{e.username}</span>
            <span className="lb-score">{fmt(e.score)}</span>
          </>
        );
        return rowActionable(e.username, me, offline) ? (
          <li key={e.username} className="act">
            <button
              className="lb-row"
              aria-haspopup="dialog"
              aria-label={`#${e.rank} u/${e.username}, ${fmt(e.score)} points. Race or watch`}
              onClick={() => onPick(e)}
            >
              {cells}
            </button>
          </li>
        ) : (
          <li key={e.username} className={e.username === me ? 'me' : ''}>
            {cells}
          </li>
        );
      })}
      {!inTop && myRank && (
        <li className="me">
          <span className="lb-rank">{myRank.rank}</span>
          <Avatar username={me} url={myAvatar} />
          <span className="lb-name">u/{me}</span>
          <span className="lb-score">{fmt(myScore)}</span>
        </li>
      )}
    </ol>
  );
};

// Row actions for one player: a small sheet, dismissed by Esc, an outside tap or Close.
const RowSheet = ({
  entry,
  onClose,
  onRace,
  onWatch,
}: {
  entry: LeaderboardEntry;
  onClose: () => void;
  onRace: (run: RunResponse) => void;
  onWatch: (run: RunResponse) => void;
}) => {
  const ref = useRef<HTMLDialogElement>(null);
  const [run, setRun] = useState<RunResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const name = `u/${entry.username}`;
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    let live = true;
    fetchRun(entry.username).then(
      (r) => live && setRun(r),
      (e: unknown) => live && setError(e instanceof Error ? e.message : "Couldn't load this run"),
    );
    return () => {
      live = false;
    };
  }, [entry.username]);
  return (
    <dialog
      ref={ref}
      className="row-sheet"
      aria-labelledby="row-sheet-name"
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
    >
      <div className="sheet-body">
        <div className="sheet-head">
          <span className={`lb-rank${entry.rank <= 3 ? ` podium p${entry.rank}` : ''}`}>{entry.rank}</span>
          <Avatar username={entry.username} url={entry.avatarUrl} />
          <b id="row-sheet-name" className="lb-name">
            {name}
          </b>
          <span className="lb-score">{fmt(entry.score)}</span>
          <button className="icon-btn" aria-label="Close" onClick={() => ref.current?.close()}>
            <CloseIcon />
          </button>
        </div>
        {error ? (
          <p className="sheet-note warn">{error}</p>
        ) : !run ? (
          <p className="sheet-note muted pulse">Loading run…</p>
        ) : (
          <>
            <button className="btn-primary" onClick={() => onRace(run)}>
              <GhostIcon /> Race {name}'s ghost
            </button>
            {run.moves ? (
              <button className="btn" onClick={() => onWatch(run)}>
                <EyeIcon /> Watch {name}'s run
              </button>
            ) : (
              <p className="sheet-note muted">{run.hiddenReason ?? 'This run was saved before replays existed'}</p>
            )}
          </>
        )}
      </div>
    </dialog>
  );
};

const COLORS = ['#ff4500', '#ffc93c', '#46d160', '#24a0ed', '#f2f5f6', '#ff66ac'];

const Confetti = () => {
  const [pieces] = useState(() =>
    Array.from({ length: 90 }, (_, i) => ({
      left: Math.random() * 100,
      delay: Math.random() * 600,
      dur: 1800 + Math.random() * 1600,
      drift: (Math.random() - 0.5) * 160,
      spin: (Math.random() - 0.5) * 1440,
      color: COLORS[i % COLORS.length] ?? '#ff4500',
    })),
  );
  return (
    <div className="confetti" aria-hidden="true">
      {pieces.map((p, i) => {
        const style: CSSProperties = {
          left: `${p.left}%`,
          background: p.color,
          animationDelay: `${p.delay}ms`,
          animationDuration: `${p.dur}ms`,
          ...{ '--drift': `${p.drift}px`, '--spin': `${p.spin}deg` },
        };
        return <i key={i} style={style} />;
      })}
    </div>
  );
};
