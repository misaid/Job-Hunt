import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FunnelChart } from '@/components/charts/FunnelChart';
import { GroupBars } from '@/components/charts/GroupBars';
import { PacingChart } from '@/components/charts/PacingChart';
import { RatesChart } from '@/components/charts/RatesChart';
import { ScoreHistogram } from '@/components/charts/ScoreHistogram';
import type { GroupBy } from '../../shared/analytics-contract';
import type { PerfPayload } from '../../shared/api-contract';

const GROUP_BY_OPTIONS: readonly GroupBy[] = ['variant', 'company', 'day'];

export interface PerformanceProps {
  payload: PerfPayload;
  groupBy: GroupBy;
  onGroupBy: (groupBy: GroupBy) => void;
}

/**
 * Every chart the old performance view had: the funnel, the rates over time,
 * the group-by bars, the score composition and the pacing against the caps.
 * An empty payload gets its own copy instead of a blank panel.
 */
export default function Performance({ payload, groupBy, onGroupBy }: PerformanceProps) {
  const { funnel, overTime, groups, scores, pacing } = payload;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        {GROUP_BY_OPTIONS.map((option) => (
          <Button
            key={option}
            type="button"
            variant={option === groupBy ? 'default' : 'ghost'}
            size="sm"
            className="link h-7 px-2 text-xs"
            data-group={option}
            onClick={() => onGroupBy(option)}
          >
            by {option}
          </Button>
        ))}
      </div>

      <Card>
        <CardHeader className="p-3 pb-1">
          <CardTitle className="text-sm">Funnel</CardTitle>
        </CardHeader>
        <CardContent className="p-3 pt-1">
          {funnel.length === 0 ? (
            <p className="empty text-xs text-muted-foreground">No funnel yet.</p>
          ) : (
            <FunnelChart steps={funnel} />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="p-3 pb-1">
          <CardTitle className="text-sm">Rates over time</CardTitle>
        </CardHeader>
        <CardContent className="p-3 pt-1">
          {overTime.length === 0 ? (
            <p className="empty text-xs text-muted-foreground">
              No sends yet. Rates appear after the first connection request or message.
            </p>
          ) : (
            <RatesChart points={overTime} />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="p-3 pb-1">
          <CardTitle className="text-sm">By {groupBy}</CardTitle>
        </CardHeader>
        <CardContent className="p-3 pt-1">
          {groups.groups.length === 0 ? (
            <p className="empty text-xs text-muted-foreground">
              No variants yet. Save one from your AI client with save_variant.
            </p>
          ) : (
            <GroupBars groupBy={groupBy} groups={groups.groups} />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="p-3 pb-1">
          <CardTitle className="text-sm">Target score composition</CardTitle>
        </CardHeader>
        <CardContent className="p-3 pt-1">
          {scores.buckets.length === 0 ? (
            <p className="empty text-xs text-muted-foreground">
              No scored targets yet. Search for people in a campaign first.
            </p>
          ) : (
            <>
              <ScoreHistogram buckets={scores.buckets} />
              <p className="note text-xs text-muted-foreground">
                Each bar is a score bucket; colours split the score into its parts.
              </p>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="p-3 pb-1">
          <CardTitle className="text-sm">Pacing against caps</CardTitle>
        </CardHeader>
        <CardContent className="p-3 pt-1">
          {pacing.rows.length === 0 ? (
            <p className="empty text-xs text-muted-foreground">No pacing caps set.</p>
          ) : (
            <PacingChart rows={pacing.rows} />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
