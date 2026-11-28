import { createHash } from 'node:crypto';
import { normaliseText } from './inbox.js';
import type { Approval, Interaction, ThreadMessage } from '../types.js';

/** How many of the newest stored messages must be found, in order, in the scraped list to count as the shared history. */
const ANCHOR_SIZE = 3;

export interface SyncMerge {
  /** The new mirror, ids and links filled in. */
  messages: ThreadMessage[];
  /**
   * Where the shared history was found. `storedFrom` is the first stored index that was replaced, `scrapedFrom` the first scraped
   * index that was used. Without an anchor: a whole replacement is 0/0, a gap keeps every stored message (`storedFrom` is the stored length).
   */
  anchor: { found: boolean; storedFrom: number; scrapedFrom: number };
  /**
   * The scrape did not reach the stored history and did not prove it covers the whole conversation (see `mergeConversation`): older stored
   * messages were kept.
   */
  gap: boolean;
  /** App sends linked to a scraped outgoing message in this merge. */
  linked: { messageId: string; interactionId: string }[];
  /** Scraped outgoing messages used by this merge that no app send accounts for. */
  external: ThreadMessage[];
  /** Stored messages that LinkedIn no longer has. They leave the mirror; app send records are never touched. */
  removed: ThreadMessage[];
  /** The read found no messages while a mirror was stored: a failed read, so the mirror is kept and so is the time it was last read. */
  emptyRead?: true;
}

/** What a message is, for matching and for its id: its text, or its file names when it carries attachments. */
const identityText = (message: ThreadMessage): string => {
  const parts: string[] = [];
  const text = normaliseText(message.text);
  if (text !== '') parts.push(text);
  for (const attachment of message.attachments ?? []) parts.push(`[Attachment: ${attachment.name}]`);
  return parts.join(' ');
};

/** Direction plus normalised text, never a date label: "Today" and "1:47 PM" change meaning overnight. */
const keyOf = (message: ThreadMessage): string => `${message.direction}\u0000${identityText(message)}`;

/** A stable id for the nth message with this direction and text in a conversation. */
export function messageId(direction: 'in' | 'out', text: string, occurrence: number): string {
  const digest = createHash('sha256').update(`${direction}\u0000${normaliseText(text)}\u0000${occurrence}`).digest('hex');
  return `msg_${digest.slice(0, 16)}`;
}

/** The latest place where the newest stored messages sit as a contiguous, ordered run inside the scraped list. */
function findAnchor(stored: readonly ThreadMessage[], scraped: readonly ThreadMessage[]): { storedFrom: number; scrapedFrom: number } | undefined {
  const size = Math.min(ANCHOR_SIZE, stored.length);
  if (size === 0 || scraped.length < size) return undefined;
  const storedFrom = stored.length - size;
  const wanted = stored.slice(storedFrom).map(keyOf);
  const scrapedKeys = scraped.map(keyOf);
  for (let start = scraped.length - size; start >= 0; start -= 1) {
    if (wanted.every((key, offset) => scrapedKeys[start + offset] === key)) return { storedFrom, scrapedFrom: start };
  }
  return undefined;
}

/** True when the loaded messages already contain the stored history's anchor. This is the scroll stop test. */
export function hasAnchor(stored: readonly ThreadMessage[], scraped: readonly ThreadMessage[]): boolean {
  return findAnchor(stored, scraped) !== undefined;
}

/** The messages in `from` that have no counterpart in `to`, matching one-to-one by key. */
function missingFrom(from: readonly ThreadMessage[], to: readonly ThreadMessage[]): ThreadMessage[] {
  const available = new Map<string, number>();
  for (const message of to) available.set(keyOf(message), (available.get(keyOf(message)) ?? 0) + 1);
  const missing: ThreadMessage[] = [];
  for (const message of from) {
    const left = available.get(keyOf(message)) ?? 0;
    if (left > 0) available.set(keyOf(message), left - 1);
    else missing.push(message);
  }
  return missing;
}

