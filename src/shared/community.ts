// Subreddit Daily Community Goal: total tiles cleared by everyone's ranked runs today.
// Milestones scale so a 20-member test sub and a 2M-member sub both feel close to the next bar.
export const GOAL_TIERS = [200, 500, 1500, 5000, 15000, 50000] as const;
const STEP = 50_000; // past the last tier: every next multiple of 50k

export type GoalProgress = { cleared: number; target: number; tier: number }; // tier: 0-based milestone index

export const goalProgress = (cleared: number): GoalProgress => {
  const c = Math.max(0, Math.floor(cleared));
  const i = GOAL_TIERS.findIndex((t) => c < t);
  if (i >= 0) return { cleared: c, target: GOAL_TIERS[i]!, tier: i };
  const k = Math.floor(c / STEP); // c ≥ 50k → k ≥ 1
  return { cleared: c, target: (k + 1) * STEP, tier: GOAL_TIERS.length - 1 + k };
};
