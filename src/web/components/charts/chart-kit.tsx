import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

/**
 * Chart series colours, as CSS custom properties defined in `index.css` for both themes: a near-monochrome lightness
 * ramp, series 1 the strongest ink. Fixed order, never cycled past what a chart uses; a 6th category folds into "Other".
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

export const CHART_DASH: readonly (string | undefined)[] = [undefined, '6 4', '2 4', '10 5', '1 5'];

export const FUNNEL_COLORS = [
  'var(--lmcp-chart-funnel-1)',
  'var(--lmcp-chart-funnel-2)',
  'var(--lmcp-chart-funnel-3)',
  'var(--lmcp-chart-funnel-4)',
  'var(--lmcp-chart-funnel-5)',
] as const;

export const SERIES_COLOR = 'var(--lmcp-chart-1)';

/** The card surface a chart sits on, used as the 2px gap/ring between touching marks — never a drawn border. */
export const SURFACE_COLOR = 'var(--lmcp-card)';

export const SCORE_PARTS = [
  { key: 'functionRelevance', name: 'Role fit', color: CHART_COLORS[0] },
  { key: 'persona', name: 'Persona', color: CHART_COLORS[1] },
  { key: 'degreeBonus', name: 'Degree bonus', color: CHART_COLORS[2] },
  { key: 'mutualBonus', name: 'Mutual connections', color: CHART_COLORS[3] },
  { key: 'unknownTitlePenalty', name: 'Unknown title penalty', color: CHART_COLORS[4] },
] as const;

export interface ChartFrameProps {
  id: string;
  caption: string;
  summary?: string;
  height?: number;
  reveal?: 'left' | 'up' | 'down';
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

export function ChartFrame({ id, caption, summary, height = 200, reveal = 'left', revealKey, children }: ChartFrameProps) {
  const [ready, setReady] = useState(false);
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  const frame = useRef<HTMLElement>(null);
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

export const AXIS_TICK = { fontSize: 11, fill: 'var(--lmcp-muted-foreground)' } as const;

export const REF_LABEL_STYLE = { fontSize: 11, fill: 'var(--lmcp-muted-foreground)' } as const;

export function legendLabel(value: string): ReactNode {
  return <span style={{ color: 'var(--lmcp-muted-foreground)' }}>{value}</span>;
}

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
