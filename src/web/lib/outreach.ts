import type { RungEntry, RungKey, RungsPayload } from '../../shared/analytics-contract.js';
import type { PersonInteractionRow, VariantPayload } from '../../shared/api-contract.js';
import type { ThreadMessage } from '../../types.js';

/** An accept from the last this-many days is a fresh one to say hi to; an older one is just a connection you can message. */
export const FRESH_ACCEPT_DAYS = 7;

type QueueTone = 'mint' | 'accent' | 'sun';
type QueueGroupId = 'replied_awaiting' | 'accepted_fresh' | 'connected_stale' | 'drafted_unsent' | 'followups_due';

/**
 * The queue groups, most urgent first: a waiting reply outranks everything. The server's one accepted rung shows as
 * two groups, split by how long ago the accept was seen (`fresh`).
 */
export const QUEUE_GROUPS: readonly { id: QueueGroupId; rung: RungKey; label: string; tone: QueueTone; fresh?: boolean }[] = [
  { id: 'replied_awaiting', rung: 'replied_awaiting', label: 'Replied, your turn', tone: 'mint' },
  { id: 'accepted_fresh', rung: 'accepted_not_messaged', label: 'Accepted, say hi', tone: 'accent', fresh: true },
  { id: 'connected_stale', rung: 'accepted_not_messaged', label: 'Already connected', tone: 'accent', fresh: false },
  { id: 'drafted_unsent', rung: 'drafted_unsent', label: 'Drafts ready', tone: 'accent' },
  { id: 'followups_due', rung: 'followups_due', label: 'Follow-ups due', tone: 'sun' },
];

export interface QueueGroup {
  /** Tells the two accepted groups apart (they share a rung); also the React key. */
  id: QueueGroupId;
  rung: RungKey;
  label: string;
  tone: QueueTone;
  entries: (RungEntry & { personId: string })[];
}

export type DirectorySort = 'recent' | 'oldest' | 'needs-reply';
export interface DirectoryEntry extends RungEntry {
  personId: string;
  /** The stage this person was last seen at, for the row's quiet label. */
  groupLabel: string;
  /** A separate search field: a rung's subtitle is often a snippet, not the company. Missing on older summaries. */
  company?: string | null;
}

/** The reply-first order used by "needs reply": a waiting reply outranks a draft, then a new connection, then a follow-up. */
const REPLY_PRIORITY: readonly RungKey[] = ['replied_awaiting', 'drafted_unsent', 'accepted_not_messaged', 'followups_due'];

/**
 * Every tracked person in the summary, once, for Outreach's All view. The focused queue is deliberately narrow; this
 * is the same data seen as a directory: newest activity first by default, searchable by name or company, and sortable.
 * Snoozed people are included, marked as such, so a conversation does not disappear just because it is on pause.
 */