/** Sends that a scraped outgoing message may link to: delivered ones, and the ones that ended unconfirmed. Oldest first. */
function linkableSends(sends: readonly Interaction[]): Interaction[] {
  return sends
    .filter((send) => send.type === 'message_sent' && send.text !== undefined
      && (send.outcome === 'ok' || (send.outcome === 'error' && (send.error === 'ambiguous' || send.error === 'unconfirmed'))))
    .map((send, index) => ({ send, index }))
    .sort((a, b) => (a.send.at < b.send.at ? -1 : a.send.at > b.send.at ? 1 : a.index - b.index))
    .map((entry) => entry.send);
}

/**
 * Merge a scraped conversation into the stored mirror. LinkedIn wins.
 * - Anchor found: stored messages before the anchor stay, everything from the anchor on is the scraped version.
 * - No anchor, conversation top reached, and the scrape at least as long as the mirror: the mirror is replaced whole.
 * - No anchor otherwise (cap hit, or a "top" read shorter than the mirror): the scraped window follows the old mirror with `gapBefore` on its
 *   first message, and `gap` is set. Nothing stored is removed.
 * `reachedTop` only means scrolling up loaded nothing new twice in a row, which a slow page or a selector that parses nothing new also produces.
 * A whole replacement drops every stored message the scrape lacks, so it needs more proof than that: a scrape shorter than the mirror cannot be
 * the whole conversation the mirror was built from (for example the owner edited one of the newest messages, so the anchor failed, and only the
 * visible window was read). Keeping old history next to a window is recoverable; deleting saved history is not.
 * `removed` can only be non-empty on a whole replacement: the anchor is the newest stored messages, so none can lie after it.
 * An empty mirror with the cap hit also reports `gap`, so the UI can say earlier history is not loaded.
 * Outgoing scraped messages are linked one-to-one, oldest first, to the person's sends with equal normalised text (`sends` are that
 * one person's `message_sent` interactions). Pure: nothing is read from or written to anywhere.
 */
