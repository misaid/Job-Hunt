import { Cell, Funnel, FunnelChart as RechartsFunnelChart, LabelList, ResponsiveContainer, Tooltip } from 'recharts';
import type { FunnelStep } from '../../../shared/analytics-contract';
import { formatCount, formatPercent } from '@/lib/format';
import { ChartFrame, FUNNEL_COLORS, SURFACE_COLOR } from './chart-kit';

export interface FunnelChartProps {
  steps: FunnelStep[];
}

/**
 * A true proportional funnel (recharts' native Funnel), not a bar chart on a
 * shared y-axis. The first stage (everyone discovered) routinely dwarfs the
 * rest — 155 discovered against single-digit replies — and a linear y-axis
 * bar chart renders every later stage as a sliver too short to read. A
 * funnel's trapezoid width is scaled stage-to-stage instead, and every stage
 * carries its own count and share directly as a label, so a small-but-nonzero
 * stage stays legible without squinting at axis gridlines.
 *
 * Colour is the ordinal ramp (one hue, light→dark): these are stages in a
 * sequence, not unrelated categories, so a rainbow would imply an identity
 * distinction that isn't there.
 */
export function FunnelChart({ steps }: FunnelChartProps) {
  const data = steps.map((step) => ({
    key: step.key,
    name: step.label,
    value: step.count,
    labelText: [
      step.label,
      formatCount(step.count),
      step.percentOfDiscovered === null ? null : `${formatPercent(step.percentOfDiscovered)} of discovered`,
    ].filter(Boolean).join('  ·  '),
  }));
  return (
    <ChartFrame
      id="funnel"
      caption="Funnel"
      summary={steps.map((step) => `${step.label} ${step.count}`).join(' · ')}
      height={240}
    >
      <ResponsiveContainer width="100%" height="100%">
        <RechartsFunnelChart>
          <Tooltip formatter={(value) => formatCount(Number(value))} />
          <Funnel dataKey="value" data={data} nameKey="name" isAnimationActive={false}>
            {data.map((entry, index) => (
              <Cell key={entry.key} fill={FUNNEL_COLORS[index] ?? FUNNEL_COLORS[0]} stroke={SURFACE_COLOR} strokeWidth={2} />
            ))}
            <LabelList dataKey="labelText" position="right" fill="var(--lmcp-foreground)" stroke="none" fontSize={11} />
          </Funnel>
        </RechartsFunnelChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}
