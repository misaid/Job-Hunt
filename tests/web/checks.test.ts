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
});
