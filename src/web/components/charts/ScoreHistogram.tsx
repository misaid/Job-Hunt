import type { TooltipContentProps } from 'recharts';
import { Bar, BarChart, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { ScoreBucket } from '../../../shared/analytics-contract';
import { formatCount, formatPercent } from '@/lib/format';
import { AXIS_TICK, ChartFrame, SCORE_PARTS, SURFACE_COLOR, legendLabel } from './chart-kit';

export interface ScoreHistogramProps {
  buckets: ScoreBucket[];
}

/**
 * One bar per score bucket. Bar *height* is the count of targets in the
 * bucket — a true histogram, comparable across buckets at a glance — and the
 * stacked colours show that bucket's score composition as a share of its own
 * total, not as raw summed score points.
 *
 * The old chart stacked raw `scoreBreakdown` values directly, so a bucket's
 * bar height was "sum of score points across everyone in it" — a quantity
 * that depends on both headcount *and* score magnitude at once. A bucket
 * labelled "(40)" could render taller than one labelled "(76)" because the
 * 40 scored higher on average, which reads as "more people" at a glance when
 * it means the opposite. Rescaling each bucket's parts to sum to its own
 * count fixes the encoding without discarding the composition: the tooltip
 * below still reports each part's true share of that bucket's score.
 */
export function ScoreHistogram({ buckets }: ScoreHistogramProps) {
  const data = buckets.map((bucket) => {
    const rawTotal = SCORE_PARTS.reduce((sum, part) => sum + (bucket.parts[part.key] ?? 0), 0);
    const scale = rawTotal > 0 ? bucket.count / rawTotal : 0;
    const scaled = Object.fromEntries(
      SCORE_PARTS.map((part) => [part.key, (bucket.parts[part.key] ?? 0) * scale]),
    );
    const shares = Object.fromEntries(
      SCORE_PARTS.map((part) => [`${part.key}Share`, rawTotal === 0 ? 0 : Math.round(((bucket.parts[part.key] ?? 0) / rawTotal) * 100)]),
    );
    return { name: `${bucket.min}-${bucket.max}`, count: bucket.count, ...scaled, ...shares };
  });
  return (
    <ChartFrame
      reveal="up"
      id="scores"
      caption="Target score composition"
      summary={buckets.map((bucket) => `${bucket.min}-${bucket.max} (${bucket.count})`).join(' · ')}
      height={260}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 12, right: 12, bottom: 24, left: 0 }}>
          <XAxis dataKey="name" tick={AXIS_TICK} interval={0} />
          <YAxis allowDecimals={false} tick={AXIS_TICK} width={36} label={{ value: 'targets', angle: -90, position: 'insideLeft', style: { fontSize: 11, fill: 'var(--lmcp-muted-foreground)' } }} />
          <Tooltip content={ScoreTooltip} />
          <div className="max-md:block">
            <Legend wrapperStyle={{ fontSize: 11 }} formatter={legendLabel} />
          </div>
          {SCORE_PARTS.map((part) => (
            <Bar
              key={part.key}
              dataKey={part.key}
              name={part.name}
              stackId="score"
              isAnimationActive={false}
              fill={part.color}
              stroke={SURFACE_COLOR}
              strokeWidth={2}
              maxBarSize={48}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

/** Shows each part's share of the bucket's score, and the bucket's true count — not the rescaled bar-height figure, which is an intermediate drawing value, not a reportable number. */
function ScoreTooltip({ active, payload, label }: TooltipContentProps) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload as Record<string, number> | undefined;
  if (!row) return null;
  return (
    <div className="rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md">
      <p className="font-medium">score {label} · {formatCount(row.count ?? 0)} targets</p>
      {SCORE_PARTS.map((part) => (
        <p key={part.key} className="flex items-center gap-1.5 text-muted-foreground">
          <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: part.color }} />
          {part.name}: {formatPercent(row[`${part.key}Share`] ?? 0)}
        </p>
      ))}
    </div>
  );
}