export function mergeConversation(
  stored: readonly ThreadMessage[],
  scraped: readonly ThreadMessage[],
  sends: readonly Interaction[],
  opts: { reachedTop: boolean },
): SyncMerge {
  // An empty read is a failed read, not an emptied conversation: keep what we have.
  if (scraped.length === 0 && stored.length > 0) {
    return { messages: stored.map((message) => ({ ...message })), anchor: { found: false, storedFrom: stored.length, scrapedFrom: 0 }, gap: false, linked: [], external: [], removed: [], emptyRead: true };
  }

  const anchorFound = findAnchor(stored, scraped);
  let found = anchorFound;
  // An anchor only proves the tail matches. If the complete read also carries messages before the anchor that the
  // mirror lacks (a message sent on LinkedIn that an earlier sync missed), the tail alone would drop them. When the
  // top was reached and the read is at least as long as the mirror, the scrape can replace the mirror instead.
  let forceWhole = false;
  if (found !== undefined) {
    const pool = new Map<string, number>();
    for (const message of stored.slice(0, found.storedFrom)) {
      const key = keyOf(message);
      pool.set(key, (pool.get(key) ?? 0) + 1);
    }
    let missing = false;
    for (const message of scraped.slice(0, found.scrapedFrom)) {
      const key = keyOf(message);
      const left = pool.get(key) ?? 0;
      if (left > 0) pool.set(key, left - 1);
      else { missing = true; break; }
    }
    forceWhole = missing && opts.reachedTop && scraped.length >= stored.length;
    // The anchor was only evidence that the whole read is complete. Once we replace the whole mirror, treating it as an
    // anchor would align saved labels from the wrong end and tell the store that front-inserted messages are tail-new.
    if (forceWhole) found = undefined;
  }
  let prefix: readonly ThreadMessage[];
  let tail: readonly ThreadMessage[];
  let anchor: SyncMerge['anchor'];
  let gap = false;
  let removed: ThreadMessage[];
  // The stored messages that this merge replaces by their scraped version. A re-scraped message that is one of them keeps the source and link it
  // already had, so a message recorded as sent outside the app can never turn into a send of the app just because the texts are equal.
  let replaced: readonly ThreadMessage[] = [];
  if (found !== undefined && !forceWhole) {
    replaced = stored.slice(found.storedFrom);
    prefix = stored.slice(0, found.storedFrom);
    tail = scraped.slice(found.scrapedFrom);
    anchor = { found: true, ...found };
    removed = missingFrom(stored.slice(found.storedFrom), tail);
  } else if (forceWhole || (opts.reachedTop && scraped.length >= stored.length) || scraped.length === 0) {
    replaced = stored;
    prefix = [];
    tail = scraped;
    anchor = found !== undefined ? { found: true, ...found } : { found: false, storedFrom: 0, scrapedFrom: 0 };
    removed = missingFrom(stored, scraped);
  } else if (stored.length === 0) {
    // Nothing stored and the top was not reached: take the window, and flag that earlier history is not loaded.
    prefix = [];
    tail = scraped;
    anchor = { found: false, storedFrom: 0, scrapedFrom: 0 };
    gap = true;
    removed = [];
  } else {
    prefix = stored;
    tail = scraped;
    anchor = { found: false, storedFrom: stored.length, scrapedFrom: 0 };
    gap = true;
    removed = [];
  }

  // A send already claimed anywhere in the stored mirror is never claimed again.
  const taken = new Set<string>();
  for (const message of stored) if (message.interactionId !== undefined) taken.add(message.interactionId);
  const carryable = new Map<string, (ThreadMessage | undefined)[]>();
  for (const message of replaced) {
    if (message.direction !== 'out' || message.source === undefined) continue;
    carryable.set(keyOf(message), [...(carryable.get(keyOf(message)) ?? []), message]);
  }
  // On a whole replacement the stored mirror may have been only the newest window, and the full read adds older copies of a repeated text
  // ("Thanks!"). The saved labels belong to the newest copies, so they are handed out aligned at the newest end: the first copies of a text
  // in the tail get nothing until only as many remain as there are saved labels. With an anchor the replaced run comes first in the tail and
  // new messages follow it, so oldest-first is right there.
  if (found === undefined) {
    const copies = new Map<string, number>();
    for (const message of tail) if (message.direction === 'out') copies.set(keyOf(message), (copies.get(keyOf(message)) ?? 0) + 1);
    for (const [key, saved] of carryable) {
      const extra = (copies.get(key) ?? 0) - saved.length;
      if (extra > 0) carryable.set(key, [...Array.from({ length: extra }, () => undefined), ...saved]);
      else if (extra < 0) carryable.set(key, saved.slice(-extra));
    }
  }
  const available = linkableSends(sends).filter((send) => !taken.has(send.id));

  // In gap mode the scraped window may overlap the kept prefix (for example the newest stored message was deleted or edited on LinkedIn,
  // so the anchor never matched). An outgoing message whose direction and text already occur in the prefix is then not reported as sent
  // outside the app and gets no link claim: it stays in the window as it was scraped. This can under-report an outside message that
  // repeats earlier text, accepted because a false "sent outside the app" record is worse than a missed one.
  const prefixKeys = gap ? new Set(prefix.map(keyOf)) : new Set<string>();

  const seen = new Map<string, number>();
  const occurrenceOf = (message: ThreadMessage): number => {
    const key = keyOf(message);
    const count = seen.get(key) ?? 0;
    seen.set(key, count + 1);
    return count;
  };

  const messages: ThreadMessage[] = prefix.map((message) => {
    const occurrence = occurrenceOf(message);
    return message.id === undefined ? { ...message, id: messageId(message.direction, identityText(message), occurrence) } : { ...message };
  });

  const linked: SyncMerge['linked'] = [];
  const external: ThreadMessage[] = [];
  tail.forEach((scrapedMessage, index) => {
    const { source: _source, interactionId: _interactionId, gapBefore: _gapBefore, ...rest } = scrapedMessage;
    const text = identityText(scrapedMessage);
    const next: ThreadMessage = { ...rest, id: messageId(scrapedMessage.direction, text, occurrenceOf(scrapedMessage)) };
    if (gap && index === 0) next.gapBefore = true;
    // The saved label this copy takes, if any (a hole means an older copy that takes none and is matched as a new message).
    const was = scrapedMessage.direction === 'out' && !prefixKeys.has(keyOf(scrapedMessage)) ? carryable.get(keyOf(scrapedMessage))?.shift() : undefined;
    if (scrapedMessage.direction === 'out' && prefixKeys.has(keyOf(scrapedMessage))) {
      // Possible overlap with the kept history: make no claim either way.
    } else if (was !== undefined) {
      next.source = was.source!;
      if (was.interactionId !== undefined) next.interactionId = was.interactionId;
      if (was.source === 'app' && was.interactionId !== undefined) linked.push({ messageId: next.id!, interactionId: was.interactionId });
      else if (was.source === 'linkedin') external.push(next);
    } else if (scrapedMessage.direction === 'out') {
      const at = text === '' ? -1 : available.findIndex((send) => normaliseText(send.text ?? '') === text);
      if (at >= 0) {
        const [send] = available.splice(at, 1);
        next.source = 'app';
        next.interactionId = send!.id;
        linked.push({ messageId: next.id!, interactionId: send!.id });
      } else {
        next.source = 'linkedin';
        external.push(next);
      }
    }
    messages.push(next);
  });

  return { messages, anchor, gap, linked, external, removed };
}

