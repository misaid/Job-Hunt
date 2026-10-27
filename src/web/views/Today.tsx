import type { ReactNode } from 'react';
import {
  Activity, Briefcase, CheckCircle2, ChevronRight, Clock3, MessageSquareReply, Percent,
  PenLine, Star, UserCheck, Users,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Chip } from '@/components/Chip';
import { FunnelList } from '@/components/FunnelList';
import { Media } from '@/components/Media';
import { PacingBar } from '@/components/PacingBar';
import { RungSection } from '@/components/RungSection';
import { TabLink } from '@/components/TabLink';
import { formatAge, formatCount, formatPercent } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { ClearableRung, RungEntry, RungGroup, RungKey } from '../../shared/analytics-contract';
import type { SummaryPayload } from '../../shared/api-contract';
export type { ClearableRung } from '../../shared/analytics-contract';

const RUNG_ICONS: Record<RungKey, ReactNode> = {
  accepted_not_messaged: <UserCheck className="h-full w-full" />,
  replied_awaiting: <MessageSquareReply className="h-full w-full" />,
  drafted_unsent: <PenLine className="h-full w-full" />,
  new_jobs: <Briefcase className="h-full w-full" />,
  high_score_uncontacted: <Star className="h-full w-full" />,
  followups_due: <Clock3 className="h-full w-full" />,
};

export type Tab = 'today' | 'performance' | 'campaigns' | 'jobs' | 'applied' | 'people' | 'variants' | 'settings';

/** How many new-job cards the Today ladder shows before pointing at the Jobs tab. */
export const NEW_JOBS_SHOWN = 6;

/** How many high-scoring people the Today ladder shows before pointing at People. */
export const HIGH_SCORE_SHOWN = 6;

/** Rungs whose populated state is a to-do, so they get the accent edge. */
export const URGENT_RUNGS: ReadonlySet<string> = new Set(['accepted_not_messaged', 'replied_awaiting']);

/** Rungs the dashboard can clear — the to-dos plus stale drafts. */
export const CLEARABLE_RUNGS: ReadonlySet<string> = new Set(['accepted_not_messaged', 'replied_awaiting', 'drafted_unsent']);

const EMPTY_BY_RUNG: Record<string, string> = {
  accepted_not_messaged: 'No one yet. Check accepted connections after your next batch of invites.',
  replied_awaiting: 'No replies waiting on you.',
  drafted_unsent: 'Nothing drafted and left unsent.',
  new_jobs: 'Nothing here yet. Run a job search from your AI client.',
  high_score_uncontacted: 'No uncontacted high scorers. Search for people in a campaign to fill this.',
  followups_due: 'No follow-ups due. Follow-ups appear after the window set in Settings.',
};

export interface TodayProps {
  payload: SummaryPayload;
  onNavigate: (tab: Tab) => void;
  /** Opens one person's detail view. */
  onOpenPerson?: (personId: string) => void;
  /** Opens the campaign that produced an entry. */
  onOpenCampaign?: (campaignId: string) => void;
  /** Falls back to the Jobs tab when a posting has no campaign. */
  onOpenJob?: (jobId: string) => void;
  /** Opens People scoped to these people — the high-score rung's own list. */
  onShowPeople?: (personIds: readonly string[]) => void;
  /** Clears an urgent rung via the dashboard's write endpoint. */
  onClearRung?: (rung: ClearableRung) => void;
  /** Which rung, if any, is mid-clear; its button stays disabled. */
  clearing?: ClearableRung | null;
  /** Pins the clock, so an age in the markup is reproducible. */
  now?: Date;
}

