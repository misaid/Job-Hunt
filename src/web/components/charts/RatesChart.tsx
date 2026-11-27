import { Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { RatePoint } from '../../../shared/analytics-contract';
import { formatBucket, formatPercent } from '@/lib/format';
import { AXIS_TICK, ChartFrame, CHART_COLORS, CHART_DASH, legendLabel } from './chart-kit';

export interface RatesChartProps {
  points: RatePoint[];
}

/** Fewer people than this in a day and a rate is a hint, not a result: 1 accept from 1 invite reads as 100%. */
const MIN_INVITED = 5;
const DAY = 86_400_000;
const AXIS_LABEL = { fontSize: 11, fill: 'var(--lmcp-muted-foreground)' } as const;

const dayOf = (time: number): string => new Date(time).toISOString().slice(0, 10);

/** Day ticks no closer than one per day and no more than about six, at midnight so each sits on its own date. */
function timeTicks(min: number, max: number): number[] {
  const days = Math.round((max - min) / DAY);
  const step = Math.max(1, Math.ceil(days / 6));
  const ticks: number[] = [];
  for (let time = min; time <= max; time += step * DAY) ticks.push(time);
  return ticks;
}

/**
 * Accept and reply rate over time. The x axis is real time (dates sit where they fall, so a quiet week is a gap, not a
 * squeeze) and the lines are straight, so they cannot overshoot the data. Days with fewer than 5 sends are drawn as
 * hollow, unjoined points: they are shown, but never part of the line. Two series, so a legend is always on.
 */
export function RatesChart({ points }: RatesChartProps) {
  const dated = points
    .map((point) => ({ point, time: Date.parse(`${point.bucket}T00:00:00Z`) }))
    .filter((entry) => Number.isFinite(entry.time));
  // Each rate has its own denominator: accept is over people invited, reply over people messaged. A day with none of
  // that kind has no rate at all (not 0%), and an accept rate over fewer than 5 invited is a hint, so it is drawn hollow. Reply rate is never hollow: messages are sent in much smaller numbers than invites, so every message day is a point and the tooltip says how many.
  const data = dated.map(({ point, time }) => {
    const acceptSolid = point.invited >= MIN_INVITED;
    return {
      time,
      invited: point.invited,
      messaged: point.messaged,
      accept: point.invited > 0 && acceptSolid ? point.acceptRate : null,
      acceptFew: point.invited > 0 && !acceptSolid ? point.acceptRate : null,
      reply: point.messaged > 0 ? point.replyRate : null,
    };
  });
  const first = data[0]?.time ?? 0;
  const last = data[data.length - 1]?.time ?? 0;
  const anyFew = data.some((row) => row.acceptFew !== null);
  const tooltipFormat = (value: unknown, name: unknown, item: { payload?: { invited: number; messaged: number } }): [string, string] => {
    const isReply = String(name) === 'Reply rate';
    const count = item.payload === undefined ? undefined : isReply ? item.payload.messaged : item.payload.invited;
    const noun = isReply ? 'messaged' : 'invited';
    return [`${formatPercent(Number(value))}${count === undefined ? '' : ` (${count} ${noun})`}`, String(name)];
  };
  const hollow = (color: string) => ({ r: 4, fill: 'var(--lmcp-card)', stroke: color, strokeWidth: 2, strokeOpacity: 0.55 });
  return (
    <>
      {anyFew ? <p className="mb-1 text-xs text-muted-foreground">Hollow accept points: fewer than {MIN_INVITED} invited that day, left out of the line. Days with no invites or no messages have no point.</p> : null}
      <ChartFrame
        id="rates"
        caption="Rates over time"
        summary={dated
          .map(({ point }) => `${point.bucket}: ${[point.invited > 0 ? `${point.invited} invited, accept ${Math.round(point.acceptRate)}%` : '', point.messaged > 0 ? `${point.messaged} messaged, reply ${Math.round(point.replyRate)}%` : ''].filter(Boolean).join(', ')}`)
          .join(' · ')}
        height={250}
      >
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 12, right: 16, bottom: 8, left: 0 }}>
            <XAxis
              dataKey="time"
              type="number"
              scale="time"
              domain={[first - DAY / 2, last + DAY / 2]}
              ticks={timeTicks(first, last)}
              tick={AXIS_TICK}
              tickFormatter={(time) => formatBucket(dayOf(Number(time)))}
              height={38}
              label={{ value: 'Day sent', position: 'insideBottom', offset: 0, ...AXIS_LABEL }}
            />
            <YAxis
              domain={[0, 100]}
              ticks={[0, 25, 50, 75, 100]}
              tick={AXIS_TICK}
              tickFormatter={(value) => `${value}%`}
              width={52}
              label={{ value: 'Rate', angle: -90, position: 'insideLeft', offset: 14, ...AXIS_LABEL }}
            />
            <Tooltip labelFormatter={(label) => formatBucket(dayOf(Number(label)))} formatter={tooltipFormat} />
            <Legend wrapperStyle={{ fontSize: 11 }} formatter={legendLabel} />
            <Line type="linear" dataKey="accept" name="Accept rate" stroke={CHART_COLORS[0]} strokeDasharray={CHART_DASH[0]} strokeWidth={2} dot={{ r: 4 }} connectNulls isAnimationActive={false} />
            <Line type="linear" dataKey="reply" name="Reply rate" stroke={CHART_COLORS[1]} strokeDasharray={CHART_DASH[1]} strokeWidth={2} dot={{ r: 4 }} connectNulls isAnimationActive={false} />
            <Line type="linear" dataKey="acceptFew" name="Accept rate" legendType="none" stroke={CHART_COLORS[0]} strokeDasharray={CHART_DASH[0]} strokeWidth={0} dot={hollow(CHART_COLORS[0])} activeDot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </ChartFrame>
    </>
  );
}
