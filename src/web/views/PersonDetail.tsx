import { useState, type ReactNode } from 'react';
import {
  Building2, CheckCircle2, ChevronRight, ExternalLink, FileEdit, MessageCircle,
  MessageSquareReply, Search, Send, StickyNote, Undo2, UserPlus, XCircle,
} from 'lucide-react';
import { Chip } from '@/components/Chip';
import { Media } from '@/components/Media';
import { Button } from '@/components/ui/button';
import { SCORE_PARTS } from '@/components/charts/chart-kit';
import { formatAge, formatCount } from '@/lib/format';
import { READONLY_TEXT } from '@/lib/compose';
import { backLabel, SNOOZE_CHOICES } from '@/lib/outreach';
import { cn } from '@/lib/utils';
import { isSchedulerSkipNote } from '../../shared/markers';
import type { PersonDetailPayload, PersonInteractionRow } from '../../shared/api-contract';
import type { InteractionType } from '../../types';

/** What the person page can do. Given only by a host that wires the callbacks; without it the page is read-only display. */
export interface PersonActions {
  readonly: boolean;
  /** The action in flight, if any. Every action button is disabled while one runs. */
  busy: 'replies' | 'accepted' | 'note' | null;
  onCheckReplies: () => void;
  onCheckAccepted: () => void;
  onSnooze: (days: number) => void;
  /** Rejects when the save fails, which keeps the editor open. */
  onSaveNote: (note: string) => Promise<void>;
}

export interface PersonDetailProps {
  payload: PersonDetailPayload;
  /** Goes back to the people list. */
  onBack: () => void;
  /** Opens a campaign this person belongs to, in the Campaigns tab. */
  onOpenCampaign: (campaignId: string) => void;
  /** Opens this person in Outreach. Given only when they are in the queue. */
  onReply?: () => void;
  /** Set while a snooze hides this person from Outreach: when they come back (ISO), and a way to end it now. */
  snoozedUntil?: string;
  onWake?: () => void;
  /** The check, snooze and note actions. Omitted, the page shows none of them. */
  actions?: PersonActions;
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
  reply_detected: <MessageSquareReply className="h-3.5 w-3.5" />,
  reply_cleared: <Undo2 className="h-3.5 w-3.5" />,
  draft_cleared: <XCircle className="h-3.5 w-3.5" />,
  followup_cleared: <Undo2 className="h-3.5 w-3.5" />,
  snoozed: <Undo2 className="h-3.5 w-3.5" />,
  snooze_cleared: <Undo2 className="h-3.5 w-3.5" />,
  note: <StickyNote className="h-3.5 w-3.5" />,
};

type StepKind = 'invite' | 'message' | 'accept' | 'reply' | 'reply_cleared' | 'draft_cleared' | 'followup_cleared' | 'note';

interface ChainStep {
  key: string;
  kind: StepKind;
  at: string;
  prepared?: PersonInteractionRow;
  sent?: PersonInteractionRow;
  event?: PersonInteractionRow;
  campaignId: string | null;
  /** More than one draft prepared, none sent. */
  unsentCount?: number;
}

/**
 * Pair each prepared draft with the send that used the same approval. Older
 * history stored no draft text on the prepare event, but the approval id is
 * present on both, so the chain can still be reconstructed instead of showing
 * a run of blank "message prepared" rows.
 */
