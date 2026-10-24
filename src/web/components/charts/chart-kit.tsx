import type { ReactNode } from 'react';

/**
 * Chart colours, as CSS custom properties defined in `index.css` for both
 * themes. Validated with the dataviz skill's palette checker against this
 * app's actual light/dark chart surfaces: lightness band, CVD-adjacent
 * separation, and contrast all pass — the previous ad hoc hex set did not
 * (blue and violet read as the same colour under deuteranopia).
 *
 * Fixed hue order, never cycled past what a chart actually uses — a 6th
 * category does not get a generated colour, it folds into "Other".
 */
export const CHART_COLORS = [
  'var(--lmcp-chart-blue)',
  'var(--lmcp-chart-orange)',
  'var(--lmcp-chart-aqua)',
  'var(--lmcp-chart-yellow)',
  'var(--lmcp-chart-magenta)',
] as const;

export function colorAt(index: number): string {
  return CHART_COLORS[index % CHART_COLORS.length] ?? CHART_COLORS[0];
}

/** One hue, light→dark, for a value that moves through an ordered sequence of stages rather than naming distinct categories — the funnel. */
export const FUNNEL_COLORS = [
  'var(--lmcp-chart-funnel-1)',
  'var(--lmcp-chart-funnel-2)',
  'var(--lmcp-chart-funnel-3)',
  'var(--lmcp-chart-funnel-4)',
  'var(--lmcp-chart-funnel-5)',
] as const;

/** The single series colour for a magnitude-by-category bar chart (one metric, many nominal categories — no identity to carry, so every bar is the same hue). */
export const SERIES_COLOR = 'var(--lmcp-chart-blue)';

/** The card surface a chart sits on, used as the 2px gap/ring between touching marks — never a drawn border. */
export const SURFACE_COLOR = 'var(--lmcp-card)';

/** The parts a target score is made of, in the order the old histogram stacked them. */
export const SCORE_PARTS = [
  { key: 'functionRelevance', name: 'function relevance', color: CHART_COLORS[0] },
  { key: 'persona', name: 'persona', color: CHART_COLORS[1] },
  { key: 'degreeBonus', name: 'degree bonus', color: CHART_COLORS[2] },
  { key: 'mutualBonus', name: 'mutual connections', color: CHART_COLORS[3] },
  { key: 'unknownTitlePenalty', name: 'unknown title penalty', color: CHART_COLORS[4] },
] as const;

export interface ChartFrameProps {
  /** Names the chart in the markup, so a test can count the charts a view draws. */
  id: string;
  caption: string;
  /** The numbers behind the chart, for anyone who cannot read the drawing. */
  summary?: string;
  height?: number;
  children: ReactNode;
}

/**
 * One chart. The frame is always in the markup, even when Recharts has not
 * drawn yet, so the shape of a view is legible without a browser.
 */
export function ChartFrame({ id, caption, summary, height = 200, children }: ChartFrameProps) {
  return (
    <figure data-chart={id} className="chart my-1">
      <figcaption className="sr-only">{caption}</figcaption>
      {summary === undefined ? null : <p className="sr-only">{summary}</p>}
      <div style={{ width: '100%', height }}>{children}</div>
    </figure>
  );
}

/** The axis text has to stay legible in both themes. */
export const AXIS_TICK = { fontSize: 11 } as const;
