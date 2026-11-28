import { describe, expect, it } from 'vitest';
import { countNewMessages, hasAnchor, mergeConversation, messageId, resolveDayLabel } from '../../src/domain/conversation.js';
import type { Interaction, ThreadMessage } from '../../src/types.js';

const m = (direction: 'in' | 'out', text: string, over: Partial<ThreadMessage> = {}): ThreadMessage => ({ direction, text, ...over });
const i = (text: string): ThreadMessage => m('in', text);
const o = (text: string): ThreadMessage => m('out', text);
const send = (id: string, text: string, at: string, over: Partial<Interaction> = {}): Interaction => ({ id, type: 'message_sent', personId: 'p1', text, at, outcome: 'ok', ...over });
const texts = (messages: readonly ThreadMessage[]): string[] => messages.map((x) => `${x.direction}:${x.text}`);

describe('messageId', () => {
  it('is stable, and differs by direction, text and occurrence', () => {
    expect(messageId('out', 'Hi', 0)).toBe(messageId('out', 'Hi', 0));
    expect(messageId('out', 'Hi', 0)).not.toBe(messageId('in', 'Hi', 0));
    expect(messageId('out', 'Hi', 0)).not.toBe(messageId('out', 'Hello', 0));
    expect(messageId('out', 'Hi', 0)).not.toBe(messageId('out', 'Hi', 1));
  });

  it('ignores whitespace differences in the text', () => {
    expect(messageId('out', '  Hi   there ', 0)).toBe(messageId('out', 'Hi there', 0));
  });
});

