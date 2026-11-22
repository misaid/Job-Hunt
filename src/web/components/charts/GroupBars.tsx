import { useState } from 'react';
import { Bar, BarChart, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { RateGroup } from '../../../shared/analytics-contract';
import type { GroupBy } from '../../../shared/analytics-contract';
import { formatCount, formatPercent } from '@/lib/format';
import { Segmented } from '@/components/Segmented';
import { variantLabel } from '@/lib/labels';
import { AXIS_TICK, ChartFrame, SERIES_COLOR } from './chart-kit';

export interface GroupBarsProps {
  groupBy: GroupBy;
  groups: RateGroup[];
}

/**
 * Accept rate per variant, company or day, with the rollup under it. One
 * metric across nominal categories — not distinct identities being compared
 * — so every bar is the same hue; a different colour per bar would imply an
 * identity distinction (like a legend mapping colour to company) that isn't
 * there and isn't explained anywhere on the chart.
 */
/** Data keys predate the UI copy; never show a bare, confusing "none". */
function displayKey(group: RateGroup, groupBy: GroupBy): string {
  if (groupBy !== 'variant') return group.label ?? group.key;
  return variantLabel(group.label || (group.key === 'none' ? 'untagged' : group.key));
}

/** Names get room on the axis; the tooltip and the table below carry the full name. */
function axisKey(group: RateGroup, groupBy: GroupBy): string {
  const label = displayKey(group, groupBy);
  return label.length > 24 ? `${label.slice(0, 23)}…` : label;
}

/** Fewer sends than this and a rate is a hint, not a result (the same line as `confidence: 'low'`). */
const LOW_SAMPLE = 5;
/** A variant or company chart lists this many; the table below has everyone. */
const MAX_BARS = 12;
const ROW_HEIGHT = 30;

/** A shadow on whichever edge has more to scroll to (the classic local/scroll background trick), so a table wider than a phone shows that it moves. */
const SCROLL_EDGES = '[background:linear-gradient(to_right,var(--jh-surface)_30%,transparent)_left_center/2rem_100%_no-repeat_local,linear-gradient(to_left,var(--jh-surface)_30%,transparent)_right_center/2rem_100%_no-repeat_local,linear-gradient(to_right,var(--jh-line),transparent)_left_center/0.75rem_100%_no-repeat_scroll,linear-gradient(to_left,var(--jh-line),transparent)_right_center/0.75rem_100%_no-repeat_scroll]';

/** A number cell; a zero is muted so the eye lands on the rows that have something. */
const cellClass = (value: number): string => `px-2 py-1 text-right tabular-nums ${value === 0 ? 'text-ink-muted' : ''}`;

type Metric = 'accept' | 'reply' | 'sent';
type Order = 'volume' | 'value';
const METRICS = [['accept', 'Accept rate'], ['reply', 'Reply rate'], ['sent', 'Reached']] as const satisfies readonly (readonly [Metric, string])[];
const ORDERS = [['volume', 'Most reached'], ['value', 'Highest first']] as const satisfies readonly (readonly [Order, string])[];

/** What each metric plots, how it reads on the chart, and what the tooltip says about it. */
const METRIC: Record<Metric, {
  title: string;
  pick: (group: RateGroup) => number;
  isRate: boolean;
  explain: (groupBy: string) => string;
  detail: (group: RateGroup) => string;
}> = {
  accept: { title: 'Accept rate', pick: (g) => g.acceptRate, isRate: true, explain: (by) => `Share of invites accepted, per ${by}.`, detail: (g) => `${g.accepted} of ${g.sent} accepted` },
  reply: { title: 'Reply rate', pick: (g) => g.replyRate, isRate: true, explain: (by) => `Share of messages replied to, per ${by}.`, detail: (g) => `${g.replied} replied` },
  sent: { title: 'Reached', pick: (g) => g.sent, isRate: false, explain: (by) => `People reached, per ${by}.`, detail: (g) => `${g.sent} reached` },
};

export function GroupBars({ groupBy, groups }: GroupBarsProps) {
  const [metric, setMetric] = useState<Metric>('accept');
  const [order, setOrder] = useState<Order>('volume');
  const m = METRIC[metric];
  // Days read left to right in time, so they stay columns in date order. Variants and companies are categories: a sorted
  // list of horizontal bars gives every name its own readable line.
  const byDay = groupBy === 'day';
  const ranked = byDay ? groups : [...groups].sort((a, b) => (order === 'value' || !m.isRate ? m.pick(b) - m.pick(a) || b.sent - a.sent : b.sent - a.sent || m.pick(b) - m.pick(a)));
  const shown = byDay ? ranked : ranked.slice(0, MAX_BARS);
  const hidden = groups.length - shown.length;
  const format = (value: number): string => (m.isRate ? formatPercent(value) : formatCount(value));
  const data = shown.map((group) => ({ name: axisKey(group, groupBy), full: displayKey(group, groupBy), value: m.pick(group), detail: m.detail(group), low: m.isRate && group.sent < LOW_SAMPLE }));
  const tooltip = {
    formatter: (value: unknown, _name: unknown, item: { payload?: { detail: string } }) => [`${format(Number(value))}${item.payload === undefined ? '' : ` (${item.payload.detail})`}`, m.title] as [string, string],
    labelFormatter: (_label: unknown, payload: readonly { payload?: { full: string } }[]) => payload[0]?.payload?.full ?? '',
  };
  const nothingYet = m.isRate && data.every((row) => row.value === 0);
  const domain: [number, number | 'auto'] = [0, m.isRate ? 100 : 'auto'];
  const tick = (value: number): string => (m.isRate ? `${value}%` : String(value));
  return (
    <>
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Segmented<Metric> label="Chart metric" value={metric} onChange={setMetric} options={METRICS} />
        {byDay || !m.isRate ? null : <Segmented<Order> label="Chart order" value={order} onChange={setOrder} options={ORDERS} />}
      </div>
      <p className="mb-1 text-xs text-muted-foreground">
        {m.explain(groupBy)}{byDay ? '' : ` ${hidden > 0 ? `Top ${shown.length} of ${groups.length}.` : ''}`}{m.isRate ? ` Faded bars: fewer than ${LOW_SAMPLE} sends.` : ''}
      </p>
      {nothingYet ? <p className="mb-1 text-xs font-bold text-ink">{metric === 'reply' ? 'No replies yet.' : 'Nothing accepted yet.'}</p> : null}
      <ChartFrame
        reveal={byDay ? 'up' : 'left'}
        revealKey={`${metric}-${order}`}
        id="groups"
        caption={`${m.title} by ${groupBy}`}
        summary={groups.map((group) => `${displayKey(group, groupBy)} ${format(m.pick(group))}`).join(' · ')}
        height={byDay ? 190 : shown.length * ROW_HEIGHT + 24}
      >
        <ResponsiveContainer width="100%" height="100%">
          {byDay ? (
            <BarChart data={data} margin={{ top: 12, right: 12, bottom: 24, left: 0 }}>
              <XAxis dataKey="name" tick={AXIS_TICK} interval="preserveStartEnd" />
              <YAxis domain={domain} tick={AXIS_TICK} width={36} allowDecimals={false} />
              <Tooltip {...tooltip} />
              <Bar dataKey="value" fill={SERIES_COLOR} radius={[2, 2, 0, 0]} maxBarSize={40} isAnimationActive={false}>
                {data.map((row, index) => <Cell key={index} fillOpacity={row.low ? 0.4 : 1} />)}
              </Bar>
            </BarChart>
          ) : (
            <BarChart data={data} layout="vertical" margin={{ top: 4, right: 64, bottom: 4, left: 0 }} barCategoryGap={6}>
              <XAxis type="number" domain={domain} tick={AXIS_TICK} tickFormatter={tick} allowDecimals={false} {...(m.isRate ? { ticks: [0, 50, 100] } : {})} />
              <YAxis type="category" dataKey="name" tick={AXIS_TICK} width={150} interval={0} />
              <Tooltip {...tooltip} />
              <Bar dataKey="value" fill={SERIES_COLOR} radius={[0, 3, 3, 0]} maxBarSize={18} isAnimationActive={false}>
                {data.map((row, index) => <Cell key={index} fillOpacity={row.low ? 0.4 : 1} />)}
                <LabelList dataKey="value" position="right" fill="var(--lmcp-muted-foreground)" fontSize={11} formatter={(value: unknown) => format(Number(value))} />
              </Bar>
            </BarChart>
          )}
        </ResponsiveContainer>
      </ChartFrame>
      <Table className="mini mt-2 min-w-[32rem] whitespace-nowrap text-xs" wrapperClassName={SCROLL_EDGES} scrollLabel={`Results by ${groupBy}`}>
        <TableHeader>
          <TableRow>
            <TableHead className="h-7 px-2 text-xs capitalize">{groupBy}</TableHead>
            <TableHead className="h-7 px-2 text-right text-xs">Reached</TableHead>
            <TableHead className="h-7 px-2 text-right text-xs">Accepted</TableHead>
            <TableHead className="h-7 px-2 text-right text-xs">Replied</TableHead>
            <TableHead className="h-7 px-2 text-right text-xs">Accept rate</TableHead>
            <TableHead className="h-7 px-2 text-right text-xs">Reply rate</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {groups.map((group) => (
            <TableRow key={group.key}>
              <TableCell className="px-2 py-1 font-medium">{displayKey(group, groupBy)}</TableCell>
              <TableCell className={cellClass(group.sent)}>{formatCount(group.sent)}</TableCell>
              <TableCell className={cellClass(group.accepted)}>{formatCount(group.accepted)}</TableCell>
              <TableCell className={cellClass(group.replied)}>{formatCount(group.replied)}</TableCell>
              <TableCell className={cellClass(group.acceptRate)}>{formatPercent(group.acceptRate)}</TableCell>
              <TableCell className={cellClass(group.replyRate)}>{formatPercent(group.replyRate)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}
