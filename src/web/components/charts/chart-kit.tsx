import type { ReactNode } from 'react';

/** The palette the old charts used, so the two views read the same. */
export const CHART_COLORS = ['#5b8def', '#7d5bef', '#2fb3a3', '#e0a34a', '#d2604f', '#8a8f98'] as const;

export function colorAt(index: number): string {
  return CHART_COLORS[index % CHART_COLORS.length] ?? CHART_COLORS[0];
}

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
