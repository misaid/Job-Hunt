/** Five steps from quiet to busy. The names also label the legend under the grid. */
export const HEAT_LEVELS = ['none', 'low', 'mid', 'high', 'peak'] as const;
export type HeatLevel = typeof HEAT_LEVELS[number];

/**
 * Heat is relative to the busiest cell in this heatmap, so a quiet week still shows its own pattern.
 * 0 is empty; the rest split the remaining range into quarters. Each cell prints its count, so the
 * colour only has to carry order, not an exact number. Every step has a paired ink that clears 4.5:1
 * in its own theme (see heat.css).
 */
export function heatLevel(count: number, max: number): HeatLevel {
  if (count <= 0 || max <= 0) return 'none';
  const ratio = count / max;
  if (ratio <= 0.25) return 'low';
  if (ratio <= 0.5) return 'mid';
  if (ratio <= 0.75) return 'high';
  return 'peak';
}

export const HEAT_CLASS: Record<HeatLevel, string> = {
  none: 'bg-heat-1 text-heat-1-ink',
  low: 'bg-heat-2 text-heat-2-ink',
  mid: 'bg-heat-3 text-heat-3-ink',
  high: 'bg-heat-4 text-heat-4-ink',
  peak: 'bg-heat-5 text-heat-5-ink',
};

/** A reply count as a tone: any reply reads in mint text, none stays quiet so the eye goes to the campaigns that are working. Text colour only, no pill. */
export type RateTone = 'good' | 'quiet';
export const rateTone = (replied: number): RateTone => (replied > 0 ? 'good' : 'quiet');
export const RATE_TONE_CLASS: Record<RateTone, string> = {
  good: 'text-mint-ink',
  quiet: 'text-ink-muted',
};
