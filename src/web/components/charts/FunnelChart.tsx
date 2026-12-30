import type { FunnelStep } from '../../../shared/analytics-contract';
import { formatCount, formatPercent } from '@/lib/format';
import { FUNNEL_COLORS } from './chart-kit';

export interface FunnelChartProps {
  steps: FunnelStep[];
}

function ofPrevious(steps: FunnelStep[], index: number): number | null {
  const previous = steps[index - 1];
  if (previous === undefined || previous.count === 0) return null;
  return ((steps[index]?.count ?? 0) / previous.count) * 100;
}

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
          <li key={step.key} className="grid grid-cols-[5.5rem_minmax(0,1fr)_2rem] items-center gap-x-3 text-xs sm:grid-cols-[6.5rem_minmax(0,1fr)_10.5rem]">
            <span className="font-bold text-ink">{step.label}</span>
            <span className="h-5 overflow-hidden rounded bg-surface-2">
              <span data-bar className="block h-full rounded" style={{ background: FUNNEL_COLORS[index] ?? FUNNEL_COLORS[0], width: `${(step.count / max) * 100}%`, minWidth: step.count > 0 ? 3 : 0 }} />
            </span>
            <span className="contents whitespace-nowrap tabular-nums sm:flex sm:items-baseline sm:justify-end sm:gap-2">
              <b className={step.count === 0 ? 'text-right text-ink-muted' : 'text-right text-ink'}>{formatCount(step.count)}</b>
              <span className="col-start-2 whitespace-nowrap text-[11px] text-ink-muted empty:hidden sm:w-28 sm:empty:block sm:text-right sm:text-xs">{share === null ? '' : `${formatPercent(share)} of previous`}</span>
            </span>
          </li>
        ))}
      </ol>
    </figure>
  );
}
