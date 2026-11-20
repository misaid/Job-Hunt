import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { TooltipContentProps } from 'recharts';
import type { DurationBucket } from '../../../shared/analytics-contract';
import { formatCount } from '@/lib/format';
import { AXIS_TICK, ChartFrame, SERIES_COLOR } from './chart-kit';

export interface DurationHistogramProps {
  id: string;
  caption: string;
  buckets: DurationBucket[];
}

function formatRange(bucket: DurationBucket): string {
  const round = (value: number): string => (Number.isInteger(value) ? String(value) : value.toFixed(1));
  // Buckets are [min, max), not inclusive. Writing "0–1d" and "1–2d" made a
  // duration of exactly one day look like it belonged to both.
  return `${round(bucket.min)}–<${round(bucket.max)}d`;
}

/** One bar per day-wide bucket; a single series, so no stacking or legend is needed. */
export function DurationHistogram({ id, caption, buckets }: DurationHistogramProps) {
  const data = buckets.map((bucket) => ({ name: formatRange(bucket), count: bucket.count }));
  return (
    <ChartFrame
      reveal="up"
      id={id}
      caption={caption}
      summary={buckets.map((bucket) => `${formatRange(bucket)} (${bucket.count})`).join(' · ')}
      height={220}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 12, right: 12, bottom: 24, left: 0 }}>
          <XAxis dataKey="name" tick={AXIS_TICK} interval={0} />
          <YAxis allowDecimals={false} tick={AXIS_TICK} width={36} label={{ value: 'people', angle: -90, position: 'insideLeft', style: { fontSize: 11, fill: 'var(--lmcp-muted-foreground)' } }} />
          <Tooltip content={DurationTooltip} />
          <Bar dataKey="count" fill={SERIES_COLOR} maxBarSize={48} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

function DurationTooltip({ active, payload, label }: TooltipContentProps) {
  if (!active || !payload || payload.length === 0) return null;
  const count = (payload[0]?.payload as { count?: number } | undefined)?.count ?? 0;
  return (
    <div className="rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md">
      <p className="font-medium">{label} · {formatCount(count)} people</p>
    </div>
  );
}
