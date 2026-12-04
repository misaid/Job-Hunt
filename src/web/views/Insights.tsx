import { useDeferredValue } from 'react';
import { Briefcase, CalendarClock, Columns3, MessageCircle, Send, Trophy, UserCheck, Users, type LucideIcon } from 'lucide-react';
import Performance, { type PerformanceProps } from '@/views/Performance';
import { Panel } from '@/components/charts/chart-kit';
import { NumberTicker } from '@/components/NumberTicker';
import { formatCount, formatPercent } from '@/lib/format';
import { HEAT_CLASS, HEAT_LEVELS, heatLevel, rateTone, RATE_TONE_CLASS } from '@/lib/heat';

function Kpi({ id, label, icon: Icon, value, format, sub, hint, className = '' }: { id: string; label: string; icon: LucideIcon; value: number; format: (n: number) => string; sub?: string | undefined; hint?: string; className?: string }) {
  return (
    <div data-kpi={id} className={`surface-card card-pad flex flex-col rounded-2xl bg-surface max-md:p-3! ${className}`} {...(hint === undefined ? {} : { title: hint })}>
      <div className="flex items-center gap-2">
        <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent-ink">
          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
        <small className="text-xs font-bold text-ink-muted">{label}</small>
      </div>
      <b className={`mt-2 block text-2xl font-extrabold leading-tight tabular-nums max-md:mt-1 ${value === 0 ? 'text-ink-muted' : 'text-ink'}`}><NumberTicker value={value} format={format} /></b>
      {/* Always one line tall, so every tile in the row has the same height whether or not it has something to add. */}
      <span className="mt-0.5 block min-h-4 text-xs tabular-nums text-ink-muted">{sub ?? '\u00a0'}</span>
    </div>
  );
}

/** "2 of 13 invited" when the funnel's count reproduces the rate, so the basis is exact; otherwise only what the rate counted. */
function rateBasis(count: number, rate: number, denominator: number | undefined, word: string, fallback: string): string {
  if (denominator !== undefined && denominator > 0 && Math.round((count / denominator) * 100) === Math.round(rate)) return `${formatCount(count)} of ${formatCount(denominator)} ${word}`;
  return `${formatCount(count)} ${fallback}`;
}

/** Both Insights heatmaps share one grid and ramp: only the column labels and counted thing change. */
function Heatmap({ columns, rows, max, unit, empty }: {
  columns: readonly string[];
  rows: readonly { day: string; counts: number[] }[];
  max: number;
  unit: string;
  empty: string;
}) {
  if (max === 0) return <p className="empty text-sm text-ink-muted">{empty}</p>;
  const totals = columns.map((_, index) => rows.reduce((sum, row) => sum + (row.counts[index] ?? 0), 0));
  const totalMax = Math.max(0, ...totals);
  return (
    <>
      <div
        className="grid flex-1 gap-1 text-xs text-ink-muted"
        style={{
          gridTemplateColumns: `2.5rem repeat(${columns.length}, minmax(0, 1fr))`,
          gridTemplateRows: `auto repeat(${rows.length}, minmax(1.75rem, 1fr)) auto`,
        }}
      >
        <span />
        {columns.map((column) => <span key={column} className="text-center">{column}</span>)}
        {rows.map((row) => (
          <div key={row.day} className="contents">
            <span className="self-center">{row.day}</span>
            {row.counts.map((count, index) => {
              const level = heatLevel(count, max);
              return (
                <span
                  key={index}
                  role="img"
                  data-heat-level={level}
                  aria-label={`${row.day} ${columns[index]}: ${count} ${unit}`}
                  className={`flex min-h-7 items-center justify-center rounded-md text-[11px] font-bold ${HEAT_CLASS[level]}`}
                >
                  {count === 0 ? '' : count}
                </span>
              );
            })}
          </div>
        ))}
        <div className="contents">
          <span className="self-center">Total</span>
          {totals.map((total, index) => {
            const level = heatLevel(total, totalMax);
            return (
              <span
                key={index}
                role="img"
                data-heat-level={level}
                aria-label={`Total ${columns[index]}: ${total} ${unit}`}
                className={`flex min-h-7 items-center justify-center rounded-md text-[11px] font-bold ${HEAT_CLASS[level]}`}
              >
                {total}
              </span>
            );
          })}
        </div>
      </div>
      {/* The ramp is relative, so say what the ends mean instead of leaving five unlabelled shades. */}
      <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line pt-2 text-[11px] text-ink-muted">
        <span>Quiet</span>
        <span className="flex items-center gap-1">
          {HEAT_LEVELS.map((level) => (
            <span key={level} data-heat-swatch={level} aria-hidden="true" className={`h-2.5 w-5 rounded-sm ${HEAT_CLASS[level]}`} />
          ))}
        </span>
        <span>Busy</span>
      </div>
    </>
  );
}