export function peopleFromRungs(rungs: RungsPayload, search = '', sort: DirectorySort = 'recent'): DirectoryEntry[] {
  // The stage belongs to the rung; the person's name, company and activity belong to the directory. Keeping them apart
  // matters because a waiting reply's subtitle is the reply, not "Engineer · Acme".
  const stages = new Map<string, { rung: RungKey; label: string; entry: RungEntry }>();
  const remember = (personId: string, rung: RungKey, label: string, entry: RungEntry): void => {
    const seen = stages.get(personId);
    if (seen === undefined || Date.parse(entry.at) >= Date.parse(seen.entry.at)) stages.set(personId, { rung, label, entry });
  };
  for (const group of rungs.groups) {
    for (const entry of group.entries) {
      if (entry.personId !== undefined) remember(entry.personId, entry.rung, group.label, entry);
    }
  }
  for (const entry of rungs.snoozed ?? []) {
    stages.set(entry.personId, {
      rung: entry.rung, label: 'Snoozed',
      entry: { rung: entry.rung, personId: entry.personId, title: entry.title, subtitle: entry.subtitle, at: entry.at, mediaKey: null },
    });
  }
  const byPerson = new Map<string, DirectoryEntry>();
  if (rungs.directory !== undefined && rungs.directory.length > 0) {
    for (const base of rungs.directory) {
      const stage = stages.get(base.personId);
      byPerson.set(base.personId, {
        ...(stage?.entry ?? {}),
        rung: stage?.rung ?? 'high_score_uncontacted',
        personId: base.personId,
        title: base.title,
        subtitle: base.subtitle,
        company: base.company,
        at: base.at,
        mediaKey: base.mediaKey,
        groupLabel: stage?.label ?? 'Conversation',
      });
    }
  }
  // Older summaries have no directory. Keep working from their rungs, and never lose a person a new payload's directory missed.
  for (const group of rungs.groups) {
    for (const entry of group.entries) {
      if (entry.personId === undefined || byPerson.has(entry.personId)) continue;
      byPerson.set(entry.personId, { ...entry, personId: entry.personId, groupLabel: group.label });
    }
  }
  for (const entry of rungs.snoozed ?? []) {
    if (!byPerson.has(entry.personId)) byPerson.set(entry.personId, { ...entry, mediaKey: null, groupLabel: 'Snoozed' });
  }
  const needle = search.trim().toLowerCase();
  const rows = [...byPerson.values()].filter((entry) => needle === '' || `${entry.title} ${entry.subtitle} ${entry.company ?? ''}`.toLowerCase().includes(needle));
  const time = (entry: DirectoryEntry): number => {
    const parsed = Date.parse(entry.at);
    return Number.isNaN(parsed) ? 0 : parsed;
  };
  rows.sort((a, b) => {
    if (sort === 'oldest') return time(a) - time(b);
    if (sort === 'needs-reply') {
      const pa = REPLY_PRIORITY.indexOf(a.rung);
      const pb = REPLY_PRIORITY.indexOf(b.rung);
      const rankA = pa === -1 ? REPLY_PRIORITY.length : pa;
      const rankB = pb === -1 ? REPLY_PRIORITY.length : pb;
      if (rankA !== rankB) return rankA - rankB;
    }
    return time(b) - time(a);
  });
  return rows;
}

const DAY_MS = 86_400_000;

/** Whether the accept was seen within the last FRESH_ACCEPT_DAYS. No (or an unreadable) acceptedAt is not fresh. */
function isFreshAccept(entry: RungEntry, now: number): boolean {
  if (entry.acceptedAt === undefined) return false;
  const at = Date.parse(entry.acceptedAt);
  return !Number.isNaN(at) && now - at <= FRESH_ACCEPT_DAYS * DAY_MS;
}

/** The people who need you, grouped. Entries without a person and people skipped this session are left out. */
export function queueFromRungs(rungs: RungsPayload, skipped: ReadonlySet<string>, now: number = Date.now()): QueueGroup[] {
  const groups: QueueGroup[] = [];
  const listed = new Set<string>();
  for (const { fresh, ...spec } of QUEUE_GROUPS) {
    const source = rungs.groups.find((group) => group.rung === spec.rung);
    const entries = (source?.entries ?? [])
      .filter((entry) => fresh === undefined || isFreshAccept(entry, now) === fresh)
      .filter((entry): entry is RungEntry & { personId: string } => entry.personId !== undefined && !skipped.has(entry.personId) && !listed.has(entry.personId))
      .map((entry) => (spec.id === 'connected_stale' ? { ...entry, detail: 'can message now' } : entry));
    for (const entry of entries) listed.add(entry.personId);
    if (entries.length > 0) groups.push({ ...spec, entries });
  }
  return groups;
}

export interface Bubble {
  id: string;
  direction: 'in' | 'out';
  text: string;
  at: string;
  /** True for a reply known only from the inbox list preview: the full thread has not been read. */
  unopened: boolean;
  /** LinkedIn's own time label for a message read from the thread, such as "1:47 PM". Also "date unknown" for an outside message nothing could date. */
  label?: string;
  /** Where an outgoing message was sent from. Absent on a legacy message and on an incoming one. */
  source?: 'app' | 'linkedin';
  /** An app message linked to a send that is still unconfirmed (or failed): it must not read as sent from the app. */
  unconfirmed?: true;
  /** The day heading LinkedIn showed above the message. Messages without one are not grouped. */
  dayLabel?: string;
  attachments?: { name: string }[];
  /** Older history than this message was not loaded. */
  gapBefore?: true;
}

/** What a bubble says in place of a time when an outside message cannot be dated: never the time of the sync. */
export const DATE_UNKNOWN = 'date unknown';
/** The same for an app message whose send record cannot be found: the thread read time is not when it was sent. */
export const TIME_UNKNOWN = 'time unknown';

