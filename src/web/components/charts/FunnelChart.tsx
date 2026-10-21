import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { FunnelStep } from '../../../shared/analytics-contract';
import { AXIS_TICK, ChartFrame, colorAt } from './chart-kit';

export interface FunnelChartProps {
  steps: FunnelStep[];
}

/** One bar per stage, scaled to the first stage, as the old funnel drew it. */
export function FunnelChart({ steps }: FunnelChartProps) {
  const data = steps.map((step) => ({
    name: step.label,
    count: step.count,
    rate: step.conversionFromPrevious === null ? '—' : `${Math.round(step.conversionFromPrevious)}%`,
  }));
  return (
    <ChartFrame
      id="funnel"
      caption="Funnel"
      summary={steps.map((step) => `${step.label} ${step.count}`).join(' · ')}
      height={220}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 12, right: 12, bottom: 24, left: 0 }}>
          <XAxis dataKey="name" tick={AXIS_TICK} interval={0} />
          <YAxis allowDecimals={false} tick={AXIS_TICK} width={36} />
          <Tooltip />
          <Bar dataKey="count" radius={[2, 2, 0, 0]}>
            {data.map((_entry, index) => (
              <Cell key={index} fill={colorAt(index)} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}