/** The one number that asks something of you. The sentence beside it says what it counts, and the card carries the breakdown, so there is one place to look. */
function NeedYouKpi({ count, queued, rows }: { count: number; queued: number; rows: InsightsProps['payload']['attention'] }) {
  return (
    <div data-kpi="need-you" className="surface-card card-pad flex flex-col gap-4 rounded-2xl bg-surface max-md:col-span-2 md:col-span-5 md:flex-row md:items-center md:justify-between md:gap-8">
      <div className="flex flex-col items-start gap-3">
        <p className="flex items-baseline gap-2.5">
          <b className={`text-4xl font-extrabold tabular-nums ${count === 0 ? 'text-ink-muted' : 'text-ink'}`}><NumberTicker value={count} format={formatCount} /></b>
          <span className="text-base font-bold text-ink">{count === 1 ? "person is" : "people are"} waiting on you</span>
        </p>
        {count === 0 ? null : (
          <a href="#/outreach" className="link inline-flex min-h-10 items-center rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground">
            Open Outreach
          </a>
        )}
      </div>
      <section className="min-w-0 md:w-1/2 md:max-w-xl">
        <h3 className="card-sub mb-2">Needs attention</h3>
        {count === 0 ? <p className="empty text-sm text-ink-muted">Nothing needs you.</p> : (
          <ul className="grid gap-x-8 gap-y-1.5 text-sm md:grid-cols-2">
            {rows.map((row) => (
              <li key={row.rung} className="flex items-center justify-between gap-3">
                <span className="text-ink-muted">{row.label}</span>
                <span className={`min-w-6 rounded-full px-2 text-center text-xs font-bold tabular-nums ${row.count > 0 ? 'bg-surface-2 text-ink' : 'text-ink-muted'}`}>{row.count}</span>
              </li>
            ))}
          </ul>
        )}
        {queued > count ? <p className="mt-2 text-xs text-ink-muted">Lists overlap, so they add up to {formatCount(queued)}.</p> : null}
      </section>
    </div>
  );
}

export type InsightsProps = PerformanceProps;

/** Pipeline stages that are not applications yet; the Applications tile counts the rest. */
const NOT_APPLICATIONS: ReadonlySet<string> = new Set(['campaign_started']);