export default function Today({
  payload, onNavigate, onOpenPerson, onOpenCampaign, onOpenJob, onShowPeople, onClearRung, clearing = null, now,
}: TodayProps) {
  const { counts, rungs, funnel, pacing } = payload;
  const at = now ?? new Date(payload.generatedAt);

  const stats = [
    { label: 'sends', value: counts.sent, text: formatCount(counts.sent), icon: <Activity />, title: 'Delivered invites and messages' },
    { label: 'reached', value: counts.reached, text: formatCount(counts.reached), icon: <Users />, title: 'Distinct people with a delivered send' },
    { label: 'accepted', value: counts.accepted, text: formatCount(counts.accepted), icon: <UserCheck />, title: `${counts.accepted}/${counts.invited} invited` },
    { label: 'replied', value: counts.replied, text: formatCount(counts.replied), icon: <MessageSquareReply />, title: `${counts.replied}/${counts.messaged} messaged` },
    { label: 'accept rate', value: counts.acceptRate, text: formatPercent(counts.acceptRate), icon: <Percent />, title: `${counts.accepted}/${counts.invited} invited` },
    { label: 'reply rate', value: counts.replyRate, text: formatPercent(counts.replyRate), icon: <Percent />, title: `${counts.replied}/${counts.messaged} messaged` },
    { label: 'jobs new', value: counts.jobsNew, text: formatCount(counts.jobsNew), icon: <Briefcase />, title: 'Postings never triaged' },
    { label: 'pending approvals', value: counts.pendingApprovals, text: formatCount(counts.pendingApprovals), icon: <Clock3 />, title: 'Approvals that have not expired' },
  ];

  return (
    <div className="space-y-3">
      <div className="top-strip flex flex-wrap items-center gap-1.5 rounded-xl border bg-card p-2.5 shadow-sm">
        {stats.map((stat) => (
          <Chip
            key={stat.label}
            icon={stat.icon}
            label={`${stat.text} ${stat.label}`}
            kind={stat.value > 0 ? 'stat' : 'stat muted'}
            title={stat.title}
          />
        ))}
      </div>

      <div className="ladder space-y-2.5">
        {rungs.groups.map((group) => (
          <RungSection
            key={group.rung}
            rung={group.rung}
            heading={group.label}
            count={group.entries.length}
            icon={RUNG_ICONS[group.rung]}
            tone={URGENT_RUNGS.has(group.rung) ? 'urgent' : 'normal'}
            empty={group.entries.length === 0 ? EMPTY_BY_RUNG[group.rung] ?? 'Nothing here yet.' : undefined}
            action={
              onClearRung !== undefined && CLEARABLE_RUNGS.has(group.rung) && group.entries.length > 0 ? (
                <button
                  type="button"
                  data-clear-rung={group.rung}
                  disabled={clearing === group.rung}
                  onClick={() => onClearRung(group.rung as ClearableRung)}
                  className="clear-rung rounded-full border border-input bg-background px-2 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground disabled:opacity-50"
                >
                  {clearing === group.rung ? 'clearing…' : 'clear'}
                </button>
              ) : undefined
            }
          >
            <RungBody
              group={group}
              at={at}
              onNavigate={onNavigate}
              onOpenPerson={onOpenPerson}
              onOpenCampaign={onOpenCampaign}
              onOpenJob={onOpenJob}
              onShowPeople={onShowPeople}
            />
          </RungSection>
        ))}
      </div>

      <Card className="shadow-sm">
        <CardContent className="p-3.5">
          <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
            <CheckCircle2 className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Funnel
          </h2>
          <FunnelList steps={funnel.steps} />
        </CardContent>
      </Card>

      <Card className="shadow-sm">
        <CardContent className="p-3.5">
          <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
            <Clock3 className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Pacing today
          </h2>
          <PacingBar rows={pacing.rows} />
        </CardContent>
      </Card>
    </div>
  );
}

interface RungBodyProps {
  group: RungGroup;
  at: Date;
  onNavigate: (tab: Tab) => void;
  onOpenPerson?: (personId: string) => void;
  onOpenCampaign?: (campaignId: string) => void;
  onOpenJob?: (jobId: string) => void;
  onShowPeople?: (personIds: readonly string[]) => void;
}

