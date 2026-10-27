import { describe, expect, it } from 'vitest';
import { bubbles, currentDraft, queueFromRungs, waitingReplyCount } from '@/lib/outreach';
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
  it('turns sends and replies into a chronological conversation, ignoring drafts and failures', () => {
    const out = bubbles([
      row('3', 'reply_logged', '2026-10-03T00:00:00.000Z', { text: 'Sounds good' }),
      row('1', 'invite_sent', '2026-10-01T00:00:00.000Z', { text: 'Hi Dana' }),
      row('2', 'message_prepared', '2026-10-02T00:00:00.000Z', { draftText: 'draft' }),
      row('4', 'message_sent', '2026-10-04T00:00:00.000Z', { outcome: 'error', error: 'x', text: 'failed one' }),
      row('5', 'message_sent', '2026-10-05T00:00:00.000Z', { text: 'Thanks!' }),
    ]);
    expect(out.map((b) => [b.direction, b.text])).toEqual([['out', 'Hi Dana'], ['in', 'Sounds good'], ['out', 'Thanks!']]);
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

  it('drops the unopened marker once the full reply is logged after it', () => {
    const out = bubbles([
      row('1', 'reply_detected', '2026-10-02T00:00:00.000Z', { text: 'Happy to chat' }),
      row('2', 'reply_logged', '2026-10-02T01:00:00.000Z', { text: 'Happy to chat, Thursday works' }),
    ]);
    expect(out.map((b) => b.text)).toEqual(['Happy to chat, Thursday works']);
  });
});

describe('waitingReplyCount', () => {
  it('counts the people whose reply is waiting, for the Outreach badge', () => {
    expect(waitingReplyCount(rungs)).toBe(1);
    expect(waitingReplyCount({ pendingApprovals: 0, groups: [] } as unknown as RungsPayload)).toBe(0);
  });
});