/** People whose reply is waiting, which is what the Outreach tab badge counts. */
export function waitingReplyCount(rungs: RungsPayload): number {
  return rungs.groups.find((group) => group.rung === 'replied_awaiting')?.entries.filter((entry) => entry.personId !== undefined).length ?? 0;
}

/** The delivered conversation, oldest first. Drafts and failed sends are not part of it. */
export function bubbles(interactions: readonly PersonInteractionRow[]): Bubble[] {
  return interactions
    .filter((row) => row.outcome === 'ok' && row.text !== null && row.text !== ''
      && (row.type === 'invite_sent' || row.type === 'message_sent' || row.type === 'message_external' || row.type === 'reply_detected'))
    .map((row) => ({
      id: row.id,
      direction: row.type === 'reply_detected' ? 'in' as const : 'out' as const,
      text: row.text ?? '',
      at: row.at,
      unopened: row.type === 'reply_detected',
      ...(row.type === 'message_external' ? { source: 'linkedin' as const, ...(row.dateKnown === true ? {} : { label: DATE_UNKNOWN }) } : {}),
    }))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** The newest prepared message that nothing has sent or cleared since. */
export function currentDraft(interactions: readonly PersonInteractionRow[]): { text: string; at: string } | null {
  const ordered = [...interactions].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  for (const row of ordered) {
    if (row.type === 'message_sent' || row.type === 'draft_cleared') return null;
    if (row.type === 'message_prepared') {
      const text = row.draftText ?? row.text;
      return text === null || text === '' ? null : { text, at: row.at };
    }
  }
  return null;
}

export interface Conversation {
  /** What was said, oldest first: the whole saved thread when there is one, else your sends and inbox previews. */
  messages: Bubble[];
  /** True when `messages` is the whole thread as read by check_replies. */
  full: boolean;
  readAt: string | null;
  /** The overall sentiment of the whole saved thread, once it has been rated. */
  sentiment: 'positive' | 'neutral' | 'negative' | null;
}

/**
 * Build the conversation for one person. With a saved thread it is the whole thing, plus any reply seen in the
 * inbox list after the thread was read. Without one it is your sends and inbox previews. Only real messages appear;
 * nothing logged by hand is shown as text.
 */
export function conversation(
  interactions: readonly PersonInteractionRow[],
  thread: { readAt: string; sentiment?: 'positive' | 'neutral' | 'negative' | null; messages: readonly ThreadMessage[] } | null,
): Conversation {
  const others = bubbles(interactions);
  if (thread === null) return { messages: others, full: false, readAt: null, sentiment: null };
  // An outside message is dated by the record the sync made for it, which says whether its time is real or only the sync time.
  const outside = new Map(interactions.flatMap((row) => (row.type === 'message_external' && row.threadKey !== undefined ? [[row.threadKey, row] as const] : [])));
  const sends = new Map(interactions.map((row) => [row.id, row] as const));
  const saved: Bubble[] = thread.messages.map((message, index) => {
    const record = message.id === undefined ? undefined : outside.get(message.id);
    const undated = message.source === 'linkedin' && message.at === undefined && (record === undefined || record.dateKnown !== true);
    // An app message is dated by the send it is linked to; without that or a time of its own, the read time must not stand in for it.
    // A linked send that is not `ok` (still unconfirmed, or failed) is not a delivered send: the message is marked unconfirmed and takes no
    // date from it.
    const linkedSend = message.source === 'app' && message.interactionId !== undefined ? sends.get(message.interactionId) : undefined;
    const unconfirmed = linkedSend !== undefined && linkedSend.outcome !== 'ok';
    const send = unconfirmed ? undefined : linkedSend;
    const appUnknown = message.source === 'app' && message.at === undefined && message.atText === undefined && send === undefined;
    const label = message.atText ?? (undated ? DATE_UNKNOWN : appUnknown ? TIME_UNKNOWN : undefined);
    return {
      id: `thread-${index}`,
      direction: message.direction,
      text: message.text,
      at: message.at ?? (message.source === 'linkedin' && record?.dateKnown === true ? record.at : send?.at ?? thread.readAt),
      unopened: false,
      ...(label === undefined ? {} : { label }),
      ...(message.source === undefined ? {} : { source: message.source }),
      ...(unconfirmed ? { unconfirmed: true as const } : {}),
      ...(message.dayLabel === undefined ? {} : { dayLabel: message.dayLabel }),
      ...(message.attachments === undefined || message.attachments.length === 0 ? {} : { attachments: message.attachments }),
      ...(message.gapBefore === true ? { gapBefore: true as const } : {}),
    };
  });
  const newer = others.filter((bubble) => bubble.unopened && bubble.at > thread.readAt);
  return { messages: [...saved, ...newer], full: true, readAt: thread.readAt, sentiment: thread.sentiment ?? null };
}

/** Who to open after `currentId` leaves the list (sent or skipped): the next person, else the one before, else nobody. */
export function nextAfter(ids: readonly string[], currentId: string): string | null {
  const index = ids.indexOf(currentId);
  if (index === -1) return ids[0] ?? null;
  return ids[index + 1] ?? ids[index - 1] ?? null;
}

/** One step through the list, wrapping nowhere: at either end it stays put. */
export function stepId(ids: readonly string[], currentId: string | null, delta: 1 | -1): string | null {
  if (ids.length === 0) return null;
  const index = currentId === null ? -1 : ids.indexOf(currentId);
  if (index === -1) return ids[0] ?? null;
  return ids[Math.min(ids.length - 1, Math.max(0, index + delta))] ?? null;
}

/** The triage bar: how many are handled out of everyone who needed you this session. */
export function triageProgress(handled: number, remaining: number): { handled: number; total: number; percent: number } {
  const total = handled + remaining;
  return { handled, total, percent: total === 0 ? 100 : Math.round((handled / total) * 100) };
}

/** Whether a keypress is meant for a text field, where letters must stay letters. */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as { tagName?: string; isContentEditable?: boolean } | null;
  if (el === null || typeof el.tagName !== 'string') return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable === true;
}

