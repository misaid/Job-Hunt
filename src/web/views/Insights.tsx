import { useDeferredValue, type ReactNode } from 'react';
import Performance, { type PerformanceProps } from '@/views/Performance';
import { NumberTicker } from '@/components/NumberTicker';
import { formatCount, formatPercent } from '@/lib/format';
import { HEAT_CLASS, heatLevel } from '@/lib/heat';

function Panel({ title, children, className = '' }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={`min-w-0 rounded-2xl bg-surface p-4 ${className}`}>
      <h3 className="mb-3 text-base font-extrabold text-ink">{title}</h3>
      {children}
    </section>
  );
}

function Kpi({ id, label, value, format, sub, className = '' }: { id: string; label: string; value: number; format: (n: number) => string; sub?: string; className?: string }) {
  return (
    <div data-kpi={id} className={`rounded-2xl bg-surface p-3.5 ${className}`}>
      <small className="text-xs font-bold text-ink-muted">{label}</small>
      <b className="block text-2xl font-extrabold tabular-nums text-ink md:text-3xl"><NumberTicker value={value} format={format} /></b>
      {sub === undefined ? null : <span className="text-xs text-ink-muted">{sub}</span>}
    </div>
  );
}

/** The one number that asks something of you: large, with a light around its edge while anything is waiting. It carries the breakdown, so there is one place to look. */
function NeedYouKpi({ count, queued, rows }: { count: number; queued: number; rows: InsightsProps['payload']['attention'] }) {
  return (
    <div data-kpi="need-you" className={`hero-glow flex flex-col gap-5 rounded-2xl bg-surface p-4 max-md:col-span-2 md:col-span-2 md:row-span-2 md:flex-row md:justify-between md:gap-8 md:p-6 ${count > 0 ? 'beam' : ''}`}>
      <div className="flex flex-col justify-between">
        <div>
          <small className="text-xs font-bold text-ink-muted">Need you</small>
          <b className="mt-1 block text-5xl font-extrabold tabular-nums text-ink md:text-7xl"><NumberTicker value={count} format={formatCount} /></b>
          <span className="mt-1 block text-sm text-ink-muted">{count === 1 ? "person is" : "people are"} waiting on you</span>
        </div>
        {count === 0 ? null : (
          <a href="#/outreach" className="link mt-4 inline-flex min-h-10 items-center self-start rounded-xl bg-violet px-4 text-sm font-bold text-on-violet">
            Open Outreach
          </a>
        )}
      </div>
      <section className="min-w-0 md:w-[55%] md:max-w-sm md:self-center">
        <h3 className="mb-2 text-base font-extrabold text-ink">Needs attention</h3>
        {count === 0 ? <p className="empty text-sm text-ink-muted">Nothing needs you right now.</p> : (
          <ul className="space-y-1.5 text-sm">
            {rows.map((row) => (
              <li key={row.rung} className="flex items-center justify-between">
                <span className="text-ink-muted">{row.label}</span>
                <span className={`rounded-full px-2 text-xs font-bold ${row.count > 0 ? 'bg-coral-soft text-coral-ink' : 'bg-surface-2 text-ink-muted'}`}>{row.count}</span>
              </li>
            ))}
          </ul>
        )}
        {queued > count ? <p className="mt-2 text-xs text-ink-muted">One person can be in more than one list, so these add up to {formatCount(queued)}.</p> : null}
      </section>
    </div>
  );
}

export type InsightsProps = PerformanceProps;