function buildChain(interactions: PersonInteractionRow[]): ChainStep[] {
  const rows = [...interactions].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const sentByApproval = new Map<string, PersonInteractionRow>();
  for (const row of rows) {
    if ((row.type === 'invite_sent' || row.type === 'message_sent') && row.approvalId !== null) {
      sentByApproval.set(row.approvalId, row);
    }
  }

  const usedSends = new Set<string>();
  const steps: ChainStep[] = [];

  for (const row of rows) {
    if (row.type !== 'invite_prepared' && row.type !== 'message_prepared') continue;
    const sent = row.approvalId === null ? undefined : sentByApproval.get(row.approvalId);
    if (sent !== undefined) usedSends.add(sent.id);
    steps.push({
      key: row.id,
      kind: row.type === 'invite_prepared' ? 'invite' : 'message',
      at: row.at,
      prepared: row,
      ...(sent === undefined ? {} : { sent }),
      campaignId: sent?.campaignId ?? row.campaignId,
    });
  }

  for (const row of rows) {
    if (row.type !== 'invite_sent' && row.type !== 'message_sent') continue;
    if (usedSends.has(row.id)) continue;
    steps.push({
      key: row.id,
      kind: row.type === 'invite_sent' ? 'invite' : 'message',
      at: row.at,
      sent: row,
      campaignId: row.campaignId,
    });
  }

  for (const row of rows) {
    if (row.type === 'accept_detected') {
      steps.push({ key: row.id, kind: 'accept', at: row.at, event: row, campaignId: row.campaignId });
    } else if (row.type === 'reply_logged' || row.type === 'reply_detected') {
      steps.push({ key: row.id, kind: 'reply', at: row.at, event: row, campaignId: row.campaignId });
    } else if (row.type === 'reply_cleared') {
      steps.push({ key: row.id, kind: 'reply_cleared', at: row.at, event: row, campaignId: row.campaignId });
    } else if (row.type === 'draft_cleared') {
      steps.push({ key: row.id, kind: 'draft_cleared', at: row.at, event: row, campaignId: row.campaignId });
    } else if (row.type === 'followup_cleared') {
      steps.push({ key: row.id, kind: 'followup_cleared', at: row.at, event: row, campaignId: row.campaignId });
    } else if (row.type === 'note' && !isSchedulerSkipNote(row)) {
      // The scheduler's draft-skipped marker is bookkeeping, not part of the person's story.
      steps.push({ key: row.id, kind: 'note', at: row.at, event: row, campaignId: row.campaignId });
    }
  }

  steps.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));

  // Eight drafts can be prepared before one is sent. They are one action in
  // the story, so consecutive unsent message drafts become a single step.
  const merged: ChainStep[] = [];
  for (const step of steps) {
    const previous = merged[merged.length - 1];
    const unsentMessage = step.kind === 'message' && step.sent === undefined;
    const previousUnsent = previous !== undefined && previous.kind === 'message' && previous.sent === undefined;
    if (unsentMessage && previousUnsent) {
      previous.unsentCount = (previous.unsentCount ?? 1) + 1;
      previous.prepared = step.prepared;
      previous.at = step.at;
    } else {
      merged.push({ ...step, ...(unsentMessage ? { unsentCount: 1 } : {}) });
    }
  }
  return merged;
}

function formatDay(day: string): string {
  const [year, month, date] = day.split('-').map(Number);
  if (year === undefined || month === undefined || date === undefined) return day;
  return new Date(year, month - 1, date).toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric',
  });
}

function stepTitle(step: ChainStep): string {
  if (step.kind === 'invite') return step.sent === undefined ? 'Connection request prepared' : 'Connection request';
  if (step.kind === 'message') {
    if (step.sent?.outcome === 'error') return 'Message send failed';
    if (step.sent !== undefined) return 'Message sent';
    return (step.unsentCount ?? 1) > 1 ? `Message drafts (${step.unsentCount})` : 'Message draft';
  }
  if (step.kind === 'accept') return 'Accepted the connection';
  if (step.kind === 'reply') return 'Reply received';
  if (step.kind === 'reply_cleared') return 'Reply marked handled';
  if (step.kind === 'draft_cleared') return 'Draft cleared';
  if (step.kind === 'followup_cleared') return 'Follow-up cleared';
  return 'Note';
}

function stepTone(step: ChainStep): string {
  if (step.kind === 'reply') return 'border-transparent bg-mint-soft';
  if (step.kind === 'accept') return 'border-transparent bg-mint-soft/50';
  if (step.kind === 'reply_cleared' || step.kind === 'draft_cleared' || step.kind === 'followup_cleared') return 'border-dashed bg-muted/20';
  if (step.kind === 'message' && step.sent?.outcome === 'error') return 'border-transparent bg-coral-soft';
  if (step.kind === 'message' && step.sent === undefined) return 'border-dashed bg-muted/20';
  return 'bg-card';
}

