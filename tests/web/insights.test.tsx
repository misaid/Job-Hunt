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
  heatmap: { weeks: ['This week', 'Last week', '2 weeks ago', '3 weeks ago'], rows: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, i) => ({ day, counts: [i === 0 ? 4 : 0, 0, 0, 0] })), max: 4 },
  jobHeatmap: { weeks: ['This week', 'Last week', '2 weeks ago', '3 weeks ago'], rows: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, i) => ({ day, counts: [i === 1 ? 3 : 0, 0, 0, 0] })), max: 3 },
  pipeline: [{ stage: 'applied', label: 'Applied', count: 5 }, { stage: 'phone_screen', label: 'Phone screen', count: 2 }, { stage: 'onsite', label: 'Onsite', count: 0 }, { stage: 'offer', label: 'Offer', count: 1 }],
  leaderboard: [{ campaignId: 'c1', company: 'Acme', roleTitle: 'Data Engineer', status: 'active', archivedAt: null, companyMediaKey: null, targets: 10, contacted: 6, accepted: 4, toGreet: 4, replied: 3, topScore: 70, createdAt: '2026-10-01T00:00:00.000Z' }],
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

  it('says what the accept and reply rates are out of, so they cannot be read as the funnel counts', () => {
    const funnel = [
      { key: 'discovered' as const, label: 'Discovered', count: 48, percentOfDiscovered: null },
      { key: 'invited' as const, label: 'Invited', count: 20, percentOfDiscovered: 42 },
      { key: 'accepted' as const, label: 'Accepted', count: 9, percentOfDiscovered: 19 },
      { key: 'messaged' as const, label: 'Messaged', count: 20, percentOfDiscovered: 42 },
      { key: 'replied' as const, label: 'Replied', count: 4, percentOfDiscovered: 8 },
    ];
    const html = render({ ...base, funnel });
    expect(html).toMatch(/data-kpi="accepted"[^]*?8 of 20 invited/);
    expect(html).toMatch(/data-kpi="replied"[^]*?3 of 20 messaged/);
  });

  it('does not invent a basis when the funnel count does not reproduce the rate', () => {
    const funnel = [{ key: 'messaged' as const, label: 'Messaged', count: 17, percentOfDiscovered: 35 }];
    const html = render({ ...base, funnel });
    expect(html).not.toContain('of 17 messaged');
    expect(html).toContain('3 replied');
  });

  it('gives every KPI tile a sub-line, so the tiles are the same height', () => {
    const html = render(base);
    expect(html.match(/data-kpi="(sent|accepted|replied|discovered|applied)"/g)).toHaveLength(5);
    expect(html.match(/min-h-4/g)).toHaveLength(5);
  });

  it('shows the send-time heatmap with its busiest cell and a five-step legend', () => {
    const html = render(base);
    expect(html).toContain('Send-time heatmap');
    expect(html).toContain('This week');
    expect(html).toContain('aria-label="Mon This week: 4 sends"');
    expect(html).toContain('data-heat-level="peak"');
    expect(html).toContain('data-heat-level="none"');
    expect(html).toContain('Quiet');
    expect(html).toContain('Busy');
    expect(html.match(/data-heat-swatch=/g)).toHaveLength(10);
  });

  it('uses the same week columns for sends as for applications', () => {
    const html = render({ ...base, heatmap: {
      weeks: ['This week', 'Last week', '2 weeks ago', '3 weeks ago'],
      rows: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, i) => ({ day, counts: [i === 0 ? 4 : 0, 0, 0, 0] })),
      max: 4,
    } });
    expect(html).toContain('aria-label="Mon This week: 4 sends"');
    expect(html).not.toContain('Morning');
  });

  it('gives heat cells a level that rises with their count', () => {
    const heatmap = {
      weeks: ['This week', 'Last week', '2 weeks ago', '3 weeks ago'],
      rows: [{ day: 'Mon', counts: [0, 2, 5, 8] }],
      max: 8,
    };
    const html = render({ ...base, heatmap });
    expect(html).toContain('data-heat-level="none"');
    expect(html).toContain('data-heat-level="low"');
    expect(html).toContain('data-heat-level="high"');
    expect(html).toContain('data-heat-level="peak"');
  });

  it('totals the send heatmap columns in a final row', () => {
    const heatmap = {
      weeks: ['This week', 'Last week', '2 weeks ago', '3 weeks ago'],
      rows: [
        { day: 'Mon', counts: [2, 0, 2, 0] },
        { day: 'Tue', counts: [3, 4, 0, 5] },
      ],
      max: 5,
    };
    const sendSection = render({ ...base, heatmap }).split('Job heatmap')[0] ?? '';
    expect(sendSection).toContain('>Total<');
    expect(sendSection).toContain('aria-label="Total This week: 5 sends"');
    expect(sendSection).toContain('aria-label="Total Last week: 4 sends"');
    expect(sendSection).toContain('aria-label="Total 2 weeks ago: 2 sends"');
    expect(sendSection).toContain('aria-label="Total 3 weeks ago: 5 sends"');
    expect(sendSection.indexOf('aria-label="Tue 3 weeks ago: 5 sends"')).toBeLessThan(sendSection.indexOf('aria-label="Total This week: 5 sends"'));
  });

  it('totals the job heatmap columns in a final row', () => {
    const jobHeatmap = {
      weeks: ['This week', 'Last week', '2 weeks ago', '3 weeks ago'],
      rows: [
        { day: 'Mon', counts: [2, 2, 0, 0] },
        { day: 'Tue', counts: [0, 3, 4, 0] },
      ],
      max: 4,
    };
    const jobSection = render({ ...base, jobHeatmap }).split('Job heatmap')[1] ?? '';
    expect(jobSection).toContain('>Total<');
    expect(jobSection).toContain('aria-label="Total This week: 2 applications"');
    expect(jobSection).toContain('aria-label="Total Last week: 5 applications"');
    expect(jobSection).toContain('aria-label="Total 2 weeks ago: 4 applications"');
    expect(jobSection).toContain('aria-label="Total 3 weeks ago: 0 applications"');
    expect(jobSection.indexOf('aria-label="Tue 3 weeks ago: 0 applications"')).toBeLessThan(jobSection.indexOf('aria-label="Total This week: 2 applications"'));
  });

  it('colours total cells against the busiest total, not the busiest day', () => {
    const heatmap = {
      weeks: ['This week', 'Last week', '2 weeks ago', '3 weeks ago'],
      rows: [
        { day: 'Mon', counts: [2, 2, 2, 1] },
        { day: 'Tue', counts: [2, 1, 0, 0] },
      ],
      max: 2,
    };
    const html = render({ ...base, heatmap });
    const cell = (label: string) => html.match(new RegExp(`<span[^>]*aria-label="${label}"[^>]*>`))?.[0] ?? '';
    expect(cell('Total This week: 4 sends')).toContain('data-heat-level="peak"');
    expect(cell('Total Last week: 3 sends')).toContain('data-heat-level="high"');
    expect(cell('Total 2 weeks ago: 2 sends')).toContain('data-heat-level="mid"');
    expect(cell('Total 3 weeks ago: 1 sends')).toContain('data-heat-level="low"');
    expect(cell('Mon This week: 2 sends')).toContain('data-heat-level="peak"');
    expect(cell('Mon 3 weeks ago: 1 sends')).toContain('data-heat-level="mid"');
  });

  it('gives total cells the same styling as day cells', () => {
    const html = render(base);
    const classesFor = (label: string) => html.match(new RegExp(`<span[^>]*aria-label="${label}"[^>]*class="([^"]+)"`))?.[1] ?? '';
    expect(classesFor('Total This week: 4 sends')).toBe(classesFor('Mon This week: 4 sends'));
    expect(html).toContain('<span class="self-center">Total</span>');
  });

  it('lets the active theme colour the KPI chips and pipeline bars', () => {
    const html = render(base);
    expect(html).toMatch(/data-kpi="sent"[^>]*>.*?bg-accent-soft text-accent-ink/s);
    expect(html).toContain('bg-accent-ink');
    expect(html).not.toContain('rounded-full bg-primary');
  });

  it('puts the job heatmap beside the send-time heatmap and the lower panels beneath both', () => {
    const html = render(base);
    expect(html).toContain('Job heatmap');
    expect(html).toContain('aria-label="Tue This week: 3 applications"');
    const sends = html.indexOf('Send-time heatmap');
    const jobs = html.indexOf('Job heatmap');
    const pipeline = html.indexOf('Job pipeline');
    const leaderboard = html.indexOf('Campaign leaderboard');
    expect(sends).toBeGreaterThanOrEqual(0);
    expect(jobs).toBeGreaterThan(sends);
    expect(pipeline).toBeGreaterThan(jobs);
    expect(leaderboard).toBeGreaterThan(pipeline);
  });

  it('shows an empty job heatmap without inventing application counts', () => {
    const html = render({ ...base, jobHeatmap: { weeks: ['This week', 'Last week', '2 weeks ago', '3 weeks ago'], rows: base.jobHeatmap.rows.map((row) => ({ ...row, counts: [0, 0, 0, 0] })), max: 0 } });
    expect(html).toContain('No applications yet.');
    expect(html).not.toContain('applications"');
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

  it('says so when no campaign has been contacted', () => {
    expect(render({ ...base, leaderboard: [] })).toContain('No campaigns contacted.');
  });

  it('draws the numbers on the first pass and leaves the charts for a later one', () => {
    // A static render is only the first pass: the charts arrive in the deferred one (see insights-deferred.test.tsx).
    const html = render(base);
    expect(html).toContain('People contacted');
    expect(html).not.toContain('by company');
  });
});