/** The headline numbers and the new panels, with the detailed charts underneath. */
export default function Insights(props: InsightsProps) {
  const { payload } = props;
  const { totals } = payload.groups;
  const inPipeline = payload.pipeline.reduce((sum, row) => sum + row.count, 0);
  const applications = payload.pipeline.filter((row) => !NOT_APPLICATIONS.has(row.stage));
  const applied = applications.reduce((sum, row) => sum + row.count, 0);
  const pastApplied = applications.filter((row) => row.stage !== 'applied').reduce((sum, row) => sum + row.count, 0);
  const needYou = payload.attentionPeople;
  const queued = payload.attention.reduce((sum, row) => sum + row.count, 0);
  const funnelCount = (key: string): number | undefined => payload.funnel.find((step) => step.key === key)?.count;
  const discovered = funnelCount('discovered') ?? 0;
  const maxPipeline = Math.max(1, ...payload.pipeline.map((row) => row.count));
  // The charts are below the numbers and cost the most to draw. False on the first pass, true in a later low-priority one,
  // so the tab switch paints the numbers first and the pill's animation is not held up by the charts.
  const showCharts = useDeferredValue(true, false);

  return (
    <div className="page-stack">
      <div className="enter-stagger grid grid-cols-2 gap-3 md:grid-cols-5">
        <NeedYouKpi count={needYou} queued={queued} rows={payload.attention} />
        <Kpi id="sent" label="People contacted" icon={Send} value={totals.sent} format={formatCount} sub={discovered > 0 ? `of ${formatCount(discovered)} found` : undefined} />
        <Kpi
          id="accepted" label="Accept rate" icon={UserCheck} value={totals.acceptRate} format={formatPercent}
          sub={rateBasis(totals.accepted, totals.acceptRate, funnelCount('invited'), 'invited', 'accepted')}
          hint="Accepted invites out of the people invited. The funnel counts everyone who ever accepted."
        />
        <Kpi
          id="replied" label="Reply rate" icon={MessageCircle} value={totals.replyRate} format={formatPercent}
          sub={rateBasis(totals.replied, totals.replyRate, funnelCount('messaged'), 'messaged', 'replied')}
          hint="Replies that came after a message was sent, out of the people messaged. The funnel counts everyone who ever replied."
        />
        <Kpi id="discovered" label="People found" icon={Users} value={discovered} format={formatCount} sub={discovered > 0 ? `${formatCount(Math.max(0, discovered - totals.sent))} not contacted` : undefined} />
        <Kpi id="applied" label="Applications" icon={Briefcase} value={applied} format={formatCount} sub={`${formatCount(pastApplied)} past applied`} className="max-md:col-span-2" />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Send-time heatmap" icon={CalendarClock} className="flex flex-col">
          <Heatmap columns={payload.heatmap.weeks} rows={payload.heatmap.rows} max={payload.heatmap.max} unit="sends" empty="No sends yet." />
        </Panel>
        <Panel title="Job heatmap" icon={Briefcase} className="flex flex-col">
          <Heatmap columns={payload.jobHeatmap.weeks} rows={payload.jobHeatmap.rows} max={payload.jobHeatmap.max} unit="applications" empty="No applications yet." />
        </Panel>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Job pipeline" icon={Columns3}>
          {inPipeline === 0 ? <p className="empty text-sm text-ink-muted">No applications yet. Add one on the Board.</p> : (
          <ul className="space-y-2">
            {payload.pipeline.map((row) => (
              <li key={row.stage} className="flex items-center gap-3 text-sm">
                {/* One accent for every bar: the label names the stage and the number is the content, so colour has nothing to add. */}
                <span className="w-28 text-ink-muted">{row.label}</span>
                <span className="h-2 flex-1 overflow-hidden rounded-full bg-surface-2">
                  <span className="grow-x block h-full w-full rounded-full bg-accent-ink" style={{ transform: `scaleX(${row.count / maxPipeline})` }} />
                </span>
                <b className={`w-6 text-right tabular-nums ${row.count === 0 ? 'text-ink-muted' : 'text-ink'}`}>{row.count}</b>
              </li>
            ))}
          </ul>
          )}
        </Panel>

        <Panel title="Campaign leaderboard" icon={Trophy}>
          {payload.leaderboard.length === 0 ? (
            <p className="empty text-sm text-ink-muted">No campaigns contacted.</p>
          ) : (
            <ol className="space-y-1.5 text-sm">
              {payload.leaderboard.map((row, index) => (
                <li key={row.campaignId} className="flex items-center gap-3 max-sm:gap-2">
                  <span className="w-5 text-ink-muted tabular-nums">{index + 1}</span>
                  <span className="min-w-0 flex-1 truncate max-sm:[&>b]:block max-sm:[&>span]:block max-sm:[&>span]:truncate"><b className="text-ink">{row.company}</b> <span className="text-ink-muted">{row.roleTitle}</span></span>
                  <span className="text-xs tabular-nums text-ink-muted">{row.replied}/{row.contacted} replied</span>
                  <b className={`w-12 text-right text-xs tabular-nums ${RATE_TONE_CLASS[rateTone(row.replied)]}`}>{formatPercent((row.replied / row.contacted) * 100)}</b>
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
