import { useState } from 'react';
import {
  Building2, ChevronRight, ExternalLink, StickyNote,
} from 'lucide-react';
import { Chip } from '@/components/Chip';
import { Media } from '@/components/Media';
import { MenuDetails } from '@/components/MenuDetails';
import { Button } from '@/components/ui/button';
import { SnoozeGroup } from '@/components/SnoozeGroup';
import { Spinner } from '@/components/Spinner';
import { SCORE_PARTS } from '@/components/charts/chart-kit';
import { formatAge, formatCount } from '@/lib/format';
import { degreeLabel, statusLabel } from '@/lib/labels';
import { browserBusyText, READONLY_TEXT } from '@/lib/compose';
import type { PersonActions } from '@/lib/person-actions';
import { backLabel } from '@/lib/outreach';
import { isUndatedOutside } from '@/lib/activity';
import { cn } from '@/lib/utils';
import { isSchedulerSkipNote } from '../../shared/markers';
import type { PersonDetailPayload, PersonInteractionRow } from '../../shared/api-contract';

export type { PersonActions };

export interface PersonDetailProps {
  payload: PersonDetailPayload;
  onBack: () => void;
  onOpenCampaign: (campaignId: string) => void;
  onReply?: () => void;
  snoozedUntil?: string;
  onWake?: () => void;
  actions?: PersonActions;
  browserBusy?: string | null;
  now?: Date;
}

type StepKind = 'invite' | 'message' | 'external' | 'accept' | 'reply' | 'reply_cleared' | 'draft_cleared' | 'followup_cleared' | 'note';

interface ChainStep {
  key: string;
  kind: StepKind;
  at: string;
  prepared?: PersonInteractionRow;
  sent?: PersonInteractionRow;
  event?: PersonInteractionRow;
  campaignId: string | null;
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
    } else if (row.type === 'message_external') {
      // Sent on LinkedIn outside the app: part of the story, but never paired with a draft or counted as an app send.
      steps.push({ key: row.id, kind: 'external', at: row.at, event: row, campaignId: row.campaignId });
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

function dayKey(at: string): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return at.slice(0, 10);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The bucket for an outside message the sync could not date: its stored time is the sync time, so it never joins a real day. */
const UNDATED_DAY = 'unknown';
const isUndated = (step: ChainStep): boolean => step.kind === 'external' && step.event !== undefined && isUndatedOutside(step.event);

function formatDay(day: string): string {
  if (day === UNDATED_DAY) return 'Date unknown';
  const [year, month, date] = day.split('-').map(Number);
  if (year === undefined || month === undefined || date === undefined) return day;
  return new Date(year, month - 1, date).toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric',
  });
}

const TALLY_FROM = 6;

function stepTitle(step: ChainStep): string {
  if (step.kind === 'invite') return step.sent === undefined ? 'Connection request prepared' : 'Connection request';
  if (step.kind === 'message') {
    if (step.sent?.outcome === 'error') return 'Message send failed';
    if (step.sent !== undefined) return 'Message sent';
    return (step.unsentCount ?? 1) > 1 ? `Message drafts (${step.unsentCount})` : 'Message draft';
  }
  if (step.kind === 'external') return 'Sent on LinkedIn';
  if (step.kind === 'accept') return 'Accepted the connection';
  if (step.kind === 'reply') return 'Reply received';
  if (step.kind === 'reply_cleared') return 'Reply marked handled';
  if (step.kind === 'draft_cleared') return 'Draft cleared';
  if (step.kind === 'followup_cleared') return 'Follow-up cleared';
  return 'Note';
}

function stepText(step: ChainStep): string | null {
  if (step.kind === 'invite' || step.kind === 'message') {
    return step.sent?.text ?? step.prepared?.draftText ?? step.prepared?.text ?? null;
  }
  // A logged reply is only a marker that the person replied; the messages themselves are never shown from it.
  if (step.event?.type === 'reply_logged') return null;
  return step.event?.text ?? null;
}

