import { describe, expect, it } from 'vitest';
import { backLabel, bubbles, conversation, currentDraft, queueFromRungs, waitingReplyCount } from '@/lib/outreach';
import type { RungsPayload } from '../../src/shared/analytics-contract';
import type { PersonInteractionRow } from '../../src/shared/api-contract';

const entry = (rung: string, personId: string | undefined, title = 'T') => ({ rung, personId, title, subtitle: 's', at: '2026-10-20T00:00:00.000Z', mediaKey: null });
const rungs = {
  pendingApprovals: 1,
  groups: [
    { rung: 'new_jobs', label: 'New jobs', entries: [entry('new_jobs', undefined)] },
    { rung: 'replied_awaiting', label: 'Replied', entries: [entry('replied_awaiting', 'p1', 'Dana'), entry('replied_awaiting', undefined, 'No person')] },
    { rung: 'accepted_not_messaged', label: 'Accepted', entries: [entry('accepted_not_messaged', 'p2', 'Bo')] },
    { rung: 'drafted_unsent', label: 'Drafts', entries: [] },
    { rung: 'followups_due', label: 'Follow-ups', entries: [entry('followups_due', 'p3', 'Cy')] },
  ],
} as unknown as RungsPayload;

describe('queueFromRungs', () => {
  it('lists a person once, under the most urgent group they qualify for', () => {
    const both = {
      pendingApprovals: 0,
      groups: [
        { rung: 'accepted_not_messaged', label: 'Accepted', entries: [entry('accepted_not_messaged', 'p2', 'Bo')] },
        { rung: 'drafted_unsent', label: 'Drafts', entries: [entry('drafted_unsent', 'p2', 'Bo'), entry('drafted_unsent', 'p9', 'Eve')] },
      ],
    } as unknown as RungsPayload;
    const groups = queueFromRungs(both, new Set());
    expect(groups.map((g) => [g.rung, g.entries.map((e) => e.personId)])).toEqual([['accepted_not_messaged', ['p2']], ['drafted_unsent', ['p9']]]);
  });

  it('keeps only the four to-do groups that have people, in reply-first order', () => {
    const groups = queueFromRungs(rungs, new Set());
    expect(groups.map((g) => g.rung)).toEqual(['replied_awaiting', 'accepted_not_messaged', 'followups_due']);
    expect(groups[0]?.entries.map((e) => e.personId)).toEqual(['p1']);
  });

  it('drops people the person skipped this session, and empties vanish', () => {
    const groups = queueFromRungs(rungs, new Set(['p1', 'p2']));
    expect(groups.map((g) => g.rung)).toEqual(['followups_due']);
  });
});

const row = (id: string, type: PersonInteractionRow['type'], at: string, over: Partial<PersonInteractionRow> = {}): PersonInteractionRow => ({
  id, type, at, text: null, outcome: 'ok', error: null, campaignId: null, approvalId: null, draftText: null, variant: null, sentiment: null, ...over,
});

describe('bubbles', () => {
  it('turns sends into a chronological conversation, ignoring drafts, failures and logged replies', () => {
    const out = bubbles([
      row('3', 'reply_logged', '2026-10-03T00:00:00.000Z', { text: 'Sounds good' }),
      row('1', 'invite_sent', '2026-10-01T00:00:00.000Z', { text: 'Hi Dana' }),
      row('2', 'message_prepared', '2026-10-02T00:00:00.000Z', { draftText: 'draft' }),
      row('4', 'message_sent', '2026-10-04T00:00:00.000Z', { outcome: 'error', error: 'x', text: 'failed one' }),
      row('5', 'message_sent', '2026-10-05T00:00:00.000Z', { text: 'Thanks!' }),
    ]);
    expect(out.map((b) => [b.direction, b.text])).toEqual([['out', 'Hi Dana'], ['out', 'Thanks!']]);
  });
});

describe('currentDraft', () => {
  it('returns the latest prepared draft that has not been sent or cleared', () => {
    expect(currentDraft([
      row('1', 'message_prepared', '2026-10-01T00:00:00.000Z', { draftText: 'old' }),
      row('2', 'message_prepared', '2026-10-02T00:00:00.000Z', { draftText: 'new' }),
    ])?.text).toBe('new');
  });

  it('is null once the draft was sent, cleared, or never existed', () => {
    expect(currentDraft([
      row('1', 'message_prepared', '2026-10-01T00:00:00.000Z', { draftText: 'd' }),
      row('2', 'message_sent', '2026-10-02T00:00:00.000Z', { text: 'd' }),
    ])).toBeNull();
    expect(currentDraft([
      row('1', 'message_prepared', '2026-10-01T00:00:00.000Z', { draftText: 'd' }),
      row('2', 'draft_cleared', '2026-10-02T00:00:00.000Z'),
    ])).toBeNull();
    expect(currentDraft([])).toBeNull();
  });
});

describe('bubbles with a detected reply', () => {
  it('shows a reply found in the inbox list as an unopened incoming message', () => {
    const out = bubbles([
      row('1', 'message_sent', '2026-10-01T00:00:00.000Z', { text: 'Hi' }),
      row('2', 'reply_detected', '2026-10-02T00:00:00.000Z', { text: 'Happy to chat' }),
    ]);
    expect(out.map((b) => [b.direction, b.text, b.unopened])).toEqual([['out', 'Hi', false], ['in', 'Happy to chat', true]]);
  });

  it('keeps the preview when a reply is logged after it, and never shows the logged text', () => {
    const out = bubbles([
      row('1', 'reply_detected', '2026-10-02T00:00:00.000Z', { text: 'Happy to chat' }),
      row('2', 'reply_logged', '2026-10-02T01:00:00.000Z', { text: 'They want to chat' }),
    ]);
    expect(out.map((b) => b.text)).toEqual(['Happy to chat']);
  });
});

