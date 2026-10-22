import type { ReactNode } from 'react';
import {
  CheckCircle2, FileEdit, MessageCircle, MessageSquareReply, Search, Send, StickyNote, UserPlus,
} from 'lucide-react';
import { Chip } from '@/components/Chip';
import { Media } from '@/components/Media';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { SCORE_PARTS } from '@/components/charts/chart-kit';
import { formatAge, formatCount } from '@/lib/format';
import type { PersonDetailPayload, PersonInteractionRow } from '../../shared/api-contract';
import type { InteractionType } from '../../types';

export interface PersonDetailProps {
  payload: PersonDetailPayload;
  /** Goes back to the people list. */
  onBack: () => void;
  /** Opens a campaign this person belongs to, in the Campaigns tab. */
  onOpenCampaign: (campaignId: string) => void;
  now?: Date;
}

const INTERACTION_ICONS: Record<InteractionType, ReactNode> = {
  search: <Search className="h-3.5 w-3.5" />,
  invite_prepared: <FileEdit className="h-3.5 w-3.5" />,
  invite_sent: <UserPlus className="h-3.5 w-3.5" />,
  accept_detected: <CheckCircle2 className="h-3.5 w-3.5" />,
  message_prepared: <FileEdit className="h-3.5 w-3.5" />,
  message_sent: <Send className="h-3.5 w-3.5" />,
  reply_logged: <MessageSquareReply className="h-3.5 w-3.5" />,
  note: <StickyNote className="h-3.5 w-3.5" />,
};

const INTERACTION_LABELS: Record<InteractionType, string> = {
  search: 'found in search',
  invite_prepared: 'connection note prepared',
  invite_sent: 'connection request sent',
  accept_detected: 'accepted the connection',
  message_prepared: 'message prepared',
  message_sent: 'message sent',
  reply_logged: 'reply logged',
  note: 'note added',
};

/** One person: their score, their notes, every campaign, and the history behind the status. */
export default function PersonDetail({ payload, onBack, onOpenCampaign, now }: PersonDetailProps) {
  const { person, scoreBreakdown, notes, campaigns, interactions } = payload;
  const at = now ?? new Date();

  return (
    <div className="detail-head space-y-3">
      <Button type="button" variant="link" size="sm" className="link h-auto p-0 text-xs" data-back onClick={onBack}>
        ← all people
      </Button>

      <div className="flex flex-wrap items-start gap-3 rounded-xl border bg-card p-3.5 shadow-sm">
        <Media kind="person" mediaKey={person.mediaKey} label={person.name} className="h-12 w-12 text-sm ring-1 ring-border" />
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">{person.name}</h2>
          <p className="truncate text-xs text-muted-foreground">
            {[person.headline, person.company].filter(Boolean).join(' · ')}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-1">
            {person.score === null ? null : <Chip label={`score ${formatCount(person.score)}`} />}
            {person.status === null ? null : <Chip label={person.status} kind={`status-${person.status}`} />}
            <Chip label={person.relationship} />
            {person.degree === null ? null : <Chip label={`${person.degree}${person.degree === 1 ? 'st' : person.degree === 2 ? 'nd' : 'rd'} degree`} />}
          </div>
        </div>
        <a
          href={person.profileUrl}
          rel="noreferrer noopener"
          target="_blank"
          className="shrink-0 text-xs text-primary underline underline-offset-2"
        >
          profile ↗
        </a>
      </div>

      {scoreBreakdown === null ? null : (
        <Card className="shadow-sm">
          <CardContent className="p-3.5">
            <h3 className="mb-2 text-sm font-semibold">Score breakdown</h3>
            <ul className="space-y-1.5">
              {SCORE_PARTS.map((part) => {
                const value = scoreBreakdown[part.key];
                return (
                  <li key={part.key} className="flex items-center gap-2 text-xs">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: part.color }} aria-hidden="true" />
                    <span className="min-w-36 text-muted-foreground">{part.name}</span>
                    <span className="font-medium tabular-nums">{value > 0 ? `+${value}` : value}</span>
                  </li>
                );
              })}
              <li className="flex items-center gap-2 border-t pt-1.5 text-xs font-semibold">
                <span className="min-w-36">total</span>
                <span className="tabular-nums">{scoreBreakdown.total}</span>
              </li>
            </ul>
          </CardContent>
        </Card>
      )}

      <Card className="shadow-sm">
        <CardContent className="p-3.5">
          <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">
            <StickyNote className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Notes
          </h3>
          {notes === null || notes.trim() === '' ? (
            <p className="empty text-xs text-muted-foreground">No notes yet. Add one with set_person_note.</p>
          ) : (
            <p className="whitespace-pre-wrap text-xs">{notes}</p>
          )}
        </CardContent>
      </Card>

      <Card className="shadow-sm">
        <CardContent className="p-3.5">
          <h3 className="mb-2 text-sm font-semibold">Campaigns</h3>
          {campaigns.length === 0 ? (
            <p className="empty text-xs text-muted-foreground">Not a target in any campaign yet.</p>
          ) : (
            <Table className="text-xs">
              <TableHeader>
                <TableRow>
                  <TableHead className="h-7 px-2 text-xs">company</TableHead>
                  <TableHead className="h-7 px-2 text-xs">role</TableHead>
                  <TableHead className="h-7 px-2 text-xs">status</TableHead>
                  <TableHead className="h-7 px-2 text-right text-xs">score</TableHead>
                  <TableHead className="h-7 px-2 text-xs" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {campaigns.map((row) => (
                  <TableRow key={row.campaignId} data-campaign={row.campaignId}>
                    <TableCell className="px-2 py-1">{row.company}</TableCell>
                    <TableCell className="px-2 py-1">{row.roleTitle}</TableCell>
                    <TableCell className="px-2 py-1">
                      <Chip label={row.status} kind={`status-${row.status}`} />
                    </TableCell>
                    <TableCell className="px-2 py-1 text-right tabular-nums">{formatCount(row.score)}</TableCell>
                    <TableCell className="px-2 py-1">
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        className="link h-auto p-0 text-xs"
                        onClick={() => onOpenCampaign(row.campaignId)}
                      >
                        open
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card className="shadow-sm">
        <CardContent className="p-3.5">
          <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">
            <MessageCircle className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            History
          </h3>
          {interactions.length === 0 ? (
            <p className="empty text-xs text-muted-foreground">No activity recorded for this person yet.</p>
          ) : (
            <ol className="space-y-2.5">
              {interactions.map((interaction) => (
                <HistoryRow key={interaction.id} interaction={interaction} at={at} />
              ))}
            </ol>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function HistoryRow({ interaction, at }: { interaction: PersonInteractionRow; at: Date }) {
  const failed = interaction.outcome === 'error';
  return (
    <li className="flex items-start gap-2.5 text-xs">
      <span
        className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
          failed ? 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400' : 'bg-muted text-muted-foreground'
        }`}
        aria-hidden="true"
      >
        {INTERACTION_ICONS[interaction.type]}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-medium">{INTERACTION_LABELS[interaction.type]}</span>
          <span className="shrink-0 text-muted-foreground">{formatAge(interaction.at, at)}</span>
        </div>
        {interaction.text ? <p className="mt-0.5 truncate text-muted-foreground">{interaction.text}</p> : null}
        {failed ? <p className="mt-0.5 text-rose-600 dark:text-rose-400">failed</p> : null}
      </div>
    </li>
  );
}
