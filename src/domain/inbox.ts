import type { InboxRow } from '../browser/parsers.js';
import type { Interaction, Person, Target } from '../types.js';

export interface InboxDetection {
  personId: string;
  campaignId: string | undefined;
  /** The name exactly as LinkedIn listed it. */
  name: string;
  snippet: string;
  dateLabel: string;
}

const fold = (value: string): string => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/**
 * LinkedIn lists a name as the person set it: "Yousuf J." (an initial), "Dana Reed" (a full name) or "Dana".
 * `last` is the whole last name when one was shown, and `initial` is its first letter.
 */
function displayName(name: string): { first: string; last: string | null; initial: string | null } {
  const parts = fold(name).split(/\s+/).filter(Boolean);
  const first = (parts[0] ?? '').replace(/\./g, '');
  const lastRaw = parts.length > 1 ? (parts[parts.length - 1] as string) : null;
  if (lastRaw === null) return { first, last: null, initial: null };
  const bare = lastRaw.replace(/\./g, '');
  const isInitial = lastRaw.endsWith('.') || bare.length <= 1;
  return { first, last: isInitial ? null : bare, initial: bare[0] ?? null };
}

function matches(display: { first: string; last: string | null; initial: string | null }, person: Person): boolean {
  const parts = fold(person.name).replace(/\./g, '').split(/\s+/).filter(Boolean);
  if (parts[0] !== display.first) return false;
  if (display.initial === null) return true;
  const last = parts.length > 1 ? parts[parts.length - 1] : undefined;
  if (last === undefined) return false;
  return display.last === null ? last[0] === display.initial : last === display.last;
}

/** A label that LinkedIn later replaces with a calendar date: a time of day or a weekday name. */
function isRelativeLabel(label: string | undefined): boolean {
  if (label === undefined) return false;
  const text = label.trim();
  return /^\d{1,2}:\d{2}\s*(am|pm)?$/i.test(text) || /^(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?$/i.test(text) || /^(today|yesterday)$/i.test(text);
}

/**
 * Turn the Messaging list into "this person replied" detections. Only incoming, one-to-one conversations with
 * a connected person you track (messaged, or a campaign target who may write first) are considered, and an ambiguous name is skipped rather than
 * guessed. Rows that match nobody are dropped here: nothing about them is returned or stored.
 */
export function matchInboxReplies(
  rows: readonly InboxRow[],
  people: readonly Person[],
  interactions: readonly Interaction[],
  targets: readonly Target[] = [],
): { detections: InboxDetection[]; ambiguous: number } {
  const lastSend = new Map<string, Interaction>();
  for (const interaction of interactions) {
    if (interaction.type !== 'message_sent' || interaction.outcome !== 'ok' || interaction.personId === undefined) continue;
    const previous = lastSend.get(interaction.personId);
    if (previous === undefined || interaction.at > previous.at) lastSend.set(interaction.personId, interaction);
  }
  const bestTarget = new Map<string, Target>();
  for (const target of targets) {
    const previous = bestTarget.get(target.personId);
    if (previous === undefined || target.score > previous.score) bestTarget.set(target.personId, target);
  }
  const candidates = people.filter((person) => person.relationship === 'connected' && (lastSend.has(person.id) || bestTarget.has(person.id)));
  const seen = new Set(
    interactions.filter((i) => i.type === 'reply_detected' && i.personId !== undefined)
      .map((i) => `${i.personId}|${i.text ?? ''}|${i.dateLabel ?? ''}`),
  );

  // LinkedIn shows a message's age as a time of day ("9:21 PM") or a weekday ("Mon") and later relabels the very
  // same message as a date ("Nov 24"). A reply recorded under one of those short-lived labels is still the
  // same reply when only the label changed, provided you have not messaged them since. Without this, every
  // inbox check after the relabel recorded it again and put a person you had already cleared back in Replied.
  const agedReplies = new Map<string, Interaction[]>();
  for (const i of interactions) {
    if (i.type !== 'reply_detected' || i.personId === undefined || !isRelativeLabel(i.dateLabel)) continue;
    const list = agedReplies.get(i.personId);
    if (list === undefined) agedReplies.set(i.personId, [i]); else list.push(i);
  }
  const relabelled = (personId: string, snippet: string, label: string): boolean => {
    if (isRelativeLabel(label)) return false;
    const sendAt = lastSend.get(personId)?.at;
    return (agedReplies.get(personId) ?? []).some((i) => i.text === snippet && (sendAt === undefined || sendAt < i.at));
  };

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
    if (relabelled(person.id, row.snippet, row.dateLabel)) continue;
    detections.push({ personId: person.id, campaignId: lastSend.get(person.id)?.campaignId ?? bestTarget.get(person.id)?.campaignId, name: row.name, snippet: row.snippet, dateLabel: row.dateLabel });
  }
  return { detections, ambiguous };
}
