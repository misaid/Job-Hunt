import type { FunnelStep } from '../../../shared/analytics-contract';
import { formatCount, formatPercent } from '@/lib/format';
import { FUNNEL_COLORS } from './chart-kit';

export interface FunnelChartProps {
  steps: FunnelStep[];
}

/** A step's share of the step before it. Null on the first step and when the step before is empty (nothing to divide by). */
function ofPrevious(steps: FunnelStep[], index: number): number | null {
  const previous = steps[index - 1];
  if (previous === undefined || previous.count === 0) return null;
  return ((steps[index]?.count ?? 0) / previous.count) * 100;
}

/**
 * One horizontal bar per stage, on one scale: the label, the exact count and the share of the stage before it sit on
 * the row, so nothing is read off an axis. Colour is the ordinal ramp (one hue, light to dark): these are stages in a
 * sequence, not unrelated categories.
 */
export function FunnelChart({ steps }: FunnelChartProps) {
  const max = Math.max(1, ...steps.map((step) => step.count));
  const rows = steps.map((step, index) => ({ step, index, share: ofPrevious(steps, index) }));
  const summary = rows
    .map(({ step, index, share }) => `${step.label} ${step.count}${share === null ? '' : `, ${formatPercent(share)} of ${(steps[index - 1]?.label ?? '').toLowerCase()}`}`)
    .join('. ');
  return (
    <figure data-chart="funnel" className="chart my-1 min-w-0">
      <figcaption className="sr-only">Funnel</figcaption>
      <p className="sr-only">{summary}</p>
      <ol className="space-y-2" aria-hidden="true">
        {rows.map(({ step, index, share }) => (
          <li key={step.key} className="grid grid-cols-[5.5rem_minmax(0,1fr)_auto] items-center gap-x-3 text-xs sm:grid-cols-[6.5rem_minmax(0,1fr)_10.5rem]">
            <span className="font-bold text-ink">{step.label}</span>
            <span className="h-5 overflow-hidden rounded bg-surface-2">
              <span data-bar className="block h-full rounded" style={{ background: FUNNEL_COLORS[index] ?? FUNNEL_COLORS[0], width: `${(step.count / max) * 100}%`, minWidth: step.count > 0 ? 3 : 0 }} />
            </span>
            <span className="flex flex-col items-end whitespace-nowrap tabular-nums sm:flex-row sm:items-baseline sm:justify-end sm:gap-2">
              <b className={step.count === 0 ? 'text-ink-muted' : 'text-ink'}>{formatCount(step.count)}</b>
              <span className="text-ink-muted sm:w-28 sm:text-right">{share === null ? '' : `${formatPercent(share)} of previous`}</span>
            </span>
          </li>
        ))}
      </ol>
    </figure>
  );
}