describe('waitingReplyCount', () => {
  it('counts the people whose reply is waiting, for the Outreach badge', () => {
    expect(waitingReplyCount(rungs)).toBe(1);
    expect(waitingReplyCount({ pendingApprovals: 0, groups: [] } as unknown as RungsPayload)).toBe(0);
  });
});

describe('conversation', () => {
  const thread = { readAt: '2026-10-20T10:00:00.000Z', messages: [
    { direction: 'out' as const, text: 'Hi Dana', atText: 'Oct 18' },
    { direction: 'in' as const, text: 'Hello', atText: '1:47 PM' },
    { direction: 'in' as const, text: 'Why did you reach out?', atText: '2:47 PM' },
  ] };

  it('shows the whole saved thread, in order, with LinkedIn\'s own time labels', () => {
    const c = conversation([], thread);
    expect(c.full).toBe(true);
    expect(c.readAt).toBe('2026-10-20T10:00:00.000Z');
    expect(c.messages.map((m) => [m.direction, m.text, m.label, m.unopened])).toEqual([
      ['out', 'Hi Dana', 'Oct 18', false], ['in', 'Hello', '1:47 PM', false], ['in', 'Why did you reach out?', '2:47 PM', false],
    ]);
  });

  it('never shows a logged text as a message, and has no summaries at all', () => {
    const c = conversation([row('1', 'reply_logged', '2026-10-20T11:00:00.000Z', { text: 'Curious, asks why', sentiment: 'neutral' })], thread);
    expect(c.messages.map((m) => m.text)).not.toContain('Curious, asks why');
    expect(c).not.toHaveProperty('notes');
  });

  it('carries the overall sentiment rated on the thread', () => {
    expect(conversation([], { ...thread, sentiment: 'positive' }).sentiment).toBe('positive');
    expect(conversation([], thread).sentiment).toBeNull();
    expect(conversation([], null).sentiment).toBeNull();
  });

  it('adds a reply seen in the inbox list only if it arrived after the thread was read', () => {
    const before = row('1', 'reply_detected', '2026-10-20T09:00:00.000Z', { text: 'older preview' });
    const after = row('2', 'reply_detected', '2026-10-20T12:00:00.000Z', { text: 'newer preview' });
    const c = conversation([before, after], thread);
    expect(c.messages.map((m) => m.text)).not.toContain('older preview');
    expect(c.messages.at(-1)).toMatchObject({ text: 'newer preview', unopened: true });
  });

  it('without a saved thread, shows sends and previews only', () => {
    const c = conversation([
      row('1', 'message_sent', '2026-10-18T00:00:00.000Z', { text: 'Hi Dana' }),
      row('2', 'reply_detected', '2026-10-19T00:00:00.000Z', { text: 'Preview text' }),
      row('3', 'reply_logged', '2026-10-19T01:00:00.000Z', { text: 'Anything logged here', sentiment: 'positive' }),
    ], null);
    expect(c.full).toBe(false);
    expect(c.readAt).toBeNull();
    expect(c.messages.map((m) => m.text)).toEqual(['Hi Dana', 'Preview text']);
  });
});


import { isTypingTarget, nextAfter, stepId, triageAction, triageProgress } from '@/lib/outreach';

describe('triage helpers', () => {
  it('nextAfter opens the next person, else the previous one, else nobody', () => {
    expect(nextAfter(['a', 'b', 'c'], 'a')).toBe('b');
    expect(nextAfter(['a', 'b', 'c'], 'c')).toBe('b');
    expect(nextAfter(['a'], 'a')).toBeNull();
    expect(nextAfter(['a', 'b'], 'zzz')).toBe('a');
  });
  it('stepId stays at the ends', () => {
    expect(stepId(['a', 'b'], 'a', -1)).toBe('a');
    expect(stepId(['a', 'b'], 'b', 1)).toBe('b');
    expect(stepId(['a', 'b'], 'a', 1)).toBe('b');
    expect(stepId([], null, 1)).toBeNull();
  });
  it('triageProgress counts handled out of everyone', () => {
    expect(triageProgress(1, 4)).toEqual({ handled: 1, total: 5, percent: 20 });
    expect(triageProgress(0, 0).percent).toBe(100);
  });
  it('triageAction maps only J K D R S, with no modifier', () => {
    const none = { ctrl: false, meta: false, alt: false };
    expect(['j', 'K', 'd', 'R', 's'].map((k) => triageAction(k, none))).toEqual(['next', 'prev', 'read', 'review', 'skip']);
    expect(triageAction('a', none)).toBeNull();
    expect(triageAction('r', { ...none, ctrl: true })).toBeNull();
  });
  it('isTypingTarget is true for form fields only', () => {
    const el = (tagName: string, isContentEditable = false) => ({ tagName, isContentEditable }) as unknown as EventTarget;
    expect(isTypingTarget(null)).toBe(false);
    expect(isTypingTarget(el('BUTTON'))).toBe(false);
    expect(isTypingTarget(el('TEXTAREA'))).toBe(true);
    expect(isTypingTarget(el('DIV', true))).toBe(true);
  });
});

describe('backLabel', () => {
  const NOW = new Date('2026-11-12T12:00:00.000Z');
  const inDays = (n: number): string => new Date(NOW.getTime() + n * 86_400_000).toISOString();
  it('says tomorrow, a weekday, or a date, never a bare weekday a week out', () => {
    expect(backLabel(inDays(1), NOW)).toBe('back tomorrow');
    expect(backLabel(inDays(3), NOW)).toBe('back Sun');
    expect(backLabel(inDays(7), NOW)).toBe('back Nov 19');
  });
});