describe('mergeConversation', () => {
  const open = { reachedTop: false };

  it('empty mirror takes everything', () => {
    const result = mergeConversation([], [i('a'), o('b')], [], { reachedTop: true });
    expect(texts(result.messages)).toEqual(['in:a', 'out:b']);
    expect(result.gap).toBe(false);
    expect(result.anchor.found).toBe(false);
    expect(result.messages.every((x) => typeof x.id === 'string')).toBe(true);
  });

  it('empty mirror with the cap hit takes the window, sets gap and marks the first message gapBefore', () => {
    const result = mergeConversation([], [i('a'), o('b')], [], { reachedTop: false });
    expect(texts(result.messages)).toEqual(['in:a', 'out:b']);
    expect(result.gap).toBe(true);
    expect(result.messages[0]?.gapBefore).toBe(true);
    expect(result.messages[1]?.gapBefore).toBeUndefined();
    expect(result.removed).toEqual([]);
  });

  it('an empty scrape against a stored mirror returns the mirror unchanged with no external, removed or linked, even at the top', () => {
    const stored = [i('a'), { ...o('b'), source: 'app' as const, interactionId: 's1', id: 'keep' }];
    for (const reachedTop of [true, false]) {
      const result = mergeConversation(stored, [], [send('s1', 'b', '2026-10-01T00:00:00.000Z')], { reachedTop });
      expect(result.messages).toEqual(stored);
      expect(result.gap).toBe(false);
      expect(result.external).toEqual([]);
      expect(result.removed).toEqual([]);
      expect(result.linked).toEqual([]);
    }
  });

  it('gap mode overlapping the kept history does not report an app-sent message as sent outside the app', () => {
    const stored = [i('x'), { ...o('hello'), source: 'app' as const, interactionId: 's1' }, i('y'), o('z')];
    const scraped = [i('x'), o('hello'), i('y'), o('new')];
    const result = mergeConversation(stored, scraped, [send('s1', 'hello', '2026-10-01T00:00:00.000Z')], { reachedTop: false });
    expect(result.gap).toBe(true);
    expect(texts(result.external)).toEqual(['out:new']);
    expect(result.linked).toEqual([]);
    const overlapped = result.messages.filter((x) => x.direction === 'out' && x.text === 'hello');
    expect(overlapped).toHaveLength(2);
    expect(overlapped[1]?.source).toBeUndefined();
    expect(overlapped[1]?.interactionId).toBeUndefined();
  });

  it('gap mode still reports a genuinely new outgoing message in the window as external', () => {
    const result = mergeConversation([i('a'), o('b'), i('c')], [i('x'), o('fresh from phone')], [], { reachedTop: false });
    expect(result.gap).toBe(true);
    expect(texts(result.external)).toEqual(['out:fresh from phone']);
    expect(result.messages.at(-1)?.source).toBe('linkedin');
  });

  it('anchor of 3 found and the tail after it replaced', () => {
    const stored = [i('old'), i('a'), o('b'), i('c')];
    const scraped = [i('older'), i('a'), o('b'), i('c'), o('new1'), i('new2')];
    const result = mergeConversation(stored, scraped, [], open);
    expect(result.anchor).toEqual({ found: true, storedFrom: 1, scrapedFrom: 1 });
    expect(texts(result.messages)).toEqual(['in:old', 'in:a', 'out:b', 'in:c', 'out:new1', 'in:new2']);
    expect(result.gap).toBe(false);
  });

  it('the stored side before the anchor is kept as it is, scraped side after it wins', () => {
    const stored = [i('keep'), i('a'), o('b'), i('c')];
    stored[0] = { ...stored[0]!, id: 'custom', dayLabel: 'Mon' };
    stored[3] = { ...stored[3]!, dayLabel: 'Yesterday' };
    const scraped = [i('a'), o('b'), { ...i('c'), dayLabel: 'Today' }];
    const result = mergeConversation(stored, scraped, [], open);
    expect(result.messages[0]).toMatchObject({ id: 'custom', text: 'keep', dayLabel: 'Mon' });
    expect(result.messages[3]).toMatchObject({ text: 'c', dayLabel: 'Today' });
  });

  it('fewer than 3 stored uses all of them as the anchor', () => {
    const result = mergeConversation([o('a'), i('b')], [i('x'), o('a'), i('b'), o('c')], [], open);
    expect(result.anchor).toEqual({ found: true, storedFrom: 0, scrapedFrom: 1 });
    expect(texts(result.messages)).toEqual(['out:a', 'in:b', 'out:c']);
  });

  it('changed day labels do not affect the anchor (Review Focus 2: Today becomes Yesterday)', () => {
    const stored = [m('in', 'a', { dayLabel: 'Today', atText: '1:47 PM' }), m('out', 'b', { dayLabel: 'Today', atText: '1:50 PM' }), m('in', 'c', { dayLabel: 'Today', atText: '2:01 PM' })];
    const scraped = [m('in', 'a', { dayLabel: 'Yesterday' }), m('out', 'b', { dayLabel: 'Yesterday' }), m('in', 'c', { dayLabel: 'Yesterday' }), m('out', 'd', { dayLabel: 'Today' })];
    expect(hasAnchor(stored, scraped)).toBe(true);
    const result = mergeConversation(stored, scraped, [], open);
    expect(result.anchor.found).toBe(true);
    expect(texts(result.messages)).toEqual(['in:a', 'out:b', 'in:c', 'out:d']);
    expect(result.messages.map((x) => x.dayLabel)).toEqual(['Yesterday', 'Yesterday', 'Yesterday', 'Today']);
    expect(result.gap).toBe(false);
  });

  it('a single matching message is not an anchor when 3 are stored', () => {
    const stored = [i('a'), o('b'), i('c')];
    const scraped = [i('x'), o('y'), i('c')];
    expect(hasAnchor(stored, scraped)).toBe(false);
    expect(mergeConversation(stored, scraped, [], open).anchor.found).toBe(false);
  });

  it('anchor needs the same order and the same direction', () => {
    const stored = [i('a'), o('b'), i('c')];
    expect(hasAnchor(stored, [i('c'), o('b'), i('a')])).toBe(false);
    expect(hasAnchor(stored, [i('a'), i('b'), i('c')])).toBe(false);
    expect(hasAnchor([], [i('a')])).toBe(false);
  });

  it('takes the latest occurrence when the anchor run matches more than once', () => {
    const stored = [i('a'), o('b'), i('c')];
    const scraped = [i('a'), o('b'), i('c'), o('mid'), i('a'), o('b'), i('c'), o('end')];
    const result = mergeConversation(stored, scraped, [], open);
    expect(result.anchor.scrapedFrom).toBe(4);
    expect(texts(result.messages)).toEqual(['in:a', 'out:b', 'in:c', 'out:end']);
  });

  it('no anchor, reachedTop true and a read at least as long as the mirror replaces the whole mirror', () => {
    const result = mergeConversation([i('gone1'), o('gone2'), i('gone3')], [i('x'), o('y'), i('z')], [], { reachedTop: true });
    expect(texts(result.messages)).toEqual(['in:x', 'out:y', 'in:z']);
    expect(result.gap).toBe(false);
    expect(result.anchor.found).toBe(false);
  });

  it('no anchor and reachedTop true but a read shorter than the mirror takes the gap path: the top is not proven, nothing is removed', () => {
    const stored = [i('gone1'), o('gone2'), i('gone3')];
    const result = mergeConversation(stored, [i('x'), o('y')], [], { reachedTop: true });
    expect(texts(result.messages)).toEqual(['in:gone1', 'out:gone2', 'in:gone3', 'in:x', 'out:y']);
    expect(result.gap).toBe(true);
    expect(result.removed).toEqual([]);
    expect(result.messages[3]?.gapBefore).toBe(true);
  });

  it('an edited newest message with a short read keeps every saved message (gap path), even when the read claims the top', () => {
    const stored = [i('m1'), o('m2'), i('m3'), o('m4'), i('m5'), o('m6 original')];
    // The owner edited m6 on LinkedIn, so the anchor fails, and the scroll loaded only the visible window.
    const scraped = [i('m5'), o('m6 edited')];
    const result = mergeConversation(stored, scraped, [], { reachedTop: true });
    expect(result.anchor.found).toBe(false);
    expect(result.gap).toBe(true);
    expect(result.removed).toEqual([]);
    expect(texts(result.messages).slice(0, 6)).toEqual(texts(stored));
  });

  it('a genuinely complete read that is longer than the mirror replaces it', () => {
    const stored = [i('m3'), o('m4'), o('m6 original')];
    const scraped = [i('m1'), o('m2'), i('m3'), o('m4'), o('m6 edited')];
    const result = mergeConversation(stored, scraped, [], { reachedTop: true });
    expect(result.gap).toBe(false);
    expect(texts(result.messages)).toEqual(texts(scraped));
    expect(texts(result.removed)).toEqual(['out:m6 original']);
  });

  it('a whole replacement hands a saved label to the newest scraped copy of a repeated text, not the earliest', () => {
    const sent = send('s1', 'Thanks!', '2026-11-24T12:00:00.000Z');
    const first = mergeConversation([], [i('Great'), o('Thanks!'), i('Bye')], [sent], { reachedTop: false });
    expect(first.messages[1]).toMatchObject({ source: 'app', interactionId: 's1' });
    // 'Bye' was edited, so no anchor; the full read has an older 'Thanks!' too.
    const full = mergeConversation(first.messages, [o('Thanks!'), i('Hi'), i('Great'), o('Thanks!'), i('Bye!')], [sent], { reachedTop: true });
    expect(full.gap).toBe(false);
    expect(full.messages[3]).toMatchObject({ source: 'app', interactionId: 's1' });
    expect(full.messages[0]!.interactionId).toBeUndefined();
    expect(full.messages[0]).toMatchObject({ source: 'linkedin' });
  });

  it('a pre-anchor outside message with the same text as a saved app send keeps the label on the newest copy', () => {
    const sent = send('s1', 'Hi', '2026-11-24T12:00:00.000Z');
    const stored = [{ ...o('Hi'), source: 'app' as const, interactionId: 's1' }, i('a'), i('b'), i('c')];
    const scraped = [o('Hi'), o('Hi'), i('a'), i('b'), i('c'), i('d')];

    const result = mergeConversation(stored, scraped, [sent], { reachedTop: true });

    expect(result.anchor.found).toBe(false);
    expect(texts(result.messages)).toEqual(['out:Hi', 'out:Hi', 'in:a', 'in:b', 'in:c', 'in:d']);
    expect(result.messages[0]).toMatchObject({ source: 'linkedin' });
    expect(result.messages[0]!.interactionId).toBeUndefined();
    expect(result.messages[1]).toMatchObject({ source: 'app', interactionId: 's1' });
    expect(texts(result.external)).toEqual(['out:Hi']);
    expect(result.external[0]?.id).toBe(result.messages[0]!.id);
    expect(result.linked).toEqual([{ messageId: result.messages[1]!.id, interactionId: 's1' }]);
  });

  it('no anchor and reachedTop false keeps the old mirror and sets gap (Review Focus 3: cap hit)', () => {
    const stored = [i('old1'), o('old2'), i('old3')];
    const result = mergeConversation(stored, [i('x'), o('y')], [], { reachedTop: false });
    expect(result.gap).toBe(true);
    expect(texts(result.messages)).toEqual(['in:old1', 'out:old2', 'in:old3', 'in:x', 'out:y']);
    expect(result.messages[3]?.gapBefore).toBe(true);
    expect(result.messages[4]?.gapBefore).toBeUndefined();
    expect(result.messages.slice(0, 3).every((x) => x.gapBefore === undefined)).toBe(true);
    expect(result.removed).toEqual([]);
  });

  it('a stored message that LinkedIn no longer has lands in removed and drops from the mirror (Review Focus 4, the no-anchor reached-top path: removed is only non-empty there)', () => {
    const stored = [i('a'), o('b'), i('c'), o('deleted'), i('d')];
    const scraped = [i('first'), i('a'), o('b'), i('c'), i('d')];
    const result = mergeConversation(stored, scraped, [], { reachedTop: true });
    expect(texts(result.messages)).toEqual(['in:first', 'in:a', 'out:b', 'in:c', 'in:d']);
    expect(texts(result.removed)).toEqual(['out:deleted']);
  });

  it('removal never touches the app send records: sends are read only and the same list comes back out untouched', () => {
    const sends = [send('s1', 'deleted', '2026-10-01T00:00:00.000Z')];
    const frozen = JSON.stringify(sends);
    const result = mergeConversation([o('deleted'), i('x')], [i('x'), i('y')], sends, { reachedTop: true });
    expect(texts(result.removed)).toEqual(['out:deleted']);
    expect(JSON.stringify(sends)).toBe(frozen);
    expect(result.linked).toEqual([]);
  });

  it('two identical "Thanks!" messages get distinct ids and link to two distinct sends in order (Review Focus 1)', () => {
    const sends = [
      send('s2', 'Thanks!', '2026-10-02T00:00:00.000Z'),
      send('s1', 'Thanks!', '2026-10-01T00:00:00.000Z'),
      send('s3', 'Different', '2026-10-03T00:00:00.000Z'),
    ];
    const scraped = [o('Thanks!'), i('np'), o('Thanks!'), o('Different')];
    const result = mergeConversation([], scraped, sends, open);
    const [first, , second, third] = result.messages;
    expect(first?.id).not.toBe(second?.id);
    expect(first?.interactionId).toBe('s1');
    expect(second?.interactionId).toBe('s2');
    expect(third?.interactionId).toBe('s3');
    expect(result.linked).toEqual([
      { messageId: first?.id, interactionId: 's1' },
      { messageId: second?.id, interactionId: 's2' },
      { messageId: third?.id, interactionId: 's3' },
    ]);
    expect(result.messages.filter((x) => x.direction === 'out').every((x) => x.source === 'app')).toBe(true);
    expect(result.external).toEqual([]);
  });

  it('a repeated message with fewer sends than copies links the oldest copies and leaves the rest external, without shifting later links', () => {
    const sends = [send('s1', 'Thanks!', '2026-10-01T00:00:00.000Z'), send('s2', 'Bye', '2026-10-03T00:00:00.000Z')];
    const result = mergeConversation([], [o('Thanks!'), o('Thanks!'), o('Bye')], sends, open);
    expect(result.messages.map((x) => x.interactionId)).toEqual(['s1', undefined, 's2']);
    expect(texts(result.external)).toEqual(['out:Thanks!']);
    expect(result.messages[1]?.source).toBe('linkedin');
  });

  it('ids stay the same across a second sync of the same conversation', () => {
    const scraped = [o('Thanks!'), i('np'), o('Thanks!')];
    const once = mergeConversation([], scraped, [], open);
    const twice = mergeConversation(once.messages, scraped, [], open);
    expect(twice.messages.map((x) => x.id)).toEqual(once.messages.map((x) => x.id));
  });

  it('links stay one-to-one across syncs: a send already linked in the kept history is not linked again', () => {
    const sends = [send('s1', 'Thanks!', '2026-10-01T00:00:00.000Z')];
    const stored = [{ ...o('Thanks!'), source: 'app' as const, interactionId: 's1', id: messageId('out', 'Thanks!', 0) }, i('a'), o('b'), i('c')];
    const scraped = [o('Thanks!'), i('a'), o('b'), i('c'), o('Thanks!')];
    const result = mergeConversation(stored, scraped, sends, open);
    expect(result.messages[0]?.interactionId).toBe('s1');
    expect(result.messages[4]?.source).toBe('linkedin');
    expect(texts(result.external)).toEqual(['out:b', 'out:Thanks!']);
  });

  it('an outgoing message with no send lands in external, marked linkedin', () => {
    const result = mergeConversation([], [o('from my phone'), i('ok')], [], open);
    expect(texts(result.external)).toEqual(['out:from my phone']);
    expect(result.messages[0]?.source).toBe('linkedin');
    expect(result.messages[1]?.source).toBeUndefined();
    expect(result.linked).toEqual([]);
  });

  it('an outgoing message equal to an unconfirmed send is linked, and nothing here confirms it', () => {
    const unconfirmed = send('s1', 'Hello   there', '2026-10-01T00:00:00.000Z', { outcome: 'error', error: 'ambiguous' });
    const unconfirmed2 = send('s2', 'Second', '2026-10-02T00:00:00.000Z', { outcome: 'error', error: 'unconfirmed' });
    const frozen = JSON.stringify([unconfirmed, unconfirmed2]);
    const result = mergeConversation([], [o('Hello there'), o('Second')], [unconfirmed, unconfirmed2], open);
    expect(result.linked.map((x) => x.interactionId)).toEqual(['s1', 's2']);
    expect(result.messages.every((x) => x.source === 'app')).toBe(true);
    expect(JSON.stringify([unconfirmed, unconfirmed2])).toBe(frozen);
  });

  it('only ok and unconfirmed sends are linkable, other failed sends are not', () => {
    const failed = send('s1', 'Hi', '2026-10-01T00:00:00.000Z', { outcome: 'error', error: 'rate limited' });
    const other = { ...send('s2', 'Hi', '2026-10-01T00:00:00.000Z'), type: 'reply_logged' as const };
    const result = mergeConversation([], [o('Hi')], [failed, other], open);
    expect(result.linked).toEqual([]);
    expect(result.messages[0]?.source).toBe('linkedin');
  });

  it('an attachment-only message is not dropped and its id and text identity use the file name', () => {
    const attachment = m('out', '', { attachments: [{ name: 'resume.pdf' }] });
    const result = mergeConversation([], [i('send it'), attachment, o('thanks')], [], open);
    expect(result.messages).toHaveLength(3);
    expect(result.messages[1]?.id).toBe(messageId('out', '[Attachment: resume.pdf]', 0));
    expect(result.messages[1]?.attachments).toEqual([{ name: 'resume.pdf' }]);
    expect(result.messages[1]?.source).toBe('linkedin');
    expect(result.external).toHaveLength(2);
  });

  it('an attachment-only message takes part in the anchor and does not match a bare empty message', () => {
    const stored = [i('a'), m('out', '', { attachments: [{ name: 'resume.pdf' }] }), i('c')];
    expect(hasAnchor(stored, [i('a'), m('out', '', { attachments: [{ name: 'resume.pdf' }] }), i('c'), o('d')])).toBe(true);
    expect(hasAnchor(stored, [i('a'), m('out', '', { attachments: [{ name: 'other.pdf' }] }), i('c')])).toBe(false);
  });

  it('does not mutate its inputs', () => {
    const stored = [i('a'), o('b'), i('c')];
    const scraped = [i('a'), o('b'), i('c'), o('d')];
    const before = JSON.stringify([stored, scraped]);
    mergeConversation(stored, scraped, [send('s1', 'd', '2026-10-01T00:00:00.000Z')], open);
    expect(JSON.stringify([stored, scraped])).toBe(before);
  });
});

