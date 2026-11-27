export type HeatLevel = 'none' | 'low' | 'high';

/**
 * Heatmap cells use only the design system's text/ground pairs, so every label meets 4.5:1 in both
 * themes. (A translucent accent at a varying alpha put the same dark text on anything from pale to
 * saturated, which failed at the dark end.) The count is written in the cell, so two steps are enough.
 */
export function heatLevel(count: number, max: number): HeatLevel {
  if (count <= 0 || max <= 0) return 'none';
  return count / max > 0.5 ? 'high' : 'low';
}

export const HEAT_CLASS: Record<HeatLevel, string> = {
  none: 'bg-surface-2 text-ink',
  low: 'bg-accent text-accent-foreground',
  high: 'bg-primary text-primary-foreground',
};

/** A reply count as a tone: any reply reads in mint text, none stays quiet so the eye goes to the campaigns that are working. Text colour only, no pill. */
export type RateTone = 'good' | 'quiet';
export const rateTone = (replied: number): RateTone => (replied > 0 ? 'good' : 'quiet');
export const RATE_TONE_CLASS: Record<RateTone, string> = {
  good: 'text-mint-ink',
  quiet: 'text-ink-muted',
};
