import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { ScoreBucket } from '../../../shared/analytics-contract';
import { AXIS_TICK, ChartFrame, SCORE_PARTS } from './chart-kit';

export interface ScoreHistogramProps {
  buckets: ScoreBucket[];
}

/**
 * One bar per score bucket, split into the parts the score is made of, the
 * way the old histogram split it.
 */
export function ScoreHistogram({ buckets }: ScoreHistogramProps) {
  const data = buckets.map((bucket) => ({
    name: `${bucket.min}-${bucket.max} (${bucket.count})`,
    ...bucket.parts,
  }));
  return (
    <ChartFrame
      id="scores"
      caption="Target score composition"
      summary={buckets.map((bucket) => `${bucket.min}-${bucket.max} (${bucket.count})`).join(' · ')}
      height={210}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 12, right: 12, bottom: 24, left: 0 }}>
          <XAxis dataKey="name" tick={AXIS_TICK} interval={0} />
          <YAxis allowDecimals={false} tick={AXIS_TICK} width={36} />
          <Tooltip />
          {SCORE_PARTS.map((part) => (
            <Bar
              key={part.key}
              dataKey={part.key}
              name={part.name}
              stackId="score"
              fill={part.color}
              maxBarSize={48}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}