/** Whether the text already names the company as a whole word, so "Metadata engineer" does not name "Meta". */
const names = (text: string, company: string): boolean =>
  new RegExp(`(?<![\\p{L}\\p{N}])${company.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu').test(text);

export default function PersonDetail({ payload, onBack, onOpenCampaign, onReply, snoozedUntil, onWake, actions, browserBusy = null, now }: PersonDetailProps) {
  const { person, scoreBreakdown, notes, campaigns, interactions } = payload;
  const [editingNote, setEditingNote] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const hasNotes = notes !== null && notes.trim() !== '';
  const at = now ?? new Date();
  const chain = buildChain(interactions);
  const campaignById = new Map(campaigns.map((campaign) => [campaign.campaignId, campaign]));
  const linkedCampaign = person.campaignId === null ? undefined : campaignById.get(person.campaignId);
  const distinctCampaigns = new Set(chain.flatMap((step) => (step.campaignId === null ? [] : [step.campaignId])));
  // Sent only: a prepared draft is not a message. The tally is worth a line only once the timeline is long.
  const invites = chain.filter((step) => step.kind === 'invite' && step.sent !== undefined && step.sent.outcome !== 'error').length;
  const messages = chain.filter((step) => step.kind === 'message' && step.sent !== undefined && step.sent.outcome !== 'error').length;
  const replies = chain.filter((step) => step.kind === 'reply').length;
  const tally = [
    invites === 0 ? null : `${invites} invite${invites === 1 ? '' : 's'}`,
    messages === 0 ? null : `${messages} message${messages === 1 ? '' : 's'}`,
    replies === 0 ? null : `${replies} repl${replies === 1 ? 'y' : 'ies'}`,
  ].filter((part): part is string => part !== null).join(' · ');

  const days: { day: string; steps: ChainStep[] }[] = [];
  for (const step of chain) {
    const day = isUndated(step) ? UNDATED_DAY : dayKey(step.at);
    const bucket = days[days.length - 1];
    if (bucket !== undefined && bucket.day === day) bucket.steps.push(step);
    else days.push({ day, steps: [step] });
  }

  return (
    <div className="detail-head @container space-y-3">
      <Button type="button" variant="link" size="sm" className="link h-auto p-0 text-xs" data-back onClick={onBack}>
        ← All people
      </Button>

      <div className="grid items-start gap-x-10 gap-y-6 @min-[48rem]:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-start gap-3 border-b border-line pb-4">
        <Media kind="person" mediaKey={person.mediaKey} label={person.name} className="h-12 w-12 text-sm ring-1 ring-border" />
        <div className="min-w-0 flex-1 basis-[calc(100%-3.75rem)]">
          <h2 className="text-xl font-semibold leading-tight text-ink max-md:text-lg">{person.name}</h2>
          <p className="truncate text-xs text-muted-foreground max-md:line-clamp-2 max-md:whitespace-normal">
            {[person.headline, names(person.headline, person.company) || linkedCampaign?.company === person.company ? '' : person.company].filter(Boolean).join(' · ')}
          </p>
          {linkedCampaign === undefined ? null : (
            <button
              type="button"
              onClick={() => onOpenCampaign(linkedCampaign.campaignId)}
              className="mt-0.5 inline-flex max-w-full items-center gap-1 rounded text-left text-xs text-muted-foreground hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:min-h-11"
              title="Open campaign"
            >
              <Building2 className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{linkedCampaign.company} · {linkedCampaign.roleTitle}</span>
              <ChevronRight className="h-3 w-3 shrink-0" aria-hidden="true" />
            </button>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
            {person.status === null ? null : <Chip label={statusLabel(person.status)} kind={`status-${person.status}`} />}
            <span>
              {[
                person.relationship === 'none' || statusLabel(person.relationship) === (person.status === null ? '' : statusLabel(person.status)) ? null : statusLabel(person.relationship),
                degreeLabel(person.degree),
                person.score === null ? null : `Score ${formatCount(person.score)}`,
              ].filter(Boolean).join(' · ')}
            </span>
          </div>
        </div>
        <span aria-hidden="true" className="w-12 max-md:hidden" />
        <a
          href={person.profileUrl}
          rel="noreferrer noopener"
          target="_blank"
          className="inline-flex shrink-0 items-center gap-1 rounded text-xs font-medium text-accent-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:min-h-11 max-md:order-3 max-md:self-center max-md:px-2 md:min-h-9"
        >
          Profile
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
        {snoozedUntil === undefined ? null : (
          <p className="flex shrink-0 items-center gap-2 rounded-xl bg-sun-soft px-3 py-1.5 text-xs font-medium text-sun-ink max-md:order-1 max-md:basis-full">
            Snoozed, {backLabel(snoozedUntil, at)}
            {onWake === undefined ? null : <button type="button" className="underline underline-offset-2" onClick={onWake}>Wake now</button>}
          </p>
        )}
        {onReply === undefined ? null : (
          <Button type="button" size="sm" className="shrink-0 max-md:order-2 max-md:h-11 max-md:flex-1" onClick={onReply}>Reply in Outreach</Button>
        )}
      {actions === undefined ? null : (
        <MenuDetails className="filter-menu shrink-0 max-md:order-4" pinned={actions.busy !== null}>
          <summary>Actions</summary>
          <div className="filter-menu-pop w-max max-md:!left-auto max-md:right-0"><ActionBar actions={actions} relationship={person.relationship} status={person.status} browserBusy={browserBusy} /></div>
        </MenuDetails>
      )}
      </div>

      <section>
        <div>
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-sm font-semibold">
              Conversation
            </h3>
            {chain.length < TALLY_FROM || tally === '' ? null : <p className="text-xs text-muted-foreground">{tally}</p>}
          </div>
          {chain.length === 0 ? (
            <p className="empty text-xs text-muted-foreground">No activity yet.</p>
          ) : (
            <div className="space-y-3">
              {days.map((day) => (
                <section key={day.day}>
                  <h4 className="mb-2 text-center text-xs font-medium text-muted-foreground">
                    {formatDay(day.day)}
                  </h4>
                  <ol className="space-y-3">
                    {day.steps.map((step) => (
                      <li key={step.key}>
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

      </div>
      <div className="min-w-0 space-y-6 @min-[48rem]:sticky @min-[48rem]:top-6">
      <section>
        <div>
          <h3 className="mb-1 text-sm font-semibold">Campaigns</h3>
          {campaigns.length === 0 ? (
            <p className="empty text-xs text-muted-foreground">Not in any campaign yet.</p>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {campaigns.map((row) => (
                <li key={row.campaignId} data-campaign={row.campaignId}>
                  <button
                    type="button"
                    onClick={() => onOpenCampaign(row.campaignId)}
                    className="flex w-full items-center gap-3 rounded-lg py-2 text-left hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                  >
                    <span className="min-w-0 flex-1">
                      <b className="block truncate text-ink">{row.company}</b>
                      <span className="block truncate text-xs text-ink-muted" title={row.roleTitle}>{row.roleTitle}</span>
                    </span>
                    <span className="flex flex-none flex-col items-end gap-1">
                      <Chip label={statusLabel(row.status)} kind={`status-${row.status}`} />
                      <span className="text-xs tabular-nums text-ink-muted">Score {formatCount(row.score)}</span>
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {!editingNote && !hasNotes ? (
        <p className="empty flex items-center gap-2 px-1 text-xs text-muted-foreground">
          <StickyNote className="h-3.5 w-3.5" aria-hidden="true" />
          No notes yet.
          {actions === undefined ? null : (
            <button
              type="button"
              disabled={actions.busy !== null}
              className="rounded font-medium text-accent-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50 pointer-coarse:min-h-11"
              onClick={() => { setNoteDraft(''); setEditingNote(true); }}
            >
              Add note
            </button>
          )}
        </p>
      ) : (
        <section className="border-t border-line pt-4">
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
                disabled={actions.busy !== null}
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
                  disabled={actions.busy !== null}
                  aria-busy={actions.busy === 'note' ? true : undefined}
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
          ) : (
            <p className="whitespace-pre-wrap text-xs">{notes}</p>
          )}
        </section>
      )}

      {scoreBreakdown === null ? null : (
        <details open className="border-t border-line pt-4">
          <summary className="flex cursor-pointer items-center text-sm font-semibold">Score breakdown</summary>
          <div className="mt-2">
            <ul className="space-y-1.5 lg:max-w-xs">
              {SCORE_PARTS.map((part) => {
                const value = scoreBreakdown[part.key];
                const deduction = part.key === 'unknownTitlePenalty' && value > 0;
                return (
                  <li key={part.key} className="flex items-baseline justify-between gap-4 text-xs">
                    <span className="text-muted-foreground">{part.name}</span>
                    <span className={cn('font-medium tabular-nums', deduction ? 'text-coral-ink' : undefined)}>
                      {deduction ? `−${value}` : value > 0 ? `+${value}` : value}
                    </span>
                  </li>
                );
              })}
              <li className="flex items-baseline justify-between gap-4 border-t pt-1.5 text-xs font-semibold">
                <span>Total</span>
                <span className="tabular-nums">{scoreBreakdown.total}</span>
              </li>
            </ul>
          </div>
        </details>
      )}
      </div>
      </div>
    </div>
  );
}

const DISABLED_WITH_REASON = 'disabled:pointer-events-auto disabled:cursor-not-allowed';

function ActionBar({ actions, relationship, status, browserBusy }: { actions: PersonActions; relationship: string; status: string | null; browserBusy: string | null }) {
  // Read-only and a busy browser turn off only the checks, which need the browser. Snooze is a local write and stays usable.
  const busy = actions.busy !== null;
  const checks = relationship === 'connected'
    ? [
        { busy: 'replies', label: 'Check replies', running: 'Checking…', run: actions.onCheckReplies },
        { busy: 'sync', label: 'Sync with LinkedIn', running: 'Syncing…', run: actions.onSyncConversation },
      ]
    : status === 'requested' || status === 'unknown'
      ? [{ busy: 'accepted', label: 'Check if accepted', running: 'Checking…', run: actions.onCheckAccepted }]
      : [];
  return (
    <div className="flex flex-col items-stretch gap-2">
      {checks.map((check) => {
        const running = actions.busy === check.busy;
        // A running check is what holds the browser: it reads "Checking…", not "busy".
        const waitsForBrowser = browserBusy !== null && !running;
        const reason = actions.readonly ? READONLY_TEXT : waitsForBrowser ? browserBusyText(browserBusy) : undefined;
        return (
          <Button
            key={check.busy}
            type="button"
            variant="soft"
            size="sm"
            disabled={busy || actions.readonly || waitsForBrowser}
            aria-busy={running ? true : undefined}
            title={reason}
            className={DISABLED_WITH_REASON}
            onClick={check.run}
          >
            {running ? <><Spinner />{check.running}</> : check.label}
          </Button>
        );
      })}
      <SnoozeGroup disabled={busy} onSnooze={actions.onSnooze} />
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
    ? (step.unsentCount ?? 1) > 1 ? `${step.unsentCount} drafts · never sent` : 'Never sent'
    : failed
      ? 'Failed'
      : null;
  const draftOnly = step.kind === 'message' && step.sent === undefined;

  return (
    <div data-tone={step.kind} className={text === null || text.trim() === '' ? '[&>div]:justify-center [&>div>span]:ml-0 [&>p]:text-center' : undefined}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className={text !== null && text.trim() !== '' && (step.kind === 'message' || step.kind === 'reply' || step.kind === 'external') && !failed && !draftOnly ? 'sr-only' : 'text-xs text-ink-muted'}>{stepTitle(step)}</span>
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
            className="inline-flex max-w-full items-center gap-0.5 truncate rounded text-xs text-muted-foreground hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            title={`Open ${campaign.company} campaign`}
          >
            {campaign.company}
          </button>
        ) : null}
        <span className={cn('shrink-0 text-xs text-muted-foreground', step.kind !== 'reply' && 'ml-auto')}>{isUndated(step) ? 'date unknown' : <time dateTime={step.at} title={formatAge(step.at, at)}>{new Date(step.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</time>}</span>
      </div>
      {text === null || text.trim() === '' ? (
        step.kind === 'invite' && step.sent !== undefined ? (
          <p className="mt-1 text-xs text-muted-foreground">Sent without a note.</p>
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
        <p className="mt-1 text-xs text-coral-ink">{step.sent.error}</p>
      ) : null}
      {step.unsentCount !== undefined && step.unsentCount > 1 ? (
        <p className="mt-1 text-xs text-muted-foreground">
          Showing the latest of {step.unsentCount} drafts.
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
        'mt-1.5 w-fit max-w-[85%] rounded-2xl border px-3.5 py-2.5',
        tone !== 'reply' && 'ml-auto',
        tone === 'reply'
          ? 'border-line'
          : tone === 'failed'
            ? 'border-transparent bg-coral-soft'
            : tone === 'draft'
              ? 'border-dashed border-line'
              : 'border-transparent bg-surface-2',
      )}
    >
      <p className={tone === 'draft' || tone === 'failed' ? cn('mb-0.5 text-xs font-medium', tone === 'failed' ? 'text-coral-ink' : 'text-muted-foreground') : 'sr-only'}>{label}</p>
      <p
        className={cn(
          'whitespace-pre-wrap text-sm leading-6',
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
          className="mt-1 rounded text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {expanded ? 'Show less' : 'Show full text'}
        </button>
      ) : null}
    </div>
  );
}
