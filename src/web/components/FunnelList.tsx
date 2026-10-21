import { cn } from '@/lib/utils';
import { formatCount, formatPercent } from '@/lib/format';

export interface FunnelStep {
  key: string;
  label: string;
  count: number;
  conversionFromPrevious: number | null;
}

export interface FunnelListProps {
  steps: FunnelStep[];
  className?: string;
}

/**
 * The funnel as a compact list. Today shows no chart: the numbers matter,
 * the shape does not.
 */
export function FunnelList({ steps, className }: FunnelListProps) {
  if (steps.length === 0) {
    return <p className="empty text-xs text-muted-foreground">No funnel yet.</p>;
  }
  return (
    <ol className={cn('funnel-list space-y-0.5', className)}>
      {steps.map((step) => (
        <li key={step.key} className="flex items-baseline gap-2 text-xs">
          <span className="funnel-label min-w-24 font-medium">{step.label}</span>
          <span className="funnel-count tabular-nums">{formatCount(step.count)}</span>
          <span className="funnel-rate ml-auto text-muted-foreground">
            {step.conversionFromPrevious === null ? '—' : formatPercent(step.conversionFromPrevious)}
          </span>
        </li>
      ))}
    </ol>
  );
}