function RungBody({ group, at, onNavigate, onOpenPerson, onOpenCampaign, onOpenJob, onShowPeople }: RungBodyProps) {
  if (group.entries.length === 0) return null;

  if (group.rung === 'high_score_uncontacted') {
    const shown = group.entries.slice(0, HIGH_SCORE_SHOWN);
    const personIds = group.entries.flatMap((entry) => (entry.personId === undefined ? [] : [entry.personId]));
    return (
      <>
        <div className="cards grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {shown.map((entry) => (
            <EntryCard key={entry.personId ?? entry.title} entry={entry} at={at} onOpenPerson={onOpenPerson} />
          ))}
        </div>
        <p className="more mt-2 text-xs">
          <button
            type="button"
            data-show-high-scorers
            onClick={() => onShowPeople?.(personIds)}
            className="link font-medium text-primary underline underline-offset-2 hover:text-primary/80"
          >
            see all {formatCount(group.entries.length)} in People
          </button>
        </p>
      </>
    );
  }

  if (group.rung === 'new_jobs') {
    const shown = group.entries.slice(0, NEW_JOBS_SHOWN);
    const hidden = group.entries.length - shown.length;
    return (
      <>
        <div className="cards grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {shown.map((entry) => (
            <EntryCard
              key={entry.jobId ?? entry.title}
              entry={entry}
              at={at}
              dense
              onOpenCampaign={onOpenCampaign}
              onOpenJob={onOpenJob}
            />
          ))}
        </div>
        {hidden > 0 ? (
          <p className="more mt-2 text-xs">
            <TabLink tab="jobs" label={`and ${formatCount(hidden)} more — see Jobs`} onNavigate={onNavigate} />
          </p>
        ) : null}
      </>
    );
  }

  return (
    <div className="cards grid grid-cols-1 gap-1.5 sm:grid-cols-2">
      {group.entries.map((entry) => (
        <EntryCard
          key={entry.personId ?? entry.jobId ?? entry.title}
          entry={entry}
          at={at}
          onOpenPerson={onOpenPerson}
          onOpenCampaign={onOpenCampaign}
          onOpenJob={onOpenJob}
        />
      ))}
    </div>
  );
}

interface EntryCardProps {
  entry: RungEntry;
  at: Date;
  dense?: boolean;
  onOpenPerson?: (personId: string) => void;
  onOpenCampaign?: (campaignId: string) => void;
  onOpenJob?: (jobId: string) => void;
}

function EntryCard({ entry, at, dense = false, onOpenPerson, onOpenCampaign, onOpenJob }: EntryCardProps) {
  const kind = entry.personId === undefined ? 'company' : 'person';
  const age = formatAge(entry.at, at);

  // A job card opens the campaign at that company when one exists. Without a
  // campaign the best it can do is the Jobs tab, not nothing at all.
  const open = entry.personId !== undefined && onOpenPerson !== undefined
    ? () => onOpenPerson(entry.personId as string)
    : entry.campaignId !== undefined && onOpenCampaign !== undefined
      ? () => onOpenCampaign(entry.campaignId as string)
      : entry.jobId !== undefined && onOpenJob !== undefined
        ? () => onOpenJob(entry.jobId as string)
        : undefined;

  const body = (
    <>
      <div className="media shrink-0">
        <Media kind={kind} mediaKey={entry.mediaKey} label={entry.title} className="ring-1 ring-border" />
      </div>
      <div className="card-body min-w-0 flex-1">
        <h3 className="truncate text-sm font-semibold group-hover:text-primary">{entry.title}</h3>
        <p className="subtitle truncate text-xs text-muted-foreground">{entry.subtitle}</p>
        <div className="chips mt-1.5 flex flex-wrap items-center gap-1">
          {entry.score === undefined ? null : <Chip label={`score ${formatCount(entry.score)}`} />}
          {entry.status === undefined ? null : (
            <Chip label={entry.status} kind={`status-${entry.status}`} />
          )}
          {entry.detail === undefined ? null : <Chip label={entry.detail} />}
          {age === '' ? null : (
            <Badge variant="outline" className="rounded-full border-transparent text-[10px] font-normal text-muted-foreground">
              {age}
            </Badge>
          )}
          {open === undefined ? null : <ChevronRight className="ml-auto h-3.5 w-3.5 shrink-0 text-muted-foreground/70" aria-hidden="true" />}
        </div>
      </div>
    </>
  );

  return (
    <article
      className={cn(
        'card group rounded-lg border bg-card transition-colors',
        dense ? 'dense' : '',
        open === undefined ? '' : 'focus-within:border-primary/40 hover:border-primary/30 hover:bg-accent/40'
      )}
      data-key={entry.personId ?? entry.jobId ?? ''}
    >
      {open === undefined ? (
        <div className={cn('flex', dense ? 'gap-2 p-2' : 'gap-2.5 p-2.5')}>{body}</div>
      ) : (
        <button
          type="button"
          onClick={open}
          aria-label={`Open ${entry.personId === undefined ? 'campaign' : 'person'} for ${entry.title}`}
          className={cn(
            'flex w-full rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
            dense ? 'gap-2 p-2' : 'gap-2.5 p-2.5'
          )}
        >
          {body}
        </button>
      )}
    </article>
  );
}