function stepText(step: ChainStep): string | null {
  if (step.kind === 'invite' || step.kind === 'message') {
    return step.sent?.text ?? step.prepared?.draftText ?? step.prepared?.text ?? null;
  }
  // A logged reply is only a marker that the person replied; the messages themselves are never shown from it.
  if (step.event?.type === 'reply_logged') return null;
  return step.event?.text ?? null;
}

/** One person: the conversation chain, campaigns, notes, and the score behind the status. */
export default function PersonDetail({ payload, onBack, onOpenCampaign, onReply, snoozedUntil, onWake, actions, now }: PersonDetailProps) {
  const { person, scoreBreakdown, notes, campaigns, interactions } = payload;
  const [editingNote, setEditingNote] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const at = now ?? new Date();
  const chain = buildChain(interactions);
  const campaignById = new Map(campaigns.map((campaign) => [campaign.campaignId, campaign]));
  const linkedCampaign = person.campaignId === null ? undefined : campaignById.get(person.campaignId);
  const distinctCampaigns = new Set(chain.flatMap((step) => (step.campaignId === null ? [] : [step.campaignId])));
  const invites = chain.filter((step) => step.kind === 'invite').length;
  const messages = chain.filter((step) => step.kind === 'message' && step.sent?.outcome !== 'error').length;
  const replies = chain.filter((step) => step.kind === 'reply').length;

  const days: { day: string; steps: ChainStep[] }[] = [];
  for (const step of chain) {
    const day = step.at.slice(0, 10);
    const bucket = days[days.length - 1];
    if (bucket !== undefined && bucket.day === day) bucket.steps.push(step);
    else days.push({ day, steps: [step] });
  }

  return (
    <div className="detail-head space-y-3">
      <Button type="button" variant="link" size="sm" className="link h-auto p-0 text-xs" data-back onClick={onBack}>
        ← All people
      </Button>

      <div className="flex flex-wrap items-start gap-3 rounded-2xl bg-surface p-4">
        <Media kind="person" mediaKey={person.mediaKey} label={person.name} className="h-12 w-12 text-sm ring-1 ring-border" />
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">{person.name}</h2>
          <p className="truncate text-xs text-muted-foreground">
            {[person.headline, person.company].filter(Boolean).join(' · ')}
          </p>
          {linkedCampaign === undefined ? null : (
            <button
              type="button"
              onClick={() => onOpenCampaign(linkedCampaign.campaignId)}
              className="mt-0.5 inline-flex max-w-full items-center gap-1 rounded text-left text-[11px] text-muted-foreground hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              title="Open the campaign for this person"
            >
              <Building2 className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{linkedCampaign.company} · {linkedCampaign.roleTitle}</span>
              <ChevronRight className="h-3 w-3 shrink-0" aria-hidden="true" />
            </button>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-1">
            {person.score === null ? null : <Chip label={`Score ${formatCount(person.score)}`} />}
            {person.status === null ? null : <Chip label={person.status} kind={`status-${person.status}`} />}
            <Chip label={person.relationship} />
            {person.degree === null ? null : <Chip label={`${person.degree}${person.degree === 1 ? 'st' : person.degree === 2 ? 'nd' : 'rd'} degree`} />}
          </div>
        </div>
        <a
          href={person.profileUrl}
          rel="noreferrer noopener"
          target="_blank"
          className="inline-flex shrink-0 items-center gap-1 rounded text-xs text-primary underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          Profile
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
        {snoozedUntil === undefined ? null : (
          <p className="flex shrink-0 items-center gap-2 rounded-xl bg-sun-soft px-3 py-1.5 text-xs font-bold text-sun-ink">
            Snoozed, {backLabel(snoozedUntil, at)}
            {onWake === undefined ? null : <button type="button" className="underline underline-offset-2" onClick={onWake}>Wake now</button>}
          </p>
        )}
        {onReply === undefined ? null : (
          <Button type="button" size="sm" className="shrink-0" onClick={onReply}>Reply in Outreach</Button>
        )}
      </div>

      {actions === undefined ? null : <ActionBar actions={actions} relationship={person.relationship} status={person.status} />}

      <section className="rounded-2xl bg-surface p-4">
        <div>
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <MessageCircle className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              Conversation
            </h3>
            {chain.length === 0 ? null : (
              <p className="text-[11px] text-muted-foreground">
                {invites} invite{invites === 1 ? '' : 's'} · {messages} message{messages === 1 ? '' : 's'} · {replies} repl{replies === 1 ? 'y' : 'ies'}
              </p>
            )}
          </div>
          {chain.length === 0 ? (
            <p className="empty text-xs text-muted-foreground">No activity recorded for this person yet.</p>
          ) : (
            <div className="space-y-3">
              {days.map((day) => (
                <section key={day.day}>
                  <h4 className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    {formatDay(day.day)}
                  </h4>
                  <ol className="space-y-2 border-l border-border pl-5">
                    {day.steps.map((step) => (
                      <li key={step.key} className="relative">
                        <span
                          className={cn(
                            'absolute -left-[31px] top-1 flex h-5 w-5 items-center justify-center rounded-full ring-4 ring-card',
                            step.kind === 'reply'
                              ? 'bg-mint-soft text-mint-ink'
                              : step.kind === 'message' && step.sent?.outcome === 'error'
                                ? 'bg-coral-soft text-coral-ink'
                                : step.kind === 'accept'
                                  ? 'bg-mint-soft text-mint-ink'
                                  : 'bg-muted text-muted-foreground',
                          )}
                          aria-hidden="true"
                        >
                          {step.kind === 'reply'
                            ? INTERACTION_ICONS.reply_logged
                            : step.kind === 'accept'
                              ? INTERACTION_ICONS.accept_detected
                              : step.kind === 'reply_cleared'
                                ? INTERACTION_ICONS.reply_cleared
                                : step.kind === 'draft_cleared'
                                  ? INTERACTION_ICONS.draft_cleared
                                  : step.kind === 'followup_cleared'
                                    ? INTERACTION_ICONS.followup_cleared
                                    : step.kind === 'note'
                                      ? INTERACTION_ICONS.note
                                      : step.prepared !== undefined
                                        ? INTERACTION_ICONS[step.prepared.type]
                                        : step.sent !== undefined
                                          ? INTERACTION_ICONS[step.sent.type]
                                          : INTERACTION_ICONS.note}
                        </span>
                        <ChainStepCard
                          step={step}
                          at={at}
                          campaign={step.campaignId === null ? undefined : campaignById.get(step.campaignId)}
                          showCampaign={distinctCampaigns.size > 1}
                          onOpenCampaign={onOpenCampaign}
                        />
                      </li>
                    ))}
                  </ol>
                </section>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="rounded-2xl bg-surface p-4">
        <div>
          <h3 className="mb-2 text-sm font-semibold">Campaigns</h3>
          {campaigns.length === 0 ? (
            <p className="empty text-xs text-muted-foreground">Not a target in any campaign yet.</p>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {campaigns.map((row) => (
                <li key={row.campaignId} data-campaign={row.campaignId}>
                  <button
                    type="button"
                    onClick={() => onOpenCampaign(row.campaignId)}
                    className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-1 py-2 text-left hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                  >
                    <span className="min-w-0 flex-1 basis-40">
                      <b className="block truncate text-ink">{row.company}</b>
                      <span className="block truncate text-xs text-ink-muted" title={row.roleTitle}>{row.roleTitle}</span>
                    </span>
                    <Chip label={row.status} kind={`status-${row.status}`} />
                    <span className="w-16 text-right text-xs tabular-nums text-ink-muted">Score {formatCount(row.score)}</span>
                    <ChevronRight className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="rounded-2xl bg-surface p-4">
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <StickyNote className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              Notes
            </h3>
            {actions === undefined || editingNote ? null : (
              <Button
                type="button"
                variant="soft"
                size="sm"
                disabled={actions.readonly || actions.busy !== null}
                title={actions.readonly ? READONLY_TEXT : undefined}
                className={DISABLED_WITH_REASON}
                onClick={() => { setNoteDraft(notes ?? ''); setEditingNote(true); }}
              >
                Edit note
              </Button>
            )}
          </div>
          {actions !== undefined && editingNote ? (
            <div className="space-y-2">
              <textarea
                aria-label="Note"
                className="min-h-24 w-full rounded-xl bg-surface-2 p-2.5 text-xs text-ink"
                value={noteDraft}
                onChange={(event) => setNoteDraft(event.target.value)}
              />
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="soft"
                  size="sm"
                  disabled={actions.readonly || actions.busy !== null}
                  aria-busy={actions.busy === 'note' ? true : undefined}
                  title={actions.readonly ? READONLY_TEXT : undefined}
                  className={DISABLED_WITH_REASON}
                  onClick={() => { void actions.onSaveNote(noteDraft).then(() => setEditingNote(false), () => {}); }}
                >
                  {actions.busy === 'note' ? 'Saving…' : 'Save'}
                </Button>
                <Button
                  type="button"
                  variant="soft"
                  size="sm"
                  disabled={actions.busy === 'note'}
                  onClick={() => { setEditingNote(false); setNoteDraft(notes ?? ''); }}
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : notes === null || notes.trim() === '' ? (
            <p className="empty text-xs text-muted-foreground">No notes yet.</p>
          ) : (
            <p className="whitespace-pre-wrap text-xs">{notes}</p>
          )}
        </div>
      </section>

      {scoreBreakdown === null ? null : (
        <section className="rounded-2xl bg-surface p-4">
          <div>
            <h3 className="mb-2 text-sm font-semibold">Score breakdown</h3>
            <ul className="space-y-1.5">
              {SCORE_PARTS.map((part) => {
                const value = scoreBreakdown[part.key];
                const deduction = part.key === 'unknownTitlePenalty' && value > 0;
                return (
                  <li key={part.key} className="flex items-center gap-2 text-xs">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: part.color }} aria-hidden="true" />
                    <span className="min-w-36 text-muted-foreground">{part.name}</span>
                    <span className={cn('font-medium tabular-nums', deduction ? 'text-coral-ink' : undefined)}>
                      {deduction ? `−${value}` : value > 0 ? `+${value}` : value}
                    </span>
                  </li>
                );
              })}
              <li className="flex items-center gap-2 border-t pt-1.5 text-xs font-semibold">
                <span className="min-w-36">Total</span>
                <span className="tabular-nums">{scoreBreakdown.total}</span>
              </li>
            </ul>
          </div>
        </section>
      )}
    </div>
  );
}

const DISABLED_WITH_REASON = 'disabled:pointer-events-auto disabled:cursor-not-allowed';

/** The check for this person's stage (replies once connected, acceptance while a request is out or unknown), and the snooze choices. Disabled while read-only or while any action runs. */
function ActionBar({ actions, relationship, status }: { actions: PersonActions; relationship: string; status: string | null }) {
  const locked = actions.readonly || actions.busy !== null;
  const reason = actions.readonly ? READONLY_TEXT : undefined;
  const check = relationship === 'connected'
    ? { busy: 'replies', label: 'Check replies', run: actions.onCheckReplies }
    : status === 'requested' || status === 'unknown'
      ? { busy: 'accepted', label: 'Check if accepted', run: actions.onCheckAccepted }
      : null;
  const running = check !== null && actions.busy === check.busy;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {check === null ? null : (
        <Button
          type="button"
          variant="soft"
          size="sm"
          disabled={locked}
          aria-busy={running ? true : undefined}
          title={reason}
          className={DISABLED_WITH_REASON}
          onClick={check.run}
        >
          {running ? 'Checking…' : check.label}
        </Button>
      )}
      <span role="group" aria-label="Snooze" className="flex items-center gap-1 rounded-xl bg-surface p-1">
        <span className="px-2 text-xs font-bold text-ink-muted">Snooze</span>
        {SNOOZE_CHOICES.map((choice) => (
          <Button
            key={choice.days}
            type="button"
            variant="soft"
            size="sm"
            disabled={locked}
            title={reason}
            className={DISABLED_WITH_REASON}
            onClick={() => actions.onSnooze(choice.days)}
          >
            {choice.label}
          </Button>
        ))}
      </span>
    </div>
  );
}

interface ChainStepCardProps {
  step: ChainStep;
  at: Date;
  campaign: { campaignId: string; company: string; roleTitle: string } | undefined;
  showCampaign: boolean;
  onOpenCampaign: (campaignId: string) => void;
}

function ChainStepCard({ step, at, campaign, showCampaign, onOpenCampaign }: ChainStepCardProps) {
  const text = stepText(step);
  const failed = step.sent?.outcome === 'error';
  const status = step.kind === 'message' && step.sent === undefined
    ? (step.unsentCount ?? 1) > 1 ? `${step.unsentCount} drafts · never sent` : 'draft · never sent'
    : failed
      ? 'failed'
      : step.sent !== undefined
        ? 'sent'
        : null;
  const draftOnly = step.kind === 'message' && step.sent === undefined;

  return (
    <div className={cn('rounded-lg border p-2.5', stepTone(step))}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-xs font-semibold">{stepTitle(step)}</span>
        {status === null ? null : (
          <Chip
            label={status}
            kind={failed ? 'status-rejected' : draftOnly ? 'status-pending' : 'status-messaged'}
          />
        )}
        {showCampaign && campaign !== undefined ? (
          <button
            type="button"
            onClick={() => onOpenCampaign(campaign.campaignId)}
            className="inline-flex max-w-full items-center gap-0.5 truncate rounded text-[11px] text-muted-foreground hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            title={`Open ${campaign.company} campaign`}
          >
            {campaign.company}
          </button>
        ) : null}
        <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">{formatAge(step.at, at)}</span>
      </div>
      {text === null || text.trim() === '' ? (
        step.kind === 'invite' && step.sent !== undefined ? (
          <p className="mt-1 text-[11px] text-muted-foreground">Sent without a note.</p>
        ) : null
      ) : (
        <Bubble
          text={text}
          tone={step.kind === 'reply'
            ? 'reply'
            : failed
              ? 'failed'
              : draftOnly
                ? 'draft'
                : 'sent'}
          label={step.kind === 'reply' ? (step.event?.type === 'reply_detected' ? 'Reply (not opened)' : 'Reply') : failed ? 'Error' : draftOnly ? 'Draft' : 'Message'}
        />
      )}
      {failed && step.sent?.error !== null && step.sent?.error !== undefined ? (
        <p className="mt-1 text-[11px] text-coral-ink">{step.sent.error}</p>
      ) : null}
      {step.unsentCount !== undefined && step.unsentCount > 1 ? (
        <p className="mt-1 text-[11px] text-muted-foreground">
          Showing the latest of {step.unsentCount} drafts prepared and not sent.
        </p>
      ) : null}
    </div>
  );
}

function Bubble({ text, tone, label }: { text: string; tone: 'sent' | 'reply' | 'draft' | 'failed'; label: string }) {
  const [expanded, setExpanded] = useState(false);
  const long = text.length > 260 || text.split('\n').length > 4;
  return (
    <div
      className={cn(
        'mt-1.5 rounded-lg border px-2.5 py-2',
        tone === 'reply'
          ? 'border-transparent bg-mint-soft'
          : tone === 'failed'
            ? 'border-transparent bg-coral-soft'
            : tone === 'draft'
              ? 'border-dashed bg-background/60'
              : 'border-primary/15 bg-primary/[0.04]',
      )}
    >
      <p className={cn('mb-0.5 text-[11px] font-bold uppercase tracking-wide', tone === 'reply' ? 'text-mint-ink' : tone === 'failed' ? 'text-coral-ink' : 'text-muted-foreground')}>{label}</p>
      <p
        className={cn(
          'whitespace-pre-wrap text-[11px] leading-relaxed',
          expanded ? '' : 'line-clamp-4',
          tone === 'draft' ? 'text-muted-foreground' : undefined,
        )}
      >
        {text}
      </p>
      {long ? (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          className="mt-1 rounded text-[11px] font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {expanded ? 'Show less' : 'Show full text'}
        </button>
      ) : null}
    </div>
  );
}
