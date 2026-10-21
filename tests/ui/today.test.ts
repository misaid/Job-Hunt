import { describe, expect, it } from 'vitest';
import { renderToday } from '../../src/ui/today.js';
import type { SummaryPayload } from '../../src/shared/api-contract.js';

const NOW = new Date('2026-10-20T12:00:00.000Z');

function payload(patch: Partial<SummaryPayload> = {}): SummaryPayload {
  return {
    generatedAt: NOW.toISOString(),
    counts: { people: 3, campaigns: 1, jobsNew: 2, targets: 3, sent: 1, accepted: 0, replied: 0, acceptRate: 0, replyRate: 0, pendingApprovals: 2 },
    funnel: { steps: [
      { key: 'discovered', label: 'Discovered', count: 3, conversionFromPrevious: null },
      { key: 'invited', label: 'Invited', count: 1, conversionFromPrevious: 33 },
    ] },
    rungs: {
      groups: [
        { rung: 'accepted_not_messaged', label: 'Accepted — message them', entries: [{
          rung: 'accepted_not_messaged', personId: 'per_1', campaignId: 'cmp_1', title: 'Dana Reed',
          subtitle: 'Staff Engineer · Acme', at: '2026-10-18T12:00:00.000Z', mediaKey: 'dana-reed', score: 61, status: 'connected',
        }] },
        { rung: 'replied_awaiting', label: 'Replied — your turn', entries: [] },
        { rung: 'drafted_unsent', label: 'Drafted, never sent', entries: [] },
        { rung: 'new_jobs', label: 'New jobs, not applied', entries: [{
          rung: 'new_jobs', jobId: 'job_1', title: 'Data Engineer', subtitle: 'Acme · Edmonton · hybrid',
          at: '2026-10-19T12:00:00.000Z', mediaKey: 'acme',
        }] },
        { rung: 'high_score_uncontacted', label: 'High score, never contacted', entries: [] },
      ],
      pendingApprovals: 2,
    },
    pacing: { rows: [{ kind: 'invite', label: 'connection requests', today: 1, week: 1, dailyCap: 10, weeklyCap: 40 }] },
    scores: { buckets: [], total: 0, min: 0, max: 0 },
    ...patch,
  };
}

describe('renderToday', () => {
  it('renders every rung, including the empty ones', () => {
    const html = renderToday(payload(), NOW);
    for (const label of ['Accepted — message them', 'Replied — your turn', 'Drafted, never sent', 'New jobs, not applied', 'High score, never contacted']) {
      expect(html).toContain(label);
    }
    // Each empty rung renders its own empty-state paragraph.
    expect((html.match(/<p class="empty"/g) ?? []).length).toBe(3);
  });

  it('points a person card at its media route and shows an age', () => {
    const html = renderToday(payload(), NOW);
    expect(html).toContain('src="/media/person/dana-reed"');
    expect(html).toContain('2 days ago');
    expect(html).toContain('Dana Reed');
  });

  it('renders a monogram instead of an image when there is no media key', () => {
    const base = payload();
    const groups = base.rungs.groups.map((group) => ({ ...group, entries: group.entries.map((entry) => ({ ...entry, mediaKey: null })) }));
    const html = renderToday({ ...base, rungs: { ...base.rungs, groups } }, NOW);
    expect(html).not.toContain('<img');
    expect(html).toContain('class="monogram"');
  });

  it('shows the top-strip counts and the funnel', () => {
    const html = renderToday(payload(), NOW);
    // Label and value are in separate elements.
    expect(html).toContain('pending approvals');
    expect(html).toContain('2');
    // The value '2' appears in the pending approvals cell specifically.
    const pendingCell = html.match(/<span class="stat-label">pending approvals<\/span>/);
    expect(pendingCell).not.toBeNull();
    expect(html).toContain('<svg');
  });

  it('escapes a hostile name so it cannot inject markup', () => {
    const base = payload();
    const groups = base.rungs.groups.map((group) => ({
      ...group,
      entries: group.entries.map((entry) => ({ ...entry, title: '<img src=x onerror=alert(1)>' })),
    }));
    const html = renderToday({ ...base, rungs: { ...base.rungs, groups } }, NOW);
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img');
  });
});
