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

/** The markup of one rung section, so assertions cannot leak across rungs. */
function rungSection(html: string, rung: string): string {
  const start = html.indexOf(`data-rung="${rung}"`);
  if (start === -1) return '';
  return html.slice(html.lastIndexOf('<section', start), html.indexOf('</section>', start));
}

function jobEntries(count: number): SummaryPayload['rungs']['groups'][number]['entries'] {
  return Array.from({ length: count }, (_unused, index) => ({
    rung: 'new_jobs' as const, jobId: `job_${index}`, title: `Job ${index}`, subtitle: 'Acme',
    at: '2026-10-19T12:00:00.000Z', mediaKey: 'acme',
  }));
}

function highScoreEntries(count: number): SummaryPayload['rungs']['groups'][number]['entries'] {
  return Array.from({ length: count }, (_unused, index) => ({
    rung: 'high_score_uncontacted' as const, personId: `per_${index}`, title: `Person ${index}`, subtitle: 'Acme',
    at: '2026-10-19T12:00:00.000Z', mediaKey: null, score: 40,
  }));
}

function withEntries(rung: string, entries: SummaryPayload['rungs']['groups'][number]['entries']): SummaryPayload {
  const base = payload();
  return {
    ...base,
    rungs: { ...base.rungs, groups: base.rungs.groups.map((group) => (group.rung === rung ? { ...group, entries } : group)) },
  };
}

describe('renderToday', () => {
  it('caps the new-jobs rung at six cards and names the rest', () => {
    const html = renderToday(withEntries('new_jobs', jobEntries(59)), NOW);
    const section = rungSection(html, 'new_jobs');
    expect(section.match(/<article class="card/g)?.length).toBe(6);
    expect(section).toContain('and 53 more');
    expect(section).toContain('see Jobs');
    expect(section).toContain('data-tab="jobs"');
  });

  it('collapses the high-score rung to a count line with no entry cards', () => {
    const html = renderToday(withEntries('high_score_uncontacted', highScoreEntries(44)), NOW);
    const section = rungSection(html, 'high_score_uncontacted');
    expect(section).toContain('44 high-scoring people you have not contacted');
    expect(section).not.toContain('<article');
    expect(section).not.toContain('Person 0');
  });

  it('routes the collapsed high-score rung to the People tab', () => {
    const html = renderToday(withEntries('high_score_uncontacted', highScoreEntries(44)), NOW);
    const section = rungSection(html, 'high_score_uncontacted');
    // The collapsed line must not dead-end: it carries the same kind of
    // control the capped job rung carries, pointing at the tab that lists
    // the hidden people.
    expect(section).toContain('<button class="link" data-tab="people">see People</button>');
    expect(section).toContain('see People');
  });

  it('renders no more-row when the job count is exactly the cap', () => {
    const html = renderToday(withEntries('new_jobs', jobEntries(6)), NOW);
    const section = rungSection(html, 'new_jobs');
    expect(section.match(/<article class="card/g)?.length).toBe(6);
    // Nothing is hidden, so no "and N more" line — and never a "0 more" one.
    expect(section).not.toMatch(/and \d+ more/);
    expect(section).not.toContain('0 more');
    expect(section).not.toContain('class="more"');
  });

  it('uses the singular noun for one high-scoring person', () => {
    const html = renderToday(withEntries('high_score_uncontacted', highScoreEntries(1)), NOW);
    const section = rungSection(html, 'high_score_uncontacted');
    expect(section).toContain('1 high-scoring person you have not contacted');
    expect(section).not.toContain('1 high-scoring people');
    expect(section).not.toContain('people you have not contacted');
  });

  it('gives a populated urgent rung an accent and leaves empty rungs as one muted line', () => {
    const html = renderToday(payload(), NOW);
    expect(rungSection(html, 'accepted_not_messaged')).toContain('rung accent');
    for (const rung of ['replied_awaiting', 'drafted_unsent', 'high_score_uncontacted']) {
      const section = rungSection(html, rung);
      expect(section).not.toContain('accent');
      expect(section).not.toContain('<article');
      expect(section.match(/<p class="empty"/g)?.length).toBe(1);
    }
  });

  it('renders one stat chip per count, muting the zeros', () => {
    const html = renderToday(payload(), NOW);
    expect(html.match(/class="chip stat[ "]/g)?.length).toBe(7);
    expect(html).toContain('<span class="chip stat muted">0 accepted</span>');
    expect(html).toContain('<span class="chip stat">2 pending approvals</span>');
    expect(html).not.toContain('class="stat-label"');
  });

  it('renders the funnel as a list with no svg on Today', () => {
    const html = renderToday(payload(), NOW);
    expect(html).not.toContain('<svg');
    expect(html).toContain('Invited');
    expect(html).toContain('33%');
  });

  it('still renders all five rung headings when every rung is empty', () => {
    const base = payload();
    const groups = base.rungs.groups.map((group) => ({ ...group, entries: [] }));
    const html = renderToday({ ...base, rungs: { ...base.rungs, groups } }, NOW);
    for (const label of ['Accepted — message them', 'Replied — your turn', 'Drafted, never sent', 'New jobs, not applied', 'High score, never contacted']) {
      expect(html).toContain(label);
    }
  });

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

  it('renders the photo alone, never beside its own monogram', () => {
    // A media key is only present when a media record exists, so the image is
    // guaranteed and a monogram next to it is duplication, not a fallback.
    const html = renderToday(payload(), NOW);
    expect(html).toContain('<img class="avatar"');
    expect(html).not.toContain('class="monogram"');
    expect(html).not.toContain('media-wrapper');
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
    expect(html).toContain('<span class="chip stat">2 pending approvals</span>');
    expect(html).toContain('<span class="chip stat muted">0 accepted</span>');
    expect(html).toContain('<span class="chip stat muted">0% accept rate</span>');
  });

  it('shows the funnel conversion and pacing for today', () => {
    const html = renderToday(payload(), NOW);
    expect(html).toContain('Discovered');
    expect(html).toContain('1/10 today');
    expect(html).toContain('class="pacing-track"');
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
