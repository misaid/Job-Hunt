import { describe, expect, it } from 'vitest';
import { peopleFromRungs } from '@/lib/outreach';
import type { RungsPayload } from '../../src/shared/analytics-contract';

const entry = (rung: string, personId: string | undefined, title: string, at: string) => ({ rung, personId, title, subtitle: `${title} Inc`, at, mediaKey: null });
const rungs = {
  pendingApprovals: 0,
  groups: [
    { rung: 'new_jobs', label: 'New jobs', entries: [entry('new_jobs', undefined, 'Job', '2026-11-28T00:00:00.000Z')] },
    { rung: 'replied_awaiting', label: 'Replied', entries: [entry('replied_awaiting', 'p1', 'Dana', '2026-11-20T00:00:00.000Z')] },
    { rung: 'accepted_not_messaged', label: 'Accepted', entries: [entry('accepted_not_messaged', 'p2', 'Bo', '2026-11-24T00:00:00.000Z')] },
    { rung: 'followups_due', label: 'Follow-ups', entries: [entry('followups_due', 'p3', 'Cy', '2026-11-22T00:00:00.000Z')] },
  ],
  snoozed: [{ personId: 'p4', title: 'Snoozed Sam', subtitle: 'Acme', rung: 'replied_awaiting', at: '2026-11-10T00:00:00.000Z', until: '2026-12-01T00:00:00.000Z' }],
} as unknown as RungsPayload;

describe('peopleFromRungs', () => {
  it('lists every tracked person once, newest activity first, with their stage', () => {
    expect(peopleFromRungs(rungs).map((p) => [p.personId, p.groupLabel])).toEqual([
      ['p2', 'Accepted'], ['p3', 'Follow-ups'], ['p1', 'Replied'], ['p4', 'Snoozed'],
    ]);
  });

  it('can sort oldest first or put people who need a reply first', () => {
    expect(peopleFromRungs(rungs, '', 'oldest').map((p) => p.personId)).toEqual(['p4', 'p1', 'p3', 'p2']);
    expect(peopleFromRungs(rungs, '', 'needs-reply').map((p) => p.personId)).toEqual(['p1', 'p4', 'p2', 'p3']);
  });

  it('searches names and subtitles without regard to case', () => {
    expect(peopleFromRungs(rungs, 'bo inc').map((p) => p.personId)).toEqual(['p2']);
    expect(peopleFromRungs(rungs, 'DANA').map((p) => p.personId)).toEqual(['p1']);
  });
});
