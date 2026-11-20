import { Bar, BarChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { PacingRow } from '../../../shared/analytics-contract';
import { formatCount } from '@/lib/format';
import { ChartFrame, REF_LABEL_STYLE, SERIES_COLOR } from './chart-kit';

export interface PacingChartProps {
  rows: PacingRow[];
}

/**
 * Today's sends against the daily cap, and the week against the weekly one.
 * The cap is a line across the bar, the way the old chart drew it, and it is
 * written out beside the bar so the number is readable without the drawing.
 */
/** The empty lane after the bar (drawn as its own stacked bar: Recharts paints no background for a zero value), so zero reads as "nothing yet". */
const TRACK_FILL = 'var(--jh-surface-2)';

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export function PacingChart({ rows }: PacingChartProps) {
  return (
    <>
      {rows.map((row) => (
        <div key={row.kind} className="pacing-chart">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-xs font-bold text-ink">{capital(row.label)} today</h3>
            <span className="text-xs tabular-nums text-muted-foreground">
              {formatCount(row.today)} used · cap {formatCount(row.dailyCap)}
            </span>
          </div>
          <ChartFrame id="pacing-today" caption={`${capital(row.label)} today`} height={70}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={[{ label: 'today', value: row.today, rest: Math.max(row.dailyCap - row.today, 0) }]}
                layout="vertical"
                margin={{ top: 4, right: 48, bottom: 4, left: 4 }}
              >
                <XAxis type="number" domain={[0, Math.max(row.dailyCap, row.today, 1)]} hide />
                <YAxis type="category" dataKey="label" hide />
                <Tooltip />
                <Bar dataKey="value" stackId="p" fill={SERIES_COLOR} radius={[4, 0, 0, 4]} maxBarSize={18} isAnimationActive={false} />
                <Bar dataKey="rest" stackId="p" fill={TRACK_FILL} radius={[0, 4, 4, 0]} maxBarSize={18} tooltipType="none" isAnimationActive={false} />
                {row.dailyCap > 0 ? (
                  <ReferenceLine
                    x={row.dailyCap}
                    stroke="currentColor"
                    strokeDasharray="4 3"
                    label={{ value: `cap ${formatCount(row.dailyCap)}`, position: 'right', ...REF_LABEL_STYLE }}
                  />
                ) : null}
              </BarChart>
            </ResponsiveContainer>
          </ChartFrame>
          {row.weeklyCap === null ? null : (
            <>
              <div className="mt-3 flex items-baseline justify-between gap-2">
                <h3 className="text-xs font-bold text-ink">{capital(row.label)} this week</h3>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {formatCount(row.week)} used · cap {formatCount(row.weeklyCap)}
                </span>
              </div>
              <ChartFrame id="pacing-week" caption={`${capital(row.label)} this week`} height={70}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={[{ label: 'week', value: row.week, rest: Math.max((row.weeklyCap ?? 0) - row.week, 0) }]}
                    layout="vertical"
                    margin={{ top: 4, right: 48, bottom: 4, left: 4 }}
                  >
                    <XAxis type="number" domain={[0, Math.max(row.weeklyCap, row.week, 1)]} hide />
                    <YAxis type="category" dataKey="label" hide />
                    <Tooltip />
                    <Bar dataKey="value" stackId="p" fill={SERIES_COLOR} radius={[4, 0, 0, 4]} maxBarSize={18} isAnimationActive={false} />
                <Bar dataKey="rest" stackId="p" fill={TRACK_FILL} radius={[0, 4, 4, 0]} maxBarSize={18} tooltipType="none" isAnimationActive={false} />
                    <ReferenceLine
                      x={row.weeklyCap}
                      stroke="currentColor"
                      strokeDasharray="4 3"
                      label={{ value: `cap ${formatCount(row.weeklyCap)}`, position: 'right', ...REF_LABEL_STYLE }}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </ChartFrame>
            </>
          )}
        </div>
      ))}
    </>
  );
}
