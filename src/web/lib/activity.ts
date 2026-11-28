import { stageTimeline } from './board.js';
import { isSchedulerSkipNote } from '../../shared/markers.js';
import type { PersonInteractionRow } from '../../shared/api-contract.js';

export type ChipTone = 'mint' | 'accent' | 'sky' | 'sun' | 'coral' | 'mute';
export type ChipGlyph = 'megaphone' | 'check' | 'phone' | 'building' | 'award' | 'x' | 'archive' | 'user-plus' | 'user-check' | 'send' | 'edit' | 'reply' | 'undo' | 'note' | 'moon' | 'alert';

/** One compact record of something that happened: what, when, and how it went. `label` is the chip text, "Applied, Oct 21". */
export interface ActivityChip {
  key: string;
  /** What happened, without the date. */
  name: string;
  label: string;
  tone: ChipTone;
  glyph: ChipGlyph;
  /** The full date and time, for the tooltip. */
  title: string;
}

/** "Oct 21", in the reader's zone, the same way the timeline writes its dates. A time that cannot be read says "n/a". */
export function shortDay(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? 'n/a' : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** Whether an outside message's `at` can be shown as when it was sent. A record that does not say (an older export) is not trusted, the same rule as contact. */
export const isUndatedOutside = (row: Pick<PersonInteractionRow, 'type' | 'dateKnown'>): boolean => row.type === 'message_external' && row.dateKnown !== true;

const fullTime = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? 'n/a' : date.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
};

const STAGE_LOOK: Record<string, { tone: ChipTone; glyph: ChipGlyph }> = {
  campaign_started: { tone: 'sky', glyph: 'megaphone' },
  applied: { tone: 'mint', glyph: 'check' },
  phone_screen: { tone: 'accent', glyph: 'phone' },
  onsite: { tone: 'accent', glyph: 'building' },
  offer: { tone: 'mint', glyph: 'award' },
  rejected: { tone: 'coral', glyph: 'x' },
  skipped: { tone: 'mute', glyph: 'archive' },
};

/** The stage history as chips, oldest first. It reads the same cleaned history as the timeline below it (an Undo is not a stage). */
export function stageChips(history: readonly { status: string; at: string }[], now: Date): ActivityChip[] {
  return stageTimeline(history, now).map((segment, i) => {
    const look = STAGE_LOOK[segment.status] ?? { tone: 'mute' as const, glyph: 'check' as const };
    return { key: `${segment.at}-${i}`, name: segment.label, label: `${segment.label}, ${shortDay(segment.at)}`, tone: look.tone, glyph: look.glyph, title: fullTime(segment.at) };
  });
}

/** "3 stages, latest Applied". */
export function stageSummary(chips: readonly ActivityChip[]): string {
  const last = chips[chips.length - 1];
  if (last === undefined) return '';
  return `${chips.length} ${chips.length === 1 ? 'stage' : 'stages'}, latest ${last.name}`;
}

interface InteractionLook { name: string; failed?: string; tone: ChipTone; glyph: ChipGlyph }
const INTERACTION_LOOK: Record<string, InteractionLook> = {
  invite_prepared: { name: 'Invite drafted', tone: 'mute', glyph: 'edit' },
  invite_sent: { name: 'Invite sent', failed: 'Invite failed', tone: 'sky', glyph: 'user-plus' },
  accept_detected: { name: 'Invite accepted', tone: 'mint', glyph: 'user-check' },
  message_prepared: { name: 'Draft prepared', tone: 'mute', glyph: 'edit' },
  message_sent: { name: 'Message sent', failed: 'Message failed', tone: 'accent', glyph: 'send' },
  message_external: { name: 'Sent on LinkedIn', tone: 'accent', glyph: 'send' },
  reply_logged: { name: 'Reply received', tone: 'mint', glyph: 'reply' },
  reply_detected: { name: 'Reply received', tone: 'mint', glyph: 'reply' },
  reply_cleared: { name: 'Reply handled', tone: 'mute', glyph: 'undo' },
  draft_cleared: { name: 'Draft cleared', tone: 'mute', glyph: 'undo' },
  followup_cleared: { name: 'Follow-up cleared', tone: 'mute', glyph: 'undo' },
  snoozed: { name: 'Snoozed', tone: 'sun', glyph: 'moon' },
  snooze_cleared: { name: 'Snooze ended', tone: 'mute', glyph: 'moon' },
  note: { name: 'Note added', tone: 'sun', glyph: 'note' },
};

/** At most this many chips show; the rest are counted as "earlier". */
export const MAX_INTERACTION_CHIPS = 12;

export interface InteractionChips { chips: ActivityChip[]; earlier: number; summary: string }

/**
 * A person's logged interactions as chips, oldest first, newest kept when there are many. Searches and the scheduler's skip marker are
 * bookkeeping and stay out. A draft that was sent is not listed twice: the send stands for both.
 */
export function interactionChips(interactions: readonly PersonInteractionRow[]): InteractionChips {
  const sentApprovals = new Set(interactions.flatMap((row) => ((row.type === 'invite_sent' || row.type === 'message_sent') && row.approvalId !== null ? [row.approvalId] : [])));
  const rows = interactions
    .filter((row) => INTERACTION_LOOK[row.type] !== undefined && !isSchedulerSkipNote(row))
    .filter((row) => !((row.type === 'invite_prepared' || row.type === 'message_prepared') && row.approvalId !== null && sentApprovals.has(row.approvalId)))
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const all = rows.map((row): ActivityChip => {
    const look = INTERACTION_LOOK[row.type] as InteractionLook;
    const failed = row.outcome === 'error';
    const name = failed ? look.failed ?? `${look.name}, failed` : look.name;
    // The sync time of an undated outside message is when it was seen, not when it was sent: never shown as a date.
    const undated = isUndatedOutside(row);
    return { key: row.id, name, label: `${name}, ${undated ? 'date unknown' : shortDay(row.at)}`, tone: failed ? 'coral' : look.tone, glyph: failed ? 'alert' : look.glyph, title: undated ? 'Date unknown' : fullTime(row.at) };
  });
  const sent = rows.filter((row) => row.type === 'message_sent' && row.outcome !== 'error').length;
  // Outside messages are counted apart: they are not sends the app made.
  const outside = rows.filter((row) => row.type === 'message_external' && row.outcome !== 'error').length;
  const replies = rows.filter((row) => row.type === 'reply_logged' || row.type === 'reply_detected').length;
  const failed = rows.filter((row) => row.outcome === 'error').length;
  const parts = [`${rows.length} ${rows.length === 1 ? 'event' : 'events'}`];
  if (sent > 0) parts.push(`${sent} ${sent === 1 ? 'message' : 'messages'} sent`);
  if (outside > 0) parts.push(`${outside} sent on LinkedIn`);
  if (replies > 0) parts.push(`${replies} ${replies === 1 ? 'reply' : 'replies'}`);
  if (failed > 0) parts.push(`${failed} failed`);
  const earlier = Math.max(0, all.length - MAX_INTERACTION_CHIPS);
  return { chips: all.slice(earlier), earlier, summary: rows.length === 0 ? '' : parts.join(', ') };
}