/**
 * How many messages a merge added to a mirror of `storedLength` messages. In gap mode the scraped window may overlap the kept history (that is
 * why the anchor failed), so a window message that already has a counterpart in the kept prefix (same direction and text, one to one) is not
 * counted as new. A count for the owner to read: nothing is recorded from it.
 */
export function countNewMessages(storedLength: number, merge: SyncMerge): number {
  if (merge.gap) {
    const prefix = merge.messages.slice(0, merge.anchor.storedFrom);
    return missingFrom(merge.messages.slice(merge.anchor.storedFrom), prefix).length;
  }
  return Math.max(0, merge.messages.length - (storedLength - merge.removed.length));
}

const MONTHS: Record<string, number> = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4, jun: 5, june: 5, jul: 6, july: 6,
  aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
};
const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6,
};
const startOfDay = (date: Date): Date => new Date(date.getFullYear(), date.getMonth(), date.getDate());

/**
 * The calendar day (local time, midnight) a LinkedIn day heading refers to, read relative to `now`, or undefined when it cannot be read.
 * Understands "Today", "Yesterday", a weekday name (the most recent such day within the past 7 days; today's own weekday means a week ago, because
 * LinkedIn would say "Today"), and month-day forms such as "Nov 21", "Sat, Nov 21" and "Nov 21, 2025". Without a year, the most recent past date.
 * A future date, or a weekday that does not belong to the date, is unreadable.
 */
export function resolveDayLabel(label: string, now: Date): Date | undefined {
  const text = label.trim().replace(/\s+/g, ' ').toLowerCase();
  const today = startOfDay(now);
  if (Number.isNaN(today.getTime())) return undefined;
  if (text === 'today') return today;
  if (text === 'yesterday') return new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  const weekday = WEEKDAYS[text.replace(/\.$/, '')];
  if (weekday !== undefined) {
    const back = (today.getDay() - weekday + 7) % 7 || 7;
    return new Date(today.getFullYear(), today.getMonth(), today.getDate() - back);
  }
  const parts = /^(?:([a-z]+)\.?,? )?([a-z]+)\.? (\d{1,2})(?:,? (\d{4}))?$/.exec(text);
  if (parts === null) return undefined;
  const [, lead, monthWord, dayWord, yearWord] = parts;
  if (lead !== undefined && WEEKDAYS[lead] === undefined) return undefined;
  const month = MONTHS[monthWord as string];
  const day = Number(dayWord);
  if (month === undefined || day < 1 || day > 31) return undefined;
  // A date in the future cannot be a message's day, and a weekday that does not belong to the date means the label was misread.
  const build = (year: number): Date | undefined => {
    const date = new Date(year, month, day);
    if (date.getMonth() !== month || date.getDate() !== day || date > today) return undefined;
    return lead === undefined || date.getDay() === WEEKDAYS[lead] ? date : undefined;
  };
  if (yearWord !== undefined) return build(Number(yearWord));
  const thisYear = new Date(today.getFullYear(), month, day);
  return build(thisYear <= today ? today.getFullYear() : today.getFullYear() - 1);
}

