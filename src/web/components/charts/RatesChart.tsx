import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { RatePoint } from '../../../shared/analytics-contract';
import { AXIS_TICK, ChartFrame } from './chart-kit';

export interface RatesChartProps {
  points: RatePoint[];
}

/** Accept and reply rate over time, the way the old line chart drew them. */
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
      height={210}
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 12, right: 12, bottom: 24, left: 0 }}>
          <XAxis dataKey="bucket" tick={AXIS_TICK} />
          <YAxis domain={[0, 100]} tick={AXIS_TICK} width={36} />
          <Tooltip />
          <Line type="monotone" dataKey="accept" name="accept rate" stroke="#5b8def" dot={{ r: 3 }} />
          <Line type="monotone" dataKey="reply" name="reply rate" stroke="#7d5bef" dot={{ r: 3 }} />
        </LineChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}
