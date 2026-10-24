import { cn } from '@/lib/utils';
import { formatCount, formatPercent } from '@/lib/format';

export interface FunnelStep {
  key: string;
  label: string;
  count: number;
  percentOfDiscovered: number | null;
}

export interface FunnelListProps {
  steps: FunnelStep[];
  className?: string;
}

/**
 * The funnel as a compact list. Today shows no chart: the numbers matter,
 * the shape does not. The right-hand percent is each stage's share of
 * everyone discovered, not a step-to-step conversion — later stages are not
 * guaranteed subsets of earlier ones (a message can go out with no logged
 * accept), so a from-previous percent could read over 100%.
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
            {step.percentOfDiscovered === null ? '—' : `${formatPercent(step.percentOfDiscovered)} of discovered`}
          </span>
        </li>
      ))}
    </ol>
  );
}
