import { BarChart3, Gauge, Hourglass, LineChart, Target, TrendingUp } from 'lucide-react';
import { Segmented } from '@/components/Segmented';
import { DurationHistogram } from '@/components/charts/DurationHistogram';
import { FunnelChart } from '@/components/charts/FunnelChart';
import { GroupBars } from '@/components/charts/GroupBars';
import { PacingChart } from '@/components/charts/PacingChart';
import { Panel } from '@/components/charts/chart-kit';
import { RatesChart } from '@/components/charts/RatesChart';
import { ScoreHistogram } from '@/components/charts/ScoreHistogram';
import type { GroupBy } from '../../shared/analytics-contract';
import type { PerfPayload } from '../../shared/api-contract';

const GROUP_BY_OPTIONS = [['variant', 'Variant'], ['company', 'Company'], ['day', 'Day']] as const satisfies readonly (readonly [GroupBy, string])[];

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
      <Panel title="Funnel" icon={Target}>
        {funnel.length === 0 ? (
          <p className="empty text-xs text-muted-foreground">No funnel yet.</p>
        ) : (
          <FunnelChart steps={funnel} />
        )}
      </Panel>

      <Panel title="Rates over time" icon={LineChart}>
        {overTime.length === 0 ? (
          <p className="empty text-xs text-muted-foreground">No sends yet.</p>
        ) : (
          <RatesChart points={overTime} />
        )}
      </Panel>

      <Panel title={`By ${shown}`} icon={BarChart3}>
        <div className="mb-3">
          <Segmented<GroupBy> label="Group the results by" value={groupBy} onChange={onGroupBy} options={GROUP_BY_OPTIONS} />
        </div>
        {groups.groups.length === 0 ? (
          <p className="empty text-xs text-muted-foreground">
            {shown === 'variant'
              ? 'No sends tagged to a variant. Pass a variantId when preparing.'
              : `No sends by ${shown}.`}
          </p>
        ) : (
          <GroupBars groupBy={shown} groups={groups.groups} />
        )}
      </Panel>

      <Panel title="Target score composition" icon={TrendingUp}>
        {scores.buckets.length === 0 ? (
          <p className="empty text-xs text-muted-foreground">
            No scored targets yet. Search for people in a campaign.
          </p>
        ) : (
          <ScoreHistogram buckets={scores.buckets} />
        )}
      </Panel>

      <Panel title="Pacing against caps" icon={Gauge}>
        {pacing.rows.length === 0 ? (
          <p className="empty text-xs text-muted-foreground">No pacing caps set.</p>
        ) : (
          <PacingChart rows={pacing.rows} />
        )}
      </Panel>

      <Panel title="Time to accept" icon={Hourglass}>
        {timeToAccept.buckets.length === 0 ? (
          <p className="empty text-xs text-muted-foreground">No accepted connections yet.</p>
        ) : (
          <DurationHistogram id="time-to-accept" caption="Days from connection request to acceptance" buckets={timeToAccept.buckets} />
        )}
      </Panel>

      <Panel title="Time to reply" icon={Hourglass}>
        {timeToReply.buckets.length === 0 ? (
          <p className="empty text-xs text-muted-foreground">No logged replies yet.</p>
        ) : (
          <DurationHistogram id="time-to-reply" caption="Days from message to logged reply" buckets={timeToReply.buckets} />
        )}
      </Panel>
    </div>
  );
}
