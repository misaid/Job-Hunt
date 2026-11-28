import { describe, expect, it } from 'vitest';
import { peopleFromRungs } from '@/lib/outreach';
import type { RungsPayload } from '../../src/shared/analytics-contract';

const entry = (rung: string, personId: string | undefined, title: string, subtitle: string, at: string) => ({ rung, personId, title, subtitle, at, mediaKey: null });
const directory = [
  { personId: 'p1', title: 'Dana', subtitle: 'Staff Engineer · Northwind', company: 'Northwind', at: '2026-11-21T00:00:00.000Z', mediaKey: null },
  { personId: 'p2', title: 'Bo', subtitle: 'Engineer · Contoso', company: 'Contoso', at: '2026-11-24T00:00:00.000Z', mediaKey: null },
  { personId: 'p3', title: 'Cy', subtitle: 'Engineer · Initech', company: 'Initech', at: '2026-11-23T00:00:00.000Z', mediaKey: null },
  { personId: 'p4', title: 'Snoozed Sam', subtitle: 'Engineer · Globex', company: 'Globex', at: '2026-11-25T00:00:00.000Z', mediaKey: null },
  { personId: 'p5', title: 'Quiet Priya', subtitle: 'Engineer · Initech', company: 'Initech', at: '2026-11-26T00:00:00.000Z', mediaKey: null },
];
const rungs = {
  pendingApprovals: 0,
  groups: [
    { rung: 'new_jobs', label: 'New jobs', entries: [entry('new_jobs', undefined, 'Job', 'Engineer · Acme', '2026-11-28T00:00:00.000Z')] },
    // Real rungs overwrite subtitle with the reply snippet or the days-since message; the company lives in `directory`.
    { rung: 'replied_awaiting', label: 'Replied', entries: [entry('replied_awaiting', 'p1', 'Dana', 'New reply, not opened', '2026-11-20T00:00:00.000Z')] },
    { rung: 'accepted_not_messaged', label: 'Accepted', entries: [entry('accepted_not_messaged', 'p2', 'Bo', 'Engineer · Contoso', '2026-11-24T00:00:00.000Z')] },
    { rung: 'followups_due', label: 'Follow-ups', entries: [entry('followups_due', 'p3', 'Cy', '2 days since your last message', '2026-11-22T00:00:00.000Z')] },
  ],
  snoozed: [{ personId: 'p4', title: 'Snoozed Sam', subtitle: '2 days since your last message', rung: 'replied_awaiting', at: '2026-11-10T00:00:00.000Z', until: '2026-12-01T00:00:00.000Z' }],
  directory,
} as unknown as RungsPayload;

describe('peopleFromRungs', () => {
  it('lists every tracked person once, newest activity first, with their stage', () => {
    expect(peopleFromRungs(rungs).map((p) => [p.personId, p.groupLabel])).toEqual([
      ['p5', 'Conversation'], ['p4', 'Snoozed'], ['p2', 'Accepted'], ['p3', 'Follow-ups'], ['p1', 'Replied'],
    ]);
  });

  it('can sort oldest first or put people who need a reply first', () => {
    expect(peopleFromRungs(rungs, '', 'oldest').map((p) => p.personId)).toEqual(['p1', 'p3', 'p2', 'p4', 'p5']);
    expect(peopleFromRungs(rungs, '', 'needs-reply').map((p) => p.personId)).toEqual(['p4', 'p1', 'p2', 'p3', 'p5']);
  });

  it('searches names and companies even when the rung subtitle is a reply snippet', () => {
    expect(peopleFromRungs(rungs, 'northwind').map((p) => p.personId)).toEqual(['p1']);
    expect(peopleFromRungs(rungs, 'DANA').map((p) => p.personId)).toEqual(['p1']);
    expect(peopleFromRungs(rungs, 'initech').map((p) => p.personId)).toEqual(['p5', 'p3']);
  });
});
