import type { InboxRow } from '../browser/parsers.js';
import type { Interaction, Person } from '../types.js';

export interface InboxDetection {
  personId: string;
  campaignId: string | undefined;
  /** The name exactly as LinkedIn listed it. */
  name: string;
  snippet: string;
  dateLabel: string;
}

const fold = (value: string): string => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** "Yousuf J." -> { first: "yousuf", initial: "j" }; a one-word name has no initial. */
function displayName(name: string): { first: string; initial: string | null } {
  const parts = fold(name).replace(/\./g, '').split(/\s+/).filter(Boolean);
  return { first: parts[0] ?? '', initial: parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? null) : null };
}

function matches(display: { first: string; initial: string | null }, person: Person): boolean {
  const parts = fold(person.name).replace(/\./g, '').split(/\s+/).filter(Boolean);
  if (parts[0] !== display.first) return false;
  if (display.initial === null) return true;
  return (parts.length > 1 ? parts[parts.length - 1]?.[0] : undefined) === display.initial;
}

/**
 * Turn the Messaging list into "this person replied" detections. Only incoming, one-to-one conversations with
 * a connected person you have already messaged are considered, and an ambiguous name is skipped rather than
 * guessed. Rows that match nobody are dropped here: nothing about them is returned or stored.
 */
export function matchInboxReplies(
  rows: readonly InboxRow[],
  people: readonly Person[],
  interactions: readonly Interaction[],
): { detections: InboxDetection[]; ambiguous: number } {
  const lastSend = new Map<string, Interaction>();
  for (const interaction of interactions) {
    if (interaction.type !== 'message_sent' || interaction.outcome !== 'ok' || interaction.personId === undefined) continue;
    const previous = lastSend.get(interaction.personId);
    if (previous === undefined || interaction.at > previous.at) lastSend.set(interaction.personId, interaction);
  }
  const candidates = people.filter((person) => person.relationship === 'connected' && lastSend.has(person.id));
  const seen = new Set(
    interactions.filter((i) => i.type === 'reply_detected' && i.personId !== undefined)
      .map((i) => `${i.personId}|${i.text ?? ''}|${i.dateLabel ?? ''}`),
  );

  const detections: InboxDetection[] = [];
  let ambiguous = 0;
  for (const row of rows) {
    if (row.direction !== 'in' || row.group) continue;
    const display = displayName(row.name);
    const found = candidates.filter((person) => matches(display, person));
    if (found.length === 0) continue;
    if (found.length > 1) { ambiguous += 1; continue; }
    const person = found[0] as Person;
    if (seen.has(`${person.id}|${row.snippet}|${row.dateLabel}`)) continue;
    detections.push({ personId: person.id, campaignId: lastSend.get(person.id)?.campaignId, name: row.name, snippet: row.snippet, dateLabel: row.dateLabel });
  }
  return { detections, ambiguous };
}
