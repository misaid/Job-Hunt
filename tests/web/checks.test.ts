import { describe, expect, it } from 'vitest';
import { summarizeAccepted, summarizeInbox, summarizeReplies, summarizeSync } from '@/lib/checks';

describe('summarizeAccepted', () => {
  it('lists accepted, pending and not checked', () => {
    expect(summarizeAccepted({ newlyConnected: 2, stillPending: 5, notChecked: 3 })).toBe('2 accepted, 5 still pending, 3 not checked');
  });
  it('omits the not-checked part when it is zero', () => {
    expect(summarizeAccepted({ newlyConnected: 2, stillPending: 5, notChecked: 0 })).toBe('2 accepted, 5 still pending');
  });
  it('says nothing is pending when every count is zero', () => {
    expect(summarizeAccepted({ newlyConnected: 0, stillPending: 0, notChecked: 0 })).toBe('Nothing pending to check');
  });
});

describe('summarizeReplies', () => {
  it('reports a saved reply', () => {
    expect(summarizeReplies({ newReply: true, messageCount: 4 })).toBe('New reply saved');
  });
  it('reports no new replies', () => {
    expect(summarizeReplies({ newReply: false, messageCount: 4 })).toBe('No new replies');
  });
});

describe('summarizeInbox', () => {
  const reply = (n: number) => ({ personId: `p${n}`, name: `Person ${n}` });
  it('reports no new replies', () => {
    expect(summarizeInbox({ checked: 10, newReplies: [], ambiguous: 0 })).toBe('No new replies');
  });
  it('uses the singular for one reply', () => {
    expect(summarizeInbox({ checked: 10, newReplies: [reply(1)], ambiguous: 0 })).toBe('1 new reply');
  });
  it('uses the plural for several replies', () => {
    expect(summarizeInbox({ checked: 10, newReplies: [reply(1), reply(2), reply(3)], ambiguous: 1 })).toBe('3 new replies');
  });
  const confirmed = (n: number) => Array.from({ length: n }, (_, i) => ({ personId: `c${i}`, name: `Confirmed ${i}` }));
  it('adds one confirmed earlier send to the no-reply line', () => {
    expect(summarizeInbox({ checked: 10, newReplies: [], ambiguous: 0, confirmedSends: confirmed(1) })).toBe('No new replies, confirmed 1 earlier send');
  });
  it('adds several confirmed earlier sends after the replies', () => {
    expect(summarizeInbox({ checked: 10, newReplies: [reply(1)], ambiguous: 0, confirmedSends: confirmed(2) })).toBe('1 new reply, confirmed 2 earlier sends');
  });
  it('behaves as before when nothing was confirmed, or the field is absent', () => {
    expect(summarizeInbox({ checked: 10, newReplies: [reply(1)], ambiguous: 0, confirmedSends: [] })).toBe('1 new reply');
    expect(summarizeInbox({ checked: 10, newReplies: [], ambiguous: 0, stillUnconfirmed: confirmed(1) })).toBe('No new replies');
  });
});

describe('summarizeSync', () => {
  const sync = (over: Record<string, unknown> = {}) => ({ anchored: true, gap: false, newMessages: 0, externalSends: 0, confirmedSends: 0, removed: 0, ...over });
  const result = (over: Record<string, unknown> = {}) => ({ newReply: false, messageCount: 4, sync: sync(over) });
  it('counts new messages and messages sent outside the app', () => {
    expect(summarizeSync(result({ newMessages: 3, externalSends: 1 }))).toBe('Synced: 3 new messages, 1 sent outside the app');
  });
  it('uses the singular, and leaves out a zero part', () => {
    expect(summarizeSync(result({ newMessages: 1 }))).toBe('Synced: 1 new message');
    expect(summarizeSync(result({ newMessages: 2, externalSends: 0 }))).toBe('Synced: 2 new messages');
  });
  it('mentions a confirmed send and earlier history that was not loaded', () => {
    expect(summarizeSync(result({ newMessages: 1, confirmedSends: 1 }))).toBe('Synced: 1 new message, 1 send confirmed');
    expect(summarizeSync(result({ newMessages: 5, gap: true }))).toBe('Synced: 5 new messages, earlier history not loaded');
  });
  it('says Already up to date when nothing changed in a thread that has messages', () => {
    expect(summarizeSync(result())).toBe('Already up to date');
  });
  it('does not claim a sync when the mirror is empty: no messages were found', () => {
    expect(summarizeSync({ newReply: false, messageCount: 0, sync: sync() })).toBe('No messages found on LinkedIn');
    expect(summarizeSync({ newReply: false, messageCount: 0, sync: sync({ gap: true }) })).toBe('No messages found on LinkedIn');
  });
  it('reports real changes even when the mirror ends up empty (messages removed)', () => {
    expect(summarizeSync({ newReply: false, messageCount: 0, sync: sync({ removed: 2 }) })).toBe('Synced: 2 removed');
  });
  it('never claims success when the sync is absent, refused or the thread was not read', () => {
    expect(summarizeSync({ newReply: false, messageCount: 0 })).toBe('Could not sync with LinkedIn');
    expect(summarizeSync({ newReply: false, messageCount: 4, sync: { ...sync({ newMessages: 3 }), refused: true } })).toBe('Could not sync with LinkedIn');
  });
});
