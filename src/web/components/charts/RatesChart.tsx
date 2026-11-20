import { Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { RatePoint } from '../../../shared/analytics-contract';
import { formatBucket, formatPercent } from '@/lib/format';
import { AXIS_TICK, ChartFrame, CHART_COLORS, legendLabel } from './chart-kit';

export interface RatesChartProps {
  points: RatePoint[];
}

/**
 * Accept and reply rate over time. Two series, so a legend is always on
 * (never rely on the reader matching colour to line unaided), and dots are
 * kept large enough to read individually — with only a handful of send days
 * so far, most of the story here is a few dots, not a long line.
 */
export function RatesChart({ points }: RatesChartProps) {
  const data = points.map((point) => ({
    bucket: point.bucket,
    accept: point.acceptRate,
    reply: point.replyRate,
  }));
  return (
    <ChartFrame
      id="rates"
      caption="Rates over time"
      summary={points
        .map((point) => `${point.bucket} accept ${Math.round(point.acceptRate)}% reply ${Math.round(point.replyRate)}%`)
        .join(' · ')}
      height={230}
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 12, right: 12, bottom: 24, left: 0 }}>
          <XAxis dataKey="bucket" tick={AXIS_TICK} tickFormatter={formatBucket} />
          <YAxis domain={[0, 100]} tick={AXIS_TICK} width={36} />
          <Tooltip labelFormatter={(label) => formatBucket(String(label))} formatter={(value) => formatPercent(Number(value))} />
          <Legend wrapperStyle={{ fontSize: 11 }} formatter={legendLabel} />
          <Line type="monotone" dataKey="accept" name="Accept rate" stroke={CHART_COLORS[0]} strokeWidth={2} dot={{ r: 4 }} connectNulls isAnimationActive={false} />
          <Line type="monotone" dataKey="reply" name="Reply rate" stroke={CHART_COLORS[1]} strokeWidth={2} dot={{ r: 4 }} connectNulls isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}
