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
}

/** The delivered conversation, oldest first. Drafts and failed sends are not part of it. */
export function bubbles(interactions: readonly PersonInteractionRow[]): Bubble[] {
  return interactions
    .filter((row) => row.outcome === 'ok' && row.text !== null && row.text !== ''
      && (row.type === 'invite_sent' || row.type === 'message_sent' || row.type === 'reply_logged'))
    .map((row) => ({ id: row.id, direction: row.type === 'reply_logged' ? 'in' as const : 'out' as const, text: row.text ?? '', at: row.at }))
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
