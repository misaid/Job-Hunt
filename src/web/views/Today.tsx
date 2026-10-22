import type { ReactNode } from 'react';
import {
  Activity, Briefcase, CheckCircle2, Clock3, MessageSquareReply, Percent,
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
import type { RungEntry, RungGroup, RungKey } from '../../shared/analytics-contract';
import type { SummaryPayload } from '../../shared/api-contract';

const RUNG_ICONS: Record<RungKey, ReactNode> = {
  accepted_not_messaged: <UserCheck className="h-full w-full" />,
  replied_awaiting: <MessageSquareReply className="h-full w-full" />,
  drafted_unsent: <PenLine className="h-full w-full" />,
  new_jobs: <Briefcase className="h-full w-full" />,
  high_score_uncontacted: <Star className="h-full w-full" />,
};

export type Tab = 'today' | 'performance' | 'campaigns' | 'jobs' | 'people' | 'variants' | 'settings';

/** How many new-job cards the Today ladder shows before pointing at the Jobs tab. */
export const NEW_JOBS_SHOWN = 6;

/** Rungs whose populated state is a to-do, so they get the accent edge. */
export const URGENT_RUNGS: ReadonlySet<string> = new Set(['accepted_not_messaged', 'replied_awaiting']);

const EMPTY_BY_RUNG: Record<string, string> = {
  accepted_not_messaged: 'No one yet. Check accepted connections after your next batch of invites.',
  replied_awaiting: 'No replies waiting on you.',
  drafted_unsent: 'Nothing drafted and left unsent.',
  new_jobs: 'Nothing here yet. Run a job search from your AI client.',
  high_score_uncontacted: 'No uncontacted high scorers. Search for people in a campaign to fill this.',
};

export interface TodayProps {
  payload: SummaryPayload;
  onNavigate: (tab: Tab) => void;
  /** Pins the clock, so an age in the markup is reproducible. */
  now?: Date;
}

export default function Today({ payload, onNavigate, now }: TodayProps) {
  const { counts, rungs, funnel, pacing } = payload;
  const at = now ?? new Date(payload.generatedAt);

  const stats = [
    { label: 'sent', value: counts.sent, text: formatCount(counts.sent), icon: <Activity /> },
    { label: 'accepted', value: counts.accepted, text: formatCount(counts.accepted), icon: <UserCheck /> },
    { label: 'replied', value: counts.replied, text: formatCount(counts.replied), icon: <MessageSquareReply /> },
    { label: 'accept rate', value: counts.acceptRate, text: formatPercent(counts.acceptRate), icon: <Percent /> },
    { label: 'people', value: counts.people, text: formatCount(counts.people), icon: <Users /> },
    { label: 'jobs new', value: counts.jobsNew, text: formatCount(counts.jobsNew), icon: <Briefcase /> },
    { label: 'pending approvals', value: counts.pendingApprovals, text: formatCount(counts.pendingApprovals), icon: <Clock3 /> },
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
          >
            <RungBody group={group} at={at} onNavigate={onNavigate} />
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
}

function RungBody({ group, at, onNavigate }: RungBodyProps) {
  if (group.entries.length === 0) return null;

  // The high-score pool stays collapsed to a count line, but the line keeps a
  // route to the tab that lists the people, so the rung never dead-ends.
  if (group.rung === 'high_score_uncontacted') {
    const noun = group.entries.length === 1 ? 'high-scoring person' : 'high-scoring people';
    return (
      <p className="collapsed text-xs">
        {formatCount(group.entries.length)} {noun} you have not contacted —{' '}
        <TabLink tab="people" label="see People" onNavigate={onNavigate} />
      </p>
    );
  }

  if (group.rung === 'new_jobs') {
    const shown = group.entries.slice(0, NEW_JOBS_SHOWN);
    const hidden = group.entries.length - shown.length;
    return (
      <>
        <div className="cards grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {shown.map((entry) => (
            <EntryCard key={entry.jobId ?? entry.title} entry={entry} at={at} dense />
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
        <EntryCard key={entry.personId ?? entry.jobId ?? entry.title} entry={entry} at={at} />
      ))}
    </div>
  );
}

interface EntryCardProps {
  entry: RungEntry;
  at: Date;
  dense?: boolean;
}

function EntryCard({ entry, at, dense = false }: EntryCardProps) {
  const kind = entry.personId === undefined ? 'company' : 'person';
  const age = formatAge(entry.at, at);
  return (
    <article
      className={cn(
        'card group flex rounded-lg border bg-card transition-colors hover:border-primary/30 hover:bg-accent/40',
        dense ? 'dense gap-2 p-2' : 'gap-2.5 p-2.5'
      )}
      data-key={entry.personId ?? entry.jobId ?? ''}
    >
      <div className="media shrink-0">
        <Media kind={kind} mediaKey={entry.mediaKey} label={entry.title} className="ring-1 ring-border" />
      </div>
      <div className="card-body min-w-0">
        <h3 className="truncate text-sm font-semibold">{entry.title}</h3>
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
        </div>
      </div>
    </article>
  );
}
