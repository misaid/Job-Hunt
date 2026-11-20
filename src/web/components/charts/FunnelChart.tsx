import { Cell, Funnel, FunnelChart as RechartsFunnelChart, ResponsiveContainer, Tooltip } from 'recharts';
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
  }));
  return (
    <div className="min-w-0">
    <ChartFrame
      reveal="down"
      id="funnel"
      caption="Funnel"
      summary={steps.map((step) => `${step.label} ${step.count}`).join(' · ')}
      height={150}
    >
      <ResponsiveContainer width="100%" height="100%">
        <RechartsFunnelChart>
          <Tooltip formatter={(value) => formatCount(Number(value))} />
          <Funnel dataKey="value" data={data} nameKey="name" isAnimationActive={false}>
            {data.map((entry, index) => (
              <Cell key={entry.key} fill={FUNNEL_COLORS[index] ?? FUNNEL_COLORS[0]} stroke={SURFACE_COLOR} strokeWidth={2} />
            ))}
          </Funnel>
        </RechartsFunnelChart>
      </ResponsiveContainer>
    </ChartFrame>
    {/* The labels live beside the drawing, not on it, so they can never be cut off or sit over a stage. */}
    <ul className="mt-2 space-y-1 text-xs text-ink-muted">
      {steps.map((step, index) => (
        <li key={step.key} className="flex items-center gap-2">
          <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: FUNNEL_COLORS[index] ?? FUNNEL_COLORS[0] }} />
          <span className="font-bold text-ink">{step.label}</span>
          <span className="tabular-nums">{formatCount(step.count)}</span>
          {step.percentOfDiscovered === null ? null : <span>{formatPercent(step.percentOfDiscovered)} of discovered</span>}
        </li>
      ))}
    </ul>
    </div>
  );
}