describe('resolveDayLabel', () => {
  // Tuesday 24 November 2026, local time.
  const now = new Date(2026, 10, 24, 15, 30);
  const day = (y: number, mo: number, d: number): Date => new Date(y, mo - 1, d);

  it('resolves Today and Yesterday to the start of that calendar day', () => {
    expect(resolveDayLabel('Today', now)).toEqual(day(2026, 11, 24));
    expect(resolveDayLabel('Yesterday', now)).toEqual(day(2026, 11, 23));
  });

  it('resolves a weekday name to the most recent such day within the past 7 days', () => {
    expect(resolveDayLabel('Monday', now)).toEqual(day(2026, 11, 23));
    expect(resolveDayLabel('Fri', now)).toEqual(day(2026, 11, 20));
    expect(resolveDayLabel('Tuesday', now)).toEqual(day(2026, 11, 17));
    expect(resolveDayLabel('Wed', now)).toEqual(day(2026, 11, 18));
  });

  it('resolves month-day forms, taking the most recent past date when there is no year', () => {
    expect(resolveDayLabel('Nov 21', now)).toEqual(day(2026, 11, 21));
    expect(resolveDayLabel('Sat, Nov 21', now)).toEqual(day(2026, 11, 21));
    expect(resolveDayLabel('November 21', now)).toEqual(day(2026, 11, 21));
    expect(resolveDayLabel('Dec 3', now)).toEqual(day(2025, 12, 3));
    expect(resolveDayLabel('Nov 21, 2025', now)).toEqual(day(2025, 11, 21));
    expect(resolveDayLabel('Nov 24', now)).toEqual(day(2026, 11, 24));
  });

  it('returns undefined for anything it cannot parse', () => {
    for (const label of ['Mon, Nov 21', 'Dec 25, 2026', 'Nov 25, 2026', '', 'Someday', 'Nov 40', 'Foo 12', '1:47 PM', 'Nov 21 2025 extra']) expect(resolveDayLabel(label, now)).toBeUndefined();
  });
});