/**
 * The one unconfirmed send that a sync may confirm, or undefined. Strict, and the same guards the inbox uses: the send is the person's
 * most recent `message_sent`, it ended unconfirmed with its approval settled `unconfirmed`, the person has no earlier OK send of that text,
 * exactly one scraped outgoing message and exactly one outgoing message in the merged mirror carry that text, and that mirror message is the one
 * the merge linked to this send. Equal text alone is not proof that the message is the send (an old message sent outside the app can say the same
 * thing), so it must also be new relative to the send: it is the newest outgoing message of the conversation, and either its day heading
 * resolves to the send's day or later, or, without a readable heading, it is the last message of the whole conversation (the inbox rule). The mirror stored
 * before this sync (`before`) must have been read no later than the send and not hold the message, and no outside message with the text was recorded.
 * Anything else leaves the send unconfirmed: absence from a sync never concludes "not sent", and a message is never recorded as sent when it was not.
 * `interactions` and `approvals` are the store's, from before the merge is applied.
 */
export function confirmableSend(
  personId: string,
  merged: readonly ThreadMessage[],
  scraped: readonly ThreadMessage[],
  interactions: readonly Interaction[],
  approvals: readonly Approval[],
  now: Date,
  before: { messages: readonly ThreadMessage[]; readAt: string | undefined },
): Interaction | undefined {
  const mine = interactions.filter((i) => i.type === 'message_sent' && i.personId === personId);
  let latest: Interaction | undefined;
  for (const send of mine) if (latest === undefined || send.at >= latest.at) latest = send;
  if (latest === undefined || latest.outcome !== 'error' || (latest.error !== 'ambiguous' && latest.error !== 'unconfirmed')) return undefined;
  const text = normaliseText(latest.text ?? '');
  if (text === '' || latest.approvalId === undefined) return undefined;
  if (approvals.find((approval) => approval.id === latest!.approvalId)?.settledAs !== 'unconfirmed') return undefined;
  if (mine.some((send) => send.outcome === 'ok' && send.text !== undefined && normaliseText(send.text) === text)) return undefined;
  const outgoing = (list: readonly ThreadMessage[]): ThreadMessage[] => list.filter((message) => message.direction === 'out' && normaliseText(message.text) === text);
  const inScrape = outgoing(scraped);
  const inMirror = outgoing(merged);
  if (inScrape.length !== 1 || inMirror.length !== 1 || inMirror[0]!.interactionId !== latest.id) return undefined;

  // Newness proof. Equal text does not prove delivery: an older message sent outside the app can say the same thing. So there must be a mirror
  // that was read no later than the send and does not already hold this message; without one (including a first-ever sync) nothing proves the
  // message arrived after the send, and the send stays unconfirmed (check_inbox or a manual resolve can still settle it).
  if (before.messages.length === 0 || before.readAt === undefined || before.readAt > latest.at) return undefined;
  // Compared by direction and text alone: an attachment the scrape missed must not hide an old copy.
  if (outgoing(before.messages).length > 0) return undefined;
  // An outside message with this text was already recorded: this may be it.
  if (interactions.some((i) => i.type === 'message_external' && i.personId === personId && i.text !== undefined && normaliseText(i.text) === text)) return undefined;

  // The matched message must be new relative to the send.
  const position = merged.indexOf(inMirror[0]!);
  if (merged.slice(position + 1).some((message) => message.direction === 'out')) return undefined;
  const sentOn = startOfDay(new Date(latest.at));
  if (Number.isNaN(sentOn.getTime())) return undefined;
  const label = inMirror[0]!.dayLabel;
  const resolved = label === undefined ? undefined : resolveDayLabel(label, now);
  if (resolved !== undefined) {
    if (resolved < sentOn) return undefined;
  } else if (position !== merged.length - 1) {
    return undefined;
  }
  return latest;
}
