import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

/**
 * Chart series colours, as CSS custom properties defined in `index.css` for
 * both themes. A near-monochrome lightness ramp: series 1 is the strongest ink
 * and each later series steps lighter, so charts stay inside the neutral
 * system. Validated against this app's actual light/dark chart surfaces for
 * lightness separation and contrast — the previous ad hoc hex set did not
 * (adjacent hues collapsed under deuteranopia).
 *
 * Fixed order, never cycled past what a chart actually uses — a 6th
 * category does not get a generated colour, it folds into "Other".
 */
export const CHART_COLORS = [
  'var(--lmcp-chart-1)',
  'var(--lmcp-chart-2)',
  'var(--lmcp-chart-3)',
  'var(--lmcp-chart-4)',
  'var(--lmcp-chart-5)',
] as const;

export function colorAt(index: number): string {
  return CHART_COLORS[index % CHART_COLORS.length] ?? CHART_COLORS[0];
}

/** Dash patterns pair with the lightness ramp so the near-monochrome series stay distinguishable in print and for colour-blind readers. */
export const CHART_DASH: readonly (string | undefined)[] = [undefined, '6 4', '2 4', '10 5', '1 5'];

/** One hue, light→dark, for a value that moves through an ordered sequence of stages rather than naming distinct categories — the funnel. */
export const FUNNEL_COLORS = [
  'var(--lmcp-chart-funnel-1)',
  'var(--lmcp-chart-funnel-2)',
  'var(--lmcp-chart-funnel-3)',
  'var(--lmcp-chart-funnel-4)',
  'var(--lmcp-chart-funnel-5)',
] as const;

/** The single series colour for a magnitude-by-category bar chart (one metric, many nominal categories — no identity to carry, so every bar is the same shade). */
export const SERIES_COLOR = 'var(--lmcp-chart-1)';

/** The card surface a chart sits on, used as the 2px gap/ring between touching marks — never a drawn border. */
export const SURFACE_COLOR = 'var(--lmcp-card)';

/** The parts a target score is made of, in the order the old histogram stacked them. */
export const SCORE_PARTS = [
  { key: 'functionRelevance', name: 'Role fit', color: CHART_COLORS[0] },
  { key: 'persona', name: 'Persona', color: CHART_COLORS[1] },
  { key: 'degreeBonus', name: 'Degree bonus', color: CHART_COLORS[2] },
  { key: 'mutualBonus', name: 'Mutual connections', color: CHART_COLORS[3] },
  { key: 'unknownTitlePenalty', name: 'Unknown title penalty', color: CHART_COLORS[4] },
] as const;

export interface ChartFrameProps {
  /** Names the chart in the markup, so a test can count the charts a view draws. */
  id: string;
  caption: string;
  /** The numbers behind the chart, for anyone who cannot read the drawing. */
  summary?: string;
  height?: number;
  /** How the chart wipes in when it is first drawn: `up` for bars on a baseline, `down` for the funnel, `left` for a line or gauge. */
  reveal?: 'left' | 'up' | 'down';
  /** Changes when the chart shows something new (a different metric): the wipe plays again. */
  revealKey?: string;
  children: ReactNode;
}

/**
 * Mounting a Recharts chart measures and draws it, which costs ~15 ms. Insights has nine, and mounting them in
 * the same render held the main thread for well over 100 ms, so the tab switch could not paint. Charts instead
 * wait in a queue and mount one per task, after the page frame has painted.
 */
const mountQueue: Array<() => void> = [];
let pumping = false;

function pump(): void {
  const next = mountQueue.shift();
  if (next === undefined) { pumping = false; return; }
  // The next tick is scheduled even if this mount throws, so one bad chart cannot strand the rest.
  try { next(); } finally { setTimeout(pump, 0); }
}

/**
 * Runs `fn` after the next paint. The animation frame is the normal path. A late timer is the safety net for a
 * tab whose frames never fire (hidden, occluded), so charts can never be stranded as empty boxes; it is late
 * enough that it cannot beat a frame to the paint.
 */
function afterPaint(fn: () => void): void {
  let done = false;
  const go = (): void => { if (!done) { done = true; fn(); } };
  if (typeof requestAnimationFrame === 'function' && !document.hidden) {
    requestAnimationFrame(() => setTimeout(go, 0));
    setTimeout(go, 250);
  } else {
    setTimeout(go, 0);
  }
}

function enqueueMount(mount: () => void): () => void {
  mountQueue.push(mount);
  if (!pumping) { pumping = true; afterPaint(pump); }
  return () => {
    // A chart that unmounted before its turn must not cost a tick or be held in memory.
    const at = mountQueue.indexOf(mount);
    if (at !== -1) mountQueue.splice(at, 1);
  };
}

/**
 * One chart. The frame is always in the markup, even when Recharts has not
 * drawn yet, so the shape of a view is legible without a browser. The chart
 * itself mounts just after the frame has painted, one chart per task.
 */
export function ChartFrame({ id, caption, summary, height = 200, reveal = 'left', revealKey, children }: ChartFrameProps) {
  const [ready, setReady] = useState(false);
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  const frame = useRef<HTMLElement>(null);
  // The first wipe is the arrival; a change after it (another metric) is a repeated action and plays shorter.
  const revealed = useRef(false);
  useEffect(() => { if (ready) revealed.current = true; }, [ready, revealKey]);
  // A chart far below the fold is not drawn on arrival: nine charts at once is what made the tab switch stall. It waits until
  // it is within a short scroll of the viewport (its frame already holds the height, so nothing jumps when it fills in).
  useEffect(() => {
    if (near || frame.current === null) return undefined;
    const watch = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) setNear(true); }, { rootMargin: '200px 0px' });
    watch.observe(frame.current);
    return () => watch.disconnect();
  }, [near]);
  useEffect(() => (near ? enqueueMount(() => setReady(true)) : undefined), [near]);
  return (
    <figure ref={frame} data-chart={id} className="chart my-1">
      <figcaption className="sr-only">{caption}</figcaption>
      {summary === undefined ? null : <p className="sr-only">{summary}</p>}
      <div style={{ width: '100%', height }}>{ready ? <div key={revealKey} data-reveal={reveal} data-replay={revealed.current ? 'true' : undefined} className="chart-reveal h-full w-full">{children}</div> : null}</div>
    </figure>
  );
}

/** The axis text has to stay legible in both themes. */
export const AXIS_TICK = { fontSize: 11, fill: 'var(--lmcp-muted-foreground)' } as const;

/** Reference-line labels (such as the daily cap): same muted ink as the axes, at a size that stays readable. */
export const REF_LABEL_STYLE = { fontSize: 11, fill: 'var(--lmcp-muted-foreground)' } as const;

/** Legend text stays in the muted ink colour (the swatch carries the series colour), so it meets contrast in both themes. */
export function legendLabel(value: string): ReactNode {
  return <span style={{ color: 'var(--lmcp-muted-foreground)' }}>{value}</span>;
}

/** The one card the Insights page uses, for the numbers and the charts alike: one surface, one padding, one heading style (icon, then title). */
export function Panel({ title, icon: Icon, children, className = '' }: { title: string; icon: LucideIcon; children: ReactNode; className?: string }) {
  return (
    <section className={`surface-card card-pad min-w-0 rounded-2xl bg-surface ${className}`}>
      <h3 className="card-h mb-3 flex items-center gap-2">
        <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        {title}
      </h3>
      {children}
    </section>
  );
}
