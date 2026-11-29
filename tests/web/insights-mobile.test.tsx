// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import Insights from '@/views/Insights';
import type { PerfPayload } from '../../src/shared/api-contract';

afterEach(cleanup);

const payload: PerfPayload = {
  funnel: [{ key: 'discovered', label: 'Discovered', count: 48, percentOfDiscovered: null }],
  overTime: [],
  groups: { groupBy: 'company', groups: [], totals: { sent: 20, accepted: 8, replied: 3, acceptRate: 40, replyRate: 15 } },
  scores: { buckets: [], total: 0, min: 0, max: 0 },
  pacing: { rows: [] },
  timeToAccept: { buckets: [], total: 0, min: 0, max: 0, unit: 'days' },
  timeToReply: { buckets: [], total: 0, min: 0, max: 0, unit: 'days' },
  heatmap: { dayparts: ['Morning'], rows: [{ day: 'Mon', counts: [4] }], max: 4 },
  pipeline: [{ stage: 'applied', label: 'Applied', count: 5 }],
  leaderboard: [],
  attention: [
    { rung: 'replied_awaiting', label: 'Replied, your turn', count: 2 },
    { rung: 'followups_due', label: 'Follow-ups due', count: 2 },
    { rung: 'drafted_unsent', label: 'Drafts', count: 1 },
    { rung: 'new_jobs', label: 'New jobs', count: 0 },
  ],
  attentionPeople: 4,
};

const show = () => render(<Insights payload={payload} groupBy="company" onGroupBy={() => {}} />);

/** The same dashboard with messages sent but nobody replying yet. */
const noReplies: PerfPayload = {
  ...payload,
  funnel: [
    ...payload.funnel,
    { key: 'messaged', label: 'Messaged', count: 3, percentOfDiscovered: 6 },
  ],
  groups: { ...payload.groups, totals: { ...payload.groups.totals, replied: 0, replyRate: 0 } },
};

const kpi = (id: string): HTMLElement => {
  const tile = document.querySelector(`[data-kpi="${id}"]`);
  if (!tile) throw new Error(`missing KPI ${id}`);
  return tile as HTMLElement;
};

