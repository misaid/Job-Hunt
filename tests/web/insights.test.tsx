import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import Insights from '@/views/Insights';
import type { PerfPayload } from '../../src/shared/api-contract';

const base: PerfPayload = {
  funnel: [{ key: 'discovered', label: 'Discovered', count: 48, percentOfDiscovered: null }],
  overTime: [],
  groups: { groupBy: 'company', groups: [], totals: { sent: 20, accepted: 8, replied: 3, acceptRate: 40, replyRate: 15 } },
  scores: { buckets: [], total: 0, min: 0, max: 0 },
  pacing: { rows: [] },
  timeToAccept: { buckets: [], total: 0, min: 0, max: 0, unit: 'days' },
  timeToReply: { buckets: [], total: 0, min: 0, max: 0, unit: 'days' },
  heatmap: { dayparts: ['Morning', 'Midday', 'Afternoon', 'Evening'], rows: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, i) => ({ day, counts: [i === 0 ? 4 : 0, 0, 0, 0] })), max: 4 },
  pipeline: [{ stage: 'applied', label: 'Applied', count: 5 }, { stage: 'phone_screen', label: 'Phone screen', count: 2 }, { stage: 'onsite', label: 'Onsite', count: 0 }, { stage: 'offer', label: 'Offer', count: 1 }],
  leaderboard: [{ campaignId: 'c1', company: 'Acme', roleTitle: 'Data Engineer', status: 'active', archivedAt: null, companyMediaKey: null, targets: 10, contacted: 6, accepted: 4, replied: 3, topScore: 70, createdAt: '2026-10-01T00:00:00.000Z' }],
  attention: [{ rung: 'replied_awaiting', label: 'Replied, your turn', count: 2 }, { rung: 'drafted_unsent', label: 'Drafts', count: 0 }], attentionPeople: 2,
};

const render = (p: PerfPayload) => renderToStaticMarkup(<Insights payload={p} groupBy="company" onGroupBy={() => {}} />);

describe('Insights', () => {
  it('shows six KPI tiles', () => {
    const html = render(base);
    expect(html.match(/data-kpi="/g)).toHaveLength(6);
    expect(html).toContain('data-kpi="sent"');
    expect(html).toMatch(/data-kpi="replied"[^>]*>.*?15%/s);
  });

  it('shows the send-time heatmap with its busiest cell', () => {
    const html = render(base);
    expect(html).toContain('Send-time heatmap');
    expect(html).toContain('Morning');
    expect(html).toContain('aria-label="Mon Morning: 4 sends"');
  });

  it('shows the job pipeline, attention list and leaderboard', () => {
    const html = render(base);
    expect(html).toContain('Job pipeline');
    expect(html).toContain('Needs attention');
    expect(html).toContain('Replied, your turn');
    expect(html).toContain('Campaign leaderboard');
    expect(html).toContain('Acme');
    expect(html).toContain('50%');
  });

  it('says so when no campaign has been contacted yet', () => {
    expect(render({ ...base, leaderboard: [] })).toContain('No campaign has been contacted yet.');
  });

  it('draws the numbers on the first pass and leaves the charts for a later one', () => {
    // A static render is only the first pass: the charts arrive in the deferred one (see insights-deferred.test.tsx).
    const html = render(base);
    expect(html).toContain('People contacted');
    expect(html).not.toContain('by company');
  });
});
