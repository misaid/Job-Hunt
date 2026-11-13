import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { RateGroup } from '../../../shared/analytics-contract';
import type { GroupBy } from '../../../shared/analytics-contract';
import { formatCount, formatPercent } from '@/lib/format';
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
  if (group.label) return group.label;
  return groupBy === 'variant' && group.key === 'none' ? 'untagged' : group.key;
}

/** The table below the chart carries the full name; the axis only has room for a few characters. */
function axisKey(group: RateGroup, groupBy: GroupBy): string {
  const label = displayKey(group, groupBy);
  return label.length > 14 ? `${label.slice(0, 13)}…` : label;
}

export function GroupBars({ groupBy, groups }: GroupBarsProps) {
  const data = groups.map((group) => ({ name: axisKey(group, groupBy), value: group.acceptRate }));
  return (
    <>
      <ChartFrame
        id="groups"
        caption={`Accept rate by ${groupBy}`}
        summary={groups.map((group) => `${displayKey(group, groupBy)} ${formatPercent(group.acceptRate)}`).join(' · ')}
        height={190}
      >
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 12, right: 12, bottom: 24, left: 0 }}>
            <XAxis dataKey="name" tick={AXIS_TICK} interval={0} />
            <YAxis domain={[0, 100]} tick={AXIS_TICK} width={36} />
            <Tooltip formatter={(value) => formatPercent(Number(value))} />
            <Bar dataKey="value" fill={SERIES_COLOR} radius={[2, 2, 0, 0]} maxBarSize={40} />
          </BarChart>
        </ResponsiveContainer>
      </ChartFrame>
      <Table className="mini mt-2 text-xs" scrollLabel={`Results by ${groupBy}`}>
        <TableHeader>
          <TableRow>
            <TableHead className="h-7 px-2 text-xs capitalize">{groupBy}</TableHead>
            <TableHead className="h-7 px-2 text-right text-xs">Reached</TableHead>
            <TableHead className="h-7 px-2 text-right text-xs">Accepted</TableHead>
            <TableHead className="h-7 px-2 text-right text-xs">Replied</TableHead>
            <TableHead className="h-7 px-2 text-right text-xs">Accept rate</TableHead>
            <TableHead className="h-7 px-2 text-right text-xs">Reply rate</TableHead>
            <TableHead className="h-7 px-2 text-right text-xs">confidence</TableHead>
            <TableHead className="h-7 px-2 text-right text-xs">sentiment</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {groups.map((group) => (
            <TableRow key={group.key}>
              <TableCell className="px-2 py-1 font-medium">{displayKey(group, groupBy)}</TableCell>
              <TableCell className="px-2 py-1 text-right tabular-nums">{formatCount(group.sent)}</TableCell>
              <TableCell className="px-2 py-1 text-right tabular-nums">{formatCount(group.accepted)}</TableCell>
              <TableCell className="px-2 py-1 text-right tabular-nums">{formatCount(group.replied)}</TableCell>
              <TableCell className="px-2 py-1 text-right tabular-nums">{formatPercent(group.acceptRate)}</TableCell>
              <TableCell className="px-2 py-1 text-right tabular-nums">{formatPercent(group.replyRate)}</TableCell>
              <TableCell className="px-2 py-1 text-right tabular-nums">{group.confidence}</TableCell>
              <TableCell className="px-2 py-1 text-right tabular-nums">
                <span title={`${group.positive} positive, ${group.neutral} neutral, ${group.negative} negative`}>
                  {[[group.positive, 'positive'], [group.neutral, 'neutral'], [group.negative, 'negative']].filter(([count]) => count !== 0).map(([count, word]) => `${count} ${word}`).join(', ') || '—'}
                </span>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}
