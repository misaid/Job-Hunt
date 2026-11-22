/** Where a daily goal stands: nothing yet, under way, or met. Drives the ring's glow, tone and check mark. */
export type GoalState = 'idle' | 'progress' | 'done';

export function goalState(value: number, goal: number): GoalState {
  if (goal > 0 && value >= goal) return 'done';
  return value > 0 ? 'progress' : 'idle';
}

/** The share of the ring to draw, 0 to 1. */
export const goalFraction = (value: number, goal: number): number => (goal > 0 ? Math.min(1, Math.max(0, value / goal)) : 0);