describe('Insights on phones', () => {
  it('keeps the headline plain and leaves the overlap note to the wider card', () => {
    show();
    const headline = screen.getByText(/people are waiting on you/);
    expect(headline.parentElement?.querySelectorAll('span')).toHaveLength(1);
    expect(screen.queryByText(/Categories add up to/)).toBeNull();

    const footnote = screen.getByText('Lists overlap, so they add up to 5.');
    expect(footnote.className).toContain('max-md:hidden');
    expect(footnote.className).not.toMatch(/(^|\s)md:hidden(\s|$)/);
  });

  it('hides zero-count attention rows on phones but leaves them on desktop', () => {
    show();
    const zeroRow = screen.getByText('New jobs').closest('li');
    expect(zeroRow?.className).toContain('max-md:hidden');
    expect(zeroRow?.className).not.toMatch(/(^|\s)hidden(\s|$)/);

    const countedRow = screen.getByText('Replied, your turn').closest('li');
    expect(countedRow?.className).not.toContain('max-md:hidden');
  });

  it('moves an empty reply rate into secondary text on phones but keeps the desktop headline', () => {
    render(<Insights payload={noReplies} groupBy="company" onGroupBy={() => {}} />);
    const tile = kpi('replied');
    const value = tile.querySelector('b');
    const icon = tile.querySelector('span');
    const sub = tile.querySelectorAll('span')[1];

    expect(value?.textContent).toBe('0%');
    expect(value?.className).toContain('max-md:hidden');
    expect(value?.className).toContain('text-2xl font-extrabold');
    expect(icon?.className).toContain('max-md:hidden');
    expect(sub?.textContent).toBe('0 of 3 messaged');
    expect(sub?.className).not.toMatch(/(^|\s)hidden(\s|$)/);
  });

  it('keeps a reply rate with replies prominent on phones', () => {
    show();
    const tile = kpi('replied');
    expect(tile.querySelector('b')?.textContent).toBe('15%');
    expect(tile.querySelector('b')?.className).not.toContain('max-md:hidden');
    expect(tile.querySelector('span')?.className).not.toContain('max-md:hidden');
  });

  it('renders Insights with score data without crashing on phones', () => {
    const richPayload: PerfPayload = {
      funnel: [
        { key: 'discovered', label: 'Discovered', count: 200, percentOfDiscovered: null },
        { key: 'invited', label: 'Invited', count: 50, percentOfDiscovered: 25 },
        { key: 'accepted', label: 'Accepted', count: 10, percentOfDiscovered: 5 },
      ],
      overTime: [],
      groups: {
        groupBy: 'variant',
        groups: [
          { key: 'direct', sent: 2, accepted: 1, replied: 1, acceptRate: 50, replyRate: 50, confidence: 'low', positive: 1, neutral: 0, negative: 0, positiveRate: 100 },
          { key: 'none', sent: 1, accepted: 0, replied: 0, acceptRate: 0, replyRate: 0, confidence: 'low', positive: 0, neutral: 0, negative: 0, positiveRate: 0 },
        ],
        totals: { sent: 3, accepted: 1, replied: 1, acceptRate: 33, replyRate: 33 },
      },
      scores: { buckets: [{ min: 0, max: 9, count: 1, parts: { functionRelevance: 8, persona: 0, degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0 } }], total: 1, min: 8, max: 8 },
      pacing: { rows: [{ kind: 'invite', label: 'connection requests', today: 3, week: 3, dailyCap: 10, weeklyCap: 40 }] },
      timeToAccept: { buckets: [{ min: 0, max: 1, count: 1 }], total: 1, min: 0.5, max: 0.5, unit: 'days' },
      timeToReply: { buckets: [{ min: 1, max: 2, count: 1 }], total: 1, min: 1, max: 2, unit: 'days' },
      heatmap: { dayparts: ['Morning', 'Midday', 'Afternoon', 'Evening'], rows: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, i) => ({ day, counts: [i === 0 ? 4 : 0, 0, 0, 0] })), max: 4 },
      pipeline: [{ stage: 'applied', label: 'Applied', count: 5 }, { stage: 'phone_screen', label: 'Phone screen', count: 2 }, { stage: 'onsite', label: 'Onsite', count: 0 }, { stage: 'offer', label: 'Offer', count: 1 }],
      leaderboard: [{ campaignId: 'c1', company: 'Acme', roleTitle: 'Data Engineer', status: 'active', archivedAt: null, companyMediaKey: null, targets: 10, contacted: 6, accepted: 4, replied: 3, topScore: 70, createdAt: '2026-10-01T00:00:00.000Z' }],
      attention: [{ rung: 'replied_awaiting', label: 'Replied', count: 0 }], attentionPeople: 0,
    };

    // Should render without throwing
    const { container } = render(<Insights payload={richPayload} groupBy="company" onGroupBy={() => {}} />);
    const html = container.innerHTML;
    expect(html).toContain('Target score composition');
    expect(html).toContain('data-chart="scores"');
  });
});

describe('Insights stat cards drop the phone shadow and keep a hierarchy', () => {
  it('removes the drop shadow from stat cards on phones and uses a subtle border instead, desktop unchanged', () => {
    show();
    for (const id of ['sent', 'accepted', 'replied', 'discovered', 'applied']) {
      const tile = kpi(id);
      expect(tile.className).toContain('max-md:shadow-none');
      expect(tile.className).toContain('max-md:border');
      expect(tile.className).toContain('max-md:border-line');
      // desktop markup untouched: no unscoped shadow removal or border classes
      expect(tile.className).not.toMatch(/(^|\s)shadow-none(\s|$)/);
      expect(tile.className).not.toMatch(/(^|\s)border-line(\s|$)/);
      expect(tile.className).not.toMatch(/(^|\s)border(\s|$)/);
    }
  });

  it('keeps soft elevation on the primary needs-attention card on phones', () => {
    show();
    const primary = kpi('need-you');
    expect(primary.className).toContain('surface-card');
    expect(primary.className).not.toContain('max-md:shadow-none');
  });

  it('gives the Open Outreach link a 44px phone height while keeping desktop sizing', () => {
    show();
    const link = screen.getByText('Open Outreach');
    expect(link.className).toContain('max-md:min-h-[44px]');
    expect(link.className).toContain('min-h-10');
    expect(link.className).not.toMatch(/(^|\s)min-h-\[44px\](\s|$)/);
  });
});
