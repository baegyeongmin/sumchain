import type { BoardMods, CommunityGoal, TwistId } from '../shared/api';
import { bonusInfo, nextBonus, type BonusId } from '../shared/community';
import { fmt } from './hooks';
import { FlameIcon, SparkIcon } from './icons';

/** Chrome icon for a community bonus (the emoji stays in shared data for text contexts). */
export const BonusIcon = ({ id }: { id: BonusId }) => (id === 'super' ? <FlameIcon /> : id === 'gold' ? <SparkIcon /> : null);

// Subreddit Daily Community Goal bar (splash + results). Light: no engine import.
export const GoalBar = ({ goal, compact = false }: { goal: CommunityGoal; compact?: boolean }) => {
  const pct = Math.min(100, (goal.cleared / Math.max(1, goal.target)) * 100);
  const where = goal.subredditName ? `r/${goal.subredditName}` : 'Community';
  const next = nextBonus(goal.cleared);
  return (
    <div
      className={`goal-bar${compact ? ' compact' : ''}`}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={goal.target}
      aria-valuenow={goal.cleared}
      aria-label={`${where} community goal: ${goal.cleared} of ${goal.target} tiles cleared today`}
    >
      <div className="goal-text">
        <span className="goal-where">
          {compact ? 'Community goal' : where}: <b>{fmt(goal.cleared)}</b> / {fmt(goal.target)} tiles
        </span>
        <span className="goal-tier">Goal {goal.tier + 1}</span>
      </div>
      <div className="goal-track">
        <i style={{ width: `${Math.max(pct, goal.cleared > 0 ? 3 : 0)}%` }} />
      </div>
      <div className="goal-stakes">
        {next ? (
          <>
            <b>{fmt(next.at)}</b> tiles unlocks tomorrow's <BonusIcon id={next.id} /> {next.name}
          </>
        ) : (
          <>
            <SparkIcon /> Tomorrow's bonus is unlocked
          </>
        )}
      </div>
    </div>
  );
};

export const TWISTS: Record<TwistId, { label: string; short: string }> = {
  gold: { label: '✨ Extra Gold', short: '✨ Gold' },
  combo: { label: '⚡ Extended Combo (3.0s)', short: '⚡ 3.0s combo' },
};

/** Today's board modifiers: community bonus badge + champion's twist credit. Nothing when inactive. */
export const ModBadges = ({ mods, compact = false }: { mods: BoardMods; compact?: boolean }) => {
  const bonus = bonusInfo(mods.bonus);
  if (!bonus && !mods.twist) return null;
  return (
    <div className="mods">
      {bonus && (
        <span className="mod-pill bonus" title={bonus.detail}>
          <BonusIcon id={bonus.id} /> {bonus.name}
        </span>
      )}
      {mods.twist && (
        <span className="mod-pill twist" title={`${mods.twistBy ? `Twist picked by u/${mods.twistBy}: ` : ''}${TWISTS[mods.twist].label}`}>
          👑 {mods.twistBy ? (compact ? `u/${mods.twistBy}` : `Twist picked by u/${mods.twistBy}`) : TWISTS[mods.twist].label}
        </span>
      )}
    </div>
  );
};