/** The headline numbers and the new panels, with the detailed charts underneath. */
export default function Insights(props: InsightsProps) {
  const { payload } = props;
  const { totals } = payload.groups;
  const applied = payload.pipeline.reduce((sum, row) => sum + row.count, 0);
  const needYou = payload.attentionPeople;
  const queued = payload.attention.reduce((sum, row) => sum + row.count, 0);
  const discovered = payload.funnel.find((step) => step.key === 'discovered')?.count ?? 0;
  const maxPipeline = Math.max(1, ...payload.pipeline.map((row) => row.count));
  // The charts are below the numbers and cost the most to draw. False on the first pass, true in a later low-priority one,
  // so the tab switch paints the numbers first and the pill's animation is not held up by the charts.
  const showCharts = useDeferredValue(true, false);

  return (
    <div className="space-y-4">
      <div className="enter-stagger grid grid-cols-2 gap-3 md:grid-cols-3">
        <NeedYouKpi count={needYou} queued={queued} rows={payload.attention} />
        <Kpi id="sent" label="People contacted" value={totals.sent} format={formatCount} sub="first invite or message" />
        <Kpi id="accepted" label="Accept rate" value={totals.acceptRate} format={formatPercent} sub={`${formatCount(totals.accepted)} accepted`} />
        <Kpi id="replied" label="Reply rate" value={totals.replyRate} format={formatPercent} sub={`${formatCount(totals.replied)} replied`} />
        <Kpi id="discovered" label="People found" value={discovered} format={formatCount} />
        <Kpi id="applied" label="Applications" value={applied} format={formatCount} className="max-md:col-span-2" />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Send-time heatmap">
          {payload.heatmap.max === 0 ? (
            <p className="empty text-sm text-ink-muted">No sends yet. Once you send, this shows when in the week they went out.</p>
          ) : (
          <div className="grid grid-cols-[2.5rem_repeat(4,minmax(0,1fr))] gap-1 text-xs text-ink-muted">
            <span />
            {payload.heatmap.dayparts.map((part) => <span key={part} className="text-center">{part}</span>)}
            {payload.heatmap.rows.map((row) => (
              <div key={row.day} className="contents">
                <span className="self-center">{row.day}</span>
                {row.counts.map((count, index) => (
                  <span
                    key={index}
                    role="img"
                    aria-label={`${row.day} ${payload.heatmap.dayparts[index]}: ${count} sends`}
                    className={`flex h-7 items-center justify-center rounded-md text-[11px] font-bold ${HEAT_CLASS[heatLevel(count, payload.heatmap.max)]}`}
                  >
                    {count === 0 ? '' : count}
                  </span>
                ))}
              </div>
            ))}
          </div>
          )}
        </Panel>

        <Panel title="Job pipeline">
          {applied === 0 ? <p className="empty text-sm text-ink-muted">No applications yet. Add one on the Board and it shows up here.</p> : (
          <ul className="space-y-2">
            {payload.pipeline.map((row) => (
              <li key={row.stage} className="flex items-center gap-3 text-sm">
                <span className="w-28 text-ink-muted">{row.label}</span>
                <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                  <span className="grow-x block h-full w-full rounded-full bg-violet" style={{ transform: `scaleX(${row.count / maxPipeline})` }} />
                </span>
                <b className="w-6 text-right tabular-nums text-ink">{row.count}</b>
              </li>
            ))}
          </ul>
          )}
        </Panel>

        <Panel title="Campaign leaderboard" className="lg:col-span-2">
          {payload.leaderboard.length === 0 ? (
            <p className="empty text-sm text-ink-muted">No campaign has been contacted yet.</p>
          ) : (
            <ol className="space-y-1.5 text-sm">
              {payload.leaderboard.map((row, index) => (
                <li key={row.campaignId} className="flex items-center gap-3">
                  <span className="w-5 text-ink-muted">{index + 1}</span>
                  <span className="min-w-0 flex-1 truncate"><b className="text-ink">{row.company}</b> <span className="text-ink-muted">{row.roleTitle}</span></span>
                  <span className="text-xs text-ink-muted">{row.replied}/{row.contacted} replied</span>
                  <b className="w-10 text-right tabular-nums text-ink">{formatPercent((row.replied / row.contacted) * 100)}</b>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>

      {showCharts ? <Performance {...props} /> : <div className="min-h-96" aria-hidden="true" />}
    </div>
  );
}
