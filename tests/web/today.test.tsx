import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import Today from '@/views/Today';
import type { RungEntry, RungKey } from '../../src/shared/analytics-contract';
import type { SummaryPayload } from '../../src/shared/api-contract';

const NOW = new Date('2026-10-20T12:00:00.000Z');

function payload(): SummaryPayload {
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
  };
}

/** The markup of one rung section, so assertions cannot leak across rungs. */
function rungSection(html: string, rung: RungKey): string {
  const start = html.indexOf(`data-rung="${rung}"`);
  if (start === -1) return '';
  return html.slice(html.lastIndexOf('<section', start), html.indexOf('</section>', start));
}

/** The markup of the card that carries a title, so media assertions cannot leak. */
function cardWith(html: string, title: string): string {
  const at = html.indexOf(title);
  if (at === -1) return '';
  return html.slice(html.lastIndexOf('<article', at), html.indexOf('</article>', at));
}

function hasClass(markup: string, name: string): boolean {
  return markup.match(new RegExp(`class="[^"]*\\b${name}\\b[^"]*"`)) !== null;
}

function jobEntries(count: number): RungEntry[] {
  return Array.from({ length: count }, (_unused, index) => ({
    rung: 'new_jobs' as const, jobId: `job_${index}`, title: `Job ${index}`, subtitle: 'Acme',
    at: '2026-10-19T12:00:00.000Z', mediaKey: 'acme',
  }));
}

function highScoreEntries(count: number): RungEntry[] {
  return Array.from({ length: count }, (_unused, index) => ({
    rung: 'high_score_uncontacted' as const, personId: `per_${index}`, title: `Person ${index}`, subtitle: 'Acme',
    at: '2026-10-19T12:00:00.000Z', mediaKey: null, score: 40,
  }));
}

function withEntries(rung: RungKey, entries: RungEntry[]): SummaryPayload {
  const base = payload();
  return {
    ...base,
    rungs: { ...base.rungs, groups: base.rungs.groups.map((group) => (group.rung === rung ? { ...group, entries } : group)) },
  };
}

function render(data: SummaryPayload): string {
  return renderToStaticMarkup(<Today payload={data} onNavigate={() => {}} now={NOW} />);
}