export type TriageKey = 'next' | 'prev' | 'read' | 'review' | 'skip';
const TRIAGE_KEYS: Record<string, TriageKey> = { j: 'next', k: 'prev', d: 'read', r: 'review', s: 'skip' };

/** The triage action for a key, or null when it is not one (or a modifier is held). */
export function triageAction(key: string, mods: { ctrl: boolean; meta: boolean; alt: boolean }): TriageKey | null {
  if (mods.ctrl || mods.meta || mods.alt) return null;
  return TRIAGE_KEYS[key.toLowerCase()] ?? null;
}

/** "back tomorrow", "back Fri" or "back Nov 19": when a snoozed person returns, in words. */
export function backLabel(until: string, now: Date): string {
  const at = new Date(until);
  const days = (at.getTime() - now.getTime()) / 86_400_000;
  if (days <= 1.5) return 'back tomorrow';
  if (days < 5) return `back ${at.toLocaleDateString('en-US', { weekday: 'short' })}`;
  return `back ${at.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
}

/** Snooze lengths offered on the Outreach pane and the person page. The S key uses the first one. */
export const SNOOZE_CHOICES = [{ days: 1, label: 'Tomorrow' }, { days: 3, label: 'In 3 days' }, { days: 7, label: 'Next week' }] as const;

/** A variant's reply rate is only worth showing, and ranking by, once it has at least this many sends. */
export const MIN_SENDS_FOR_RATE = 5;

/** Whether a variant has enough sends for its reply rate to mean something. */
export function hasReplyRate(variant: VariantPayload): boolean {
  return variant.stats !== null && variant.stats.sent >= MIN_SENDS_FOR_RATE;
}

const byCode = (a: VariantPayload, b: VariantPayload): number => a.code.localeCompare(b.code, 'en', { numeric: true });

/**
 * The first-message variants in the order the say-hi picker lists them: the ones with enough sends first,
 * best reply rate on top (ties by code), then the rest by code. Other stages are left out.
 */
export function orderFirstMessageVariants(variants: VariantPayload[]): VariantPayload[] {
  const firstMessages = variants.filter((variant) => variant.stage === 'first_message');
  const rated = firstMessages.filter(hasReplyRate).sort((a, b) => (b.stats?.replyRate ?? 0) - (a.stats?.replyRate ?? 0) || byCode(a, b));
  const rest = firstMessages.filter((variant) => !hasReplyRate(variant)).sort(byCode);
  return [...rated, ...rest];
}