describe('mergeConversation keeps what the stored mirror already says about a message', () => {
  it('does not turn a stored outside message into an app send because an unconfirmed send has the same text', () => {
    const unconfirmed = send('s1', 'Hi Sam', '2026-11-24T12:00:00.000Z', { outcome: 'error', error: 'unconfirmed' });
    const first = mergeConversation([], [i('Hey'), o('Hi Sam')], [], { reachedTop: true });
    expect(first.messages[1]).toMatchObject({ source: 'linkedin' });
    // Anchored re-read: the outside message is inside the anchor run and is scraped again.
    const again = mergeConversation(first.messages, [i('Hey'), o('Hi Sam')], [unconfirmed], { reachedTop: true });
    expect(again.messages[1]).toMatchObject({ source: 'linkedin' });
    expect(again.messages[1]!.interactionId).toBeUndefined();
    expect(again.linked).toEqual([]);
    // A whole replacement behaves the same.
    const replaced = mergeConversation(first.messages, [i('Hey'), i('New'), o('Hi Sam')], [unconfirmed], { reachedTop: true });
    expect(replaced.messages[2]).toMatchObject({ source: 'linkedin' });
    expect(replaced.linked).toEqual([]);
  });

  it('keeps a stored app link, and does not hand its send to another identical message', () => {
    const sent = send('s1', 'Thanks!', '2026-11-24T12:00:00.000Z');
    const first = mergeConversation([], [i('Hey'), o('Thanks!')], [sent], { reachedTop: true });
    expect(first.messages[1]).toMatchObject({ source: 'app', interactionId: 's1' });
    const again = mergeConversation(first.messages, [i('Hey'), o('Thanks!'), o('Thanks!')], [sent], { reachedTop: true });
    expect(again.messages.map((x) => x.source)).toEqual([undefined, 'app', 'linkedin']);
    expect(again.messages[1]!.interactionId).toBe('s1');
    expect(again.external.map((x) => x.id)).toEqual([again.messages[2]!.id]);
  });
});

describe('countNewMessages', () => {
  it('counts the tail past the stored history on an anchored merge', () => {
    const stored = [i('a'), o('b'), i('c')];
    const merge = mergeConversation(stored, [i('a'), o('b'), i('c'), o('d'), i('e')], [], { reachedTop: false });
    expect(countNewMessages(stored.length, merge)).toBe(2);
  });

  it('in gap mode leaves out window messages already present in the kept history', () => {
    const stored = [i('a'), o('b'), i('c'), o('d original')];
    const merge = mergeConversation(stored, [i('c'), o('d edited'), i('e')], [], { reachedTop: false });
    expect(merge.gap).toBe(true);
    expect(countNewMessages(stored.length, merge)).toBe(2);
  });

  it('counts the whole window of an empty mirror, and nothing for an empty read', () => {
    expect(countNewMessages(0, mergeConversation([], [i('a'), o('b')], [], { reachedTop: false }))).toBe(2);
    expect(countNewMessages(2, mergeConversation([i('a'), o('b')], [], [], { reachedTop: true }))).toBe(0);
  });
});
