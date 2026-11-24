import { describe, expect, it } from 'vitest';
import { summarizeAccepted, summarizeInbox, summarizeReplies } from '@/lib/checks';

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
