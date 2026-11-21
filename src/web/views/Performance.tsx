import { BarChart3, Building2, Calendar, Filter, Gauge, Hourglass, LineChart, Target, TrendingUp } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { DurationHistogram } from '@/components/charts/DurationHistogram';
import { FunnelChart } from '@/components/charts/FunnelChart';
import { GroupBars } from '@/components/charts/GroupBars';
import { PacingChart } from '@/components/charts/PacingChart';
import { RatesChart } from '@/components/charts/RatesChart';
import { ScoreHistogram } from '@/components/charts/ScoreHistogram';
import { cn } from '@/lib/utils';
import type { GroupBy } from '../../shared/analytics-contract';
import type { PerfPayload } from '../../shared/api-contract';

const GROUP_BY_OPTIONS: readonly GroupBy[] = ['variant', 'company', 'day'];
const GROUP_BY_ICONS: Record<GroupBy, typeof Filter> = { variant: Filter, company: Building2, day: Calendar };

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
  const { funnel, overTime, groups, scores, pacing, timeToAccept, timeToReply } = payload;
  // The buttons show what was asked for (`groupBy`); everything drawn from the payload says what it actually holds,
  // which differs while a newly chosen grouping is still loading.
  const shown = groups.groupBy;

  return (
    <div className="space-y-3">
      <Card className="shadow-sm">
        <CardHeader className="p-3.5 pb-1">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Target className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Funnel
          </CardTitle>
        </CardHeader>
        <CardContent className="p-3.5 pt-1">
          {funnel.length === 0 ? (
            <p className="empty text-xs text-muted-foreground">No funnel yet.</p>
          ) : (
            <FunnelChart steps={funnel} />
          )}
        </CardContent>
      </Card>

      <Card className="shadow-sm">
        <CardHeader className="p-3.5 pb-1">
          <CardTitle className="flex items-center gap-2 text-sm">
            <LineChart className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Rates over time
          </CardTitle>
        </CardHeader>
        <CardContent className="p-3.5 pt-1">
          {overTime.length === 0 ? (
            <p className="empty text-xs text-muted-foreground">
              No sends yet. Rates appear after the first connection request or message.
            </p>
          ) : (
            <>
              <RatesChart points={overTime} />
              <p className="note text-xs text-muted-foreground">
                Each point is the rate for sends made in that bucket, not a running total;
                the most recent bucket may still be incomplete.
              </p>
            </>
          )}
        </CardContent>
      </Card>

      <Card className="shadow-sm">
        <CardHeader className="p-3.5 pb-1">
          <CardTitle className="flex items-center gap-2 text-sm">
            <BarChart3 className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            By {shown}
          </CardTitle>
        </CardHeader>
        <CardContent className="p-3.5 pt-1">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-ink-muted">Group by</span>
            <div role="group" aria-label="Group the results by" className="inline-flex flex-wrap rounded-xl bg-surface-2 p-0.5">
              {GROUP_BY_OPTIONS.map((option) => {
                const Icon = GROUP_BY_ICONS[option];
                return (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={option === groupBy}
                    data-group={option}
                    className={cn('link inline-flex h-7 items-center gap-1.5 rounded-[10px] px-2.5 text-xs font-bold pointer-coarse:h-10 pointer-coarse:px-3', option === groupBy ? 'bg-violet-soft text-violet-ink shadow-sm' : 'text-ink-muted hover:text-ink')}
                    onClick={() => onGroupBy(option)}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    by {option}
                  </button>
                );
              })}
            </div>
          </div>
          {groups.groups.length === 0 ? (
            <p className="empty text-xs text-muted-foreground">
              {shown === 'variant'
                ? 'No sends tagged to a variant yet. Pass a variantId when preparing a message.'
                : `No sends grouped by ${shown} yet.`}
            </p>
          ) : (
            <>
              <GroupBars groupBy={shown} groups={groups.groups} />
              <p className="note mt-2 text-xs text-muted-foreground">
                Accept rate is accepted ÷ invited; reply rate is replied ÷ messaged, not ÷ everyone reached.
              </p>
              {shown === 'variant' && groups.groups.some((group) => group.key === 'none') ? (
                <p className="note mt-2 text-xs text-muted-foreground">
                  Some sends recorded no variant, so their results are grouped as untagged.
                  Pass a variantId when preparing a message to attribute future sends.
                </p>
              ) : null}
            </>
          )}
        </CardContent>
      </Card>

      <Card className="shadow-sm">
        <CardHeader className="p-3.5 pb-1">
          <CardTitle className="flex items-center gap-2 text-sm">
            <TrendingUp className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Target score composition
          </CardTitle>
        </CardHeader>
        <CardContent className="p-3.5 pt-1">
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

      <Card className="shadow-sm">
        <CardHeader className="p-3.5 pb-1">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Gauge className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Pacing against caps
          </CardTitle>
        </CardHeader>
        <CardContent className="p-3.5 pt-1">
          {pacing.rows.length === 0 ? (
            <p className="empty text-xs text-muted-foreground">No pacing caps set.</p>
          ) : (
            <PacingChart rows={pacing.rows} />
          )}
        </CardContent>
      </Card>

      <Card className="shadow-sm">
        <CardHeader className="p-3.5 pb-1">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Hourglass className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Time to accept
          </CardTitle>
        </CardHeader>
        <CardContent className="p-3.5 pt-1">
          {timeToAccept.buckets.length === 0 ? (
            <p className="empty text-xs text-muted-foreground">No accepted connections yet.</p>
          ) : (
            <DurationHistogram id="time-to-accept" caption="Days from connection request to acceptance" buckets={timeToAccept.buckets} />
          )}
        </CardContent>
      </Card>

      <Card className="shadow-sm">
        <CardHeader className="p-3.5 pb-1">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Hourglass className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Time to reply
          </CardTitle>
        </CardHeader>
        <CardContent className="p-3.5 pt-1">
          {timeToReply.buckets.length === 0 ? (
            <p className="empty text-xs text-muted-foreground">No logged replies yet.</p>
          ) : (
            <DurationHistogram id="time-to-reply" caption="Days from message to logged reply" buckets={timeToReply.buckets} />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
