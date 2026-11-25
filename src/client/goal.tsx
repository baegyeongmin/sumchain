import type { CommunityGoal } from '../shared/api';
import { fmt } from './hooks';

// Subreddit Daily Community Goal bar (splash + results). Light: no engine import.
export const GoalBar = ({ goal, compact = false }: { goal: CommunityGoal; compact?: boolean }) => {
  const pct = Math.min(100, (goal.cleared / Math.max(1, goal.target)) * 100);
  const where = goal.subredditName ? `r/${goal.subredditName}` : 'Community';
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
          {compact ? 'Community goal' : where} · <b>{fmt(goal.cleared)}</b> / {fmt(goal.target)} tiles
        </span>
        <span className="goal-tier">Goal {goal.tier + 1}</span>
      </div>
      <div className="goal-track">
        <i style={{ width: `${Math.max(pct, goal.cleared > 0 ? 3 : 0)}%` }} />
      </div>
    </div>
  );
};