describe('Today', () => {
  it('caps the new-jobs rung at six cards and names the rest', () => {
    const section = rungSection(render(withEntries('new_jobs', jobEntries(59))), 'new_jobs');
    expect(section.match(/<article/g)?.length).toBe(6);
    expect(section).toContain('and 53 more');
    expect(section).toContain('see Jobs');
    expect(section).toContain('data-tab="jobs"');
  });

  it('collapses the high-score rung to a count line with no entry cards', () => {
    const section = rungSection(render(withEntries('high_score_uncontacted', highScoreEntries(44))), 'high_score_uncontacted');
    expect(section).toContain('44 high-scoring people you have not contacted');
    expect(section).not.toContain('<article');
    expect(section).not.toContain('Person 0');
  });

  it('routes the collapsed high-score rung to the People tab', () => {
    const section = rungSection(render(withEntries('high_score_uncontacted', highScoreEntries(44))), 'high_score_uncontacted');
    // The collapsed line must not dead-end: it carries the same kind of
    // control the capped job rung carries, pointing at the tab that lists
    // the hidden people.
    expect(section).toContain('data-tab="people"');
    expect(section).toContain('see People');
  });

  it('renders no more-row when the job count is exactly the cap', () => {
    const section = rungSection(render(withEntries('new_jobs', jobEntries(6))), 'new_jobs');
    expect(section.match(/<article/g)?.length).toBe(6);
    // Nothing is hidden, so no "and N more" line — and never a "0 more" one.
    expect(section).not.toMatch(/and \d+ more/);
    expect(section).not.toContain('0 more');
    expect(section).not.toContain('class="more');
  });

  it('uses the singular noun for one high-scoring person', () => {
    const section = rungSection(render(withEntries('high_score_uncontacted', highScoreEntries(1))), 'high_score_uncontacted');
    expect(section).toContain('1 high-scoring person you have not contacted');
    expect(section).not.toContain('1 high-scoring people');
    expect(section).not.toContain('people you have not contacted');
  });

  it('gives a populated urgent rung an accent and leaves empty rungs as one muted line', () => {
    const html = render(payload());
    expect(hasClass(rungSection(html, 'accepted_not_messaged'), 'accent')).toBe(true);
    for (const rung of ['replied_awaiting', 'drafted_unsent', 'high_score_uncontacted'] as const) {
      const section = rungSection(html, rung);
      expect(hasClass(section, 'accent')).toBe(false);
      expect(section).not.toContain('<article');
      expect(section.match(/class="empty/g)?.length).toBe(1);
    }
  });

  it('renders one stat chip per count, muting the zeros', () => {
    const html = render(payload());
    const chips = (html.match(/class="[^"]*"/g) ?? []).filter((attr) => /\bchip\b/.test(attr));
    const stats = chips.filter((chip) => /\bstat\b/.test(chip));
    expect(stats.length).toBe(7);
    const muted = stats.filter((chip) => /\bmuted\b/.test(chip));
    expect(muted.length).toBe(3);
    expect(html).toContain('0 accepted');
    expect(html).toContain('2 pending approvals');
  });

  it('renders the funnel as a list, not a chart', () => {
    // Today draws the funnel as text (FunnelList), unlike Performance's
    // recharts version — no <figure data-chart> for it, even though the page
    // carries lucide icons elsewhere (svg is no longer page-wide forbidden).
    const html = render(payload());
    expect(html).not.toContain('data-chart="funnel"');
    expect(html).toContain('Invited');
    expect(html).toContain('33%');
  });

  it('still renders all five rung headings when every rung is empty', () => {
    const base = payload();
    const groups = base.rungs.groups.map((group) => ({ ...group, entries: [] }));
    const html = render({ ...base, rungs: { ...base.rungs, groups } });
    for (const label of ['Accepted — message them', 'Replied — your turn', 'Drafted, never sent', 'New jobs, not applied', 'High score, never contacted']) {
      expect(html).toContain(label);
    }
  });

  it('renders every rung, including the empty ones', () => {
    const html = render(payload());
    for (const label of ['Accepted — message them', 'Replied — your turn', 'Drafted, never sent', 'New jobs, not applied', 'High score, never contacted']) {
      expect(html).toContain(label);
    }
    // Each empty rung renders its own empty-state paragraph.
    expect(html.match(/class="empty/g)?.length).toBe(3);
  });

  it('points a person card at its media route and shows an age', () => {
    const html = render(payload());
    expect(html).toContain('data-media="person"');
    expect(html).toContain('2 days ago');
    expect(html).toContain('Dana Reed');
  });

  it('renders the photo alone, never beside its own monogram', () => {
    // A media key is only present when a media record exists, so the picture
    // is the whole avatar: a monogram next to it would double the identity up.
    // Radix swaps the picture in once it has loaded, so the markup carries
    // the avatar and nothing else.
    const card = cardWith(render(payload()), 'Dana Reed');
    expect(card).toContain('data-media="person"');
    expect(card).not.toContain('monogram');
    expect(card).not.toContain('DR');
  });

  it('renders a monogram instead of an image when there is no media key', () => {
    const base = payload();
    const groups = base.rungs.groups.map((group) => ({
      ...group,
      entries: group.entries.map((entry) => ({ ...entry, mediaKey: null })),
    }));
    const html = render({ ...base, rungs: { ...base.rungs, groups } });
    expect(html).not.toContain('<img');
    expect(html).toContain('monogram');
    expect(html).toContain('DR');
  });

  it('shows the top-strip counts and the funnel', () => {
    const html = render(payload());
    expect(html).toContain('2 pending approvals');
    expect(html).toContain('0 accepted');
    expect(html).toContain('0% accept rate');
  });

  it('shows the funnel conversion and pacing for today', () => {
    const html = render(payload());
    expect(html).toContain('Discovered');
    expect(html).toContain('1/10 today');
    expect(html).toContain('pacing-track');
  });

  it('escapes a hostile name so it cannot inject markup', () => {
    const base = payload();
    const groups = base.rungs.groups.map((group) => ({
      ...group,
      entries: group.entries.map((entry) => ({ ...entry, title: '<img src=x onerror=alert(1)>' })),
    }));
    const html = render({ ...base, rungs: { ...base.rungs, groups } });
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img');
  });
});
