import { useDeferredValue, type ReactNode } from 'react';
import { Briefcase, CalendarClock, Columns3, MessageCircle, Send, Trophy, UserCheck, Users, type LucideIcon } from 'lucide-react';
import Performance, { type PerformanceProps } from '@/views/Performance';
import { NumberTicker } from '@/components/NumberTicker';
import { formatCount, formatPercent } from '@/lib/format';
import { STAGE_COLOR } from '@/lib/board';
import { HEAT_CLASS, heatLevel, rateTone, RATE_TONE_CLASS } from '@/lib/heat';

/** A card with the app's one surface and the one heading style (icon, then title) the charts below use too. */
function Panel({ title, icon: Icon, children, className = '' }: { title: string; icon: LucideIcon; children: ReactNode; className?: string }) {
  return (
    <section className={`surface-card min-w-0 rounded-2xl bg-surface p-3.5 ${className}`}>
      <h3 className="mb-3 flex items-center gap-2 text-sm font-extrabold leading-none tracking-tight text-ink">
        <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        {title}
      </h3>
      {children}
    </section>
  );
}

/** Each tile's icon sits in a tint of one palette hue; the pair is the tone's own soft and ink tokens, so tile and icon always agree. */
const TILE_TONE = {
  violet: 'bg-violet-soft text-violet-ink',
  mint: 'bg-mint-soft text-mint-ink',
  sky: 'bg-sky-soft text-sky-ink',
  sun: 'bg-sun-soft text-sun-ink',
} as const;

function Kpi({ id, label, icon: Icon, tone, value, format, sub, className = '' }: { id: string; label: string; icon: LucideIcon; tone: keyof typeof TILE_TONE; value: number; format: (n: number) => string; sub?: string; className?: string }) {
  return (
    <div data-kpi={id} className={`surface-card flex flex-col rounded-2xl bg-surface p-3.5 ${className}`}>
      <div className="flex items-center gap-2">
        <span aria-hidden="true" className={`tone-tile ${TILE_TONE[tone]}`}><Icon /></span>
        <small className="text-xs font-bold text-ink-muted">{label}</small>
      </div>
      <b className="mt-2 block text-2xl font-extrabold leading-tight tabular-nums text-ink md:text-3xl"><NumberTicker value={value} format={format} /></b>
      {sub === undefined ? null : <span className="text-xs tabular-nums text-ink-muted">{sub}</span>}
    </div>
  );
}

/** The one number that asks something of you: large, with a light around its edge while anything is waiting. It carries the breakdown, so there is one place to look. */
function NeedYouKpi({ count, queued, rows }: { count: number; queued: number; rows: InsightsProps['payload']['attention'] }) {
  return (
    <div data-kpi="need-you" className={`hero-glow surface-card flex flex-col gap-5 rounded-2xl bg-surface p-4 max-md:col-span-2 md:col-span-2 md:row-span-2 md:flex-row md:justify-between md:gap-8 md:p-6 ${count > 0 ? 'beam' : ''}`}>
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
                <span className={`min-w-6 rounded-full px-2 text-center text-xs font-bold tabular-nums ${row.count > 0 ? 'bg-coral-soft text-coral-ink' : 'bg-surface-2 text-ink-muted'}`}>{row.count}</span>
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
        <Kpi id="sent" label="People contacted" icon={Send} tone="violet" value={totals.sent} format={formatCount} sub="first invite or message" />
        <Kpi id="accepted" label="Accept rate" icon={UserCheck} tone="mint" value={totals.acceptRate} format={formatPercent} sub={`${formatCount(totals.accepted)} accepted`} />
        <Kpi id="replied" label="Reply rate" icon={MessageCircle} tone="sky" value={totals.replyRate} format={formatPercent} sub={`${formatCount(totals.replied)} replied`} />
        <Kpi id="discovered" label="People found" icon={Users} tone="sun" value={discovered} format={formatCount} />
        <Kpi id="applied" label="Applications" icon={Briefcase} tone="violet" value={applied} format={formatCount} className="max-md:col-span-2" />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Send-time heatmap" icon={CalendarClock}>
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

        <Panel title="Job pipeline" icon={Columns3}>
          {applied === 0 ? <p className="empty text-sm text-ink-muted">No applications yet. Add one on the Board and it shows up here.</p> : (
          <ul className="space-y-2">
            {payload.pipeline.map((row) => (
              <li key={row.stage} className="flex items-center gap-3 text-sm">
                {/* The dot and the bar are the stage's lane colour on the Board, so a stage is one colour wherever it shows up. */}
                <span className="flex w-28 items-center gap-2 text-ink-muted">
                  <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: STAGE_COLOR[row.stage] }} />
                  {row.label}
                </span>
                <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-surface-2 shadow-[inset_0_0_0_1px_var(--jh-line)]">
                  <span className="grow-x block h-full w-full rounded-full" style={{ transform: `scaleX(${row.count / maxPipeline})`, backgroundColor: STAGE_COLOR[row.stage] }} />
                </span>
                <b className="w-6 text-right tabular-nums text-ink">{row.count}</b>
              </li>
            ))}
          </ul>
          )}
        </Panel>

        <Panel title="Campaign leaderboard" icon={Trophy} className="lg:col-span-2">
          {payload.leaderboard.length === 0 ? (
            <p className="empty text-sm text-ink-muted">No campaign has been contacted yet.</p>
          ) : (
            <ol className="space-y-1.5 text-sm">
              {payload.leaderboard.map((row, index) => (
                <li key={row.campaignId} className="flex items-center gap-3">
                  <span className="w-5 text-ink-muted tabular-nums">{index + 1}</span>
                  <span className="min-w-0 flex-1 truncate"><b className="text-ink">{row.company}</b> <span className="text-ink-muted">{row.roleTitle}</span></span>
                  <span className="text-xs text-ink-muted">{row.replied}/{row.contacted} replied</span>
                  <b className={`w-12 rounded-full px-2 py-0.5 text-center text-xs tabular-nums ${RATE_TONE_CLASS[rateTone(row.replied)]}`}>{formatPercent((row.replied / row.contacted) * 100)}</b>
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
