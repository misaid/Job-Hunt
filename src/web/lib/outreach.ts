import type { RungEntry, RungKey, RungsPayload } from '../../shared/analytics-contract.js';
import type { PersonInteractionRow } from '../../shared/api-contract.js';

/** The queue groups, most urgent first: a waiting reply outranks everything. */
export const QUEUE_GROUPS: readonly { rung: RungKey; label: string; tone: 'mint' | 'violet' | 'sun' }[] = [
  { rung: 'replied_awaiting', label: 'Replied, your turn', tone: 'mint' },
  { rung: 'accepted_not_messaged', label: 'Accepted, say hi', tone: 'violet' },
  { rung: 'drafted_unsent', label: 'Drafts ready', tone: 'violet' },
  { rung: 'followups_due', label: 'Follow-ups due', tone: 'sun' },
];

export interface QueueGroup {
  rung: RungKey;
  label: string;
  tone: 'mint' | 'violet' | 'sun';
  entries: (RungEntry & { personId: string })[];
}

/** The people who need you, grouped. Entries without a person and people skipped this session are left out. */
export function queueFromRungs(rungs: RungsPayload, skipped: ReadonlySet<string>): QueueGroup[] {
  const groups: QueueGroup[] = [];
  const listed = new Set<string>();
  for (const spec of QUEUE_GROUPS) {
    const source = rungs.groups.find((group) => group.rung === spec.rung);
    const entries = (source?.entries ?? []).filter(
      (entry): entry is RungEntry & { personId: string } => entry.personId !== undefined && !skipped.has(entry.personId) && !listed.has(entry.personId),
    );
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
  /** A message someone wrote, or a summary you logged with log_reply (which is not a message). */
  kind: 'message' | 'summary';
  /** LinkedIn's own time label for a message read from the thread, such as "1:47 PM". */
  label?: string;
  /** For a logged reply: the sentiment it was logged with. */
  sentiment?: 'positive' | 'neutral' | 'negative' | null;
}

/** People whose reply is waiting, which is what the Outreach tab badge counts. */
export function waitingReplyCount(rungs: RungsPayload): number {
  return rungs.groups.find((group) => group.rung === 'replied_awaiting')?.entries.filter((entry) => entry.personId !== undefined).length ?? 0;
}

/** The delivered conversation, oldest first. Drafts and failed sends are not part of it. */
export function bubbles(interactions: readonly PersonInteractionRow[]): Bubble[] {
  return interactions
    .filter((row) => row.outcome === 'ok' && row.text !== null && row.text !== ''
      && (row.type === 'invite_sent' || row.type === 'message_sent' || row.type === 'reply_logged' || row.type === 'reply_detected'))
    .map((row) => ({
      id: row.id,
      direction: row.type === 'reply_logged' || row.type === 'reply_detected' ? 'in' as const : 'out' as const,
      text: row.text ?? '',
      at: row.at,
      unopened: row.type === 'reply_detected',
      kind: row.type === 'reply_logged' ? 'summary' as const : 'message' as const,
      sentiment: row.sentiment,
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
  /** Summaries you logged with log_reply. They are notes about a reply, not messages. */
  notes: Bubble[];
  /** True when `messages` is the whole thread as read by check_replies. */
  full: boolean;
  readAt: string | null;
}

/**
 * Build the conversation for one person. With a saved thread it is the whole thing, plus any reply seen in the
 * inbox list after the thread was read. Without one it is your sends and inbox previews. A logged summary is never
 * mixed in with the messages.
 */
export function conversation(
  interactions: readonly PersonInteractionRow[],
  thread: { readAt: string; messages: readonly { direction: 'in' | 'out'; text: string; atText?: string }[] } | null,
): Conversation {
  const all = bubbles(interactions);
  const notes = all.filter((bubble) => bubble.kind === 'summary');
  const others = all.filter((bubble) => bubble.kind === 'message');
  if (thread === null) return { messages: others, notes, full: false, readAt: null };
  const saved: Bubble[] = thread.messages.map((message, index) => ({
    id: `thread-${index}`,
    direction: message.direction,
    text: message.text,
    at: thread.readAt,
    unopened: false,
    kind: 'message' as const,
    ...(message.atText === undefined ? {} : { label: message.atText }),
  }));
  const newer = others.filter((bubble) => bubble.unopened && bubble.at > thread.readAt);
  return { messages: [...saved, ...newer], notes, full: true, readAt: thread.readAt };
}
