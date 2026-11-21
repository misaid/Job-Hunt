import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import Performance from '@/views/Performance';
import type { PerfPayload } from '../../src/shared/api-contract';

const base: PerfPayload = {
  funnel: [
    { key: 'discovered', label: 'Discovered', count: 48, percentOfDiscovered: null },
    { key: 'invited', label: 'Invited', count: 0, percentOfDiscovered: 0 },
  ],
  overTime: [],
  groups: { groupBy: 'variant', groups: [], totals: { sent: 0, accepted: 0, replied: 0, acceptRate: 0, replyRate: 0 } },
  scores: { buckets: [], total: 0, min: 0, max: 0 },
  pacing: { rows: [{ kind: 'invite', label: 'connection requests', today: 0, week: 0, dailyCap: 10, weeklyCap: 40 }] },
  timeToAccept: { buckets: [], total: 0, min: 0, max: 0, unit: 'days' },
  timeToReply: { buckets: [], total: 0, min: 0, max: 0, unit: 'days' },
  heatmap: { dayparts: ['Morning', 'Midday', 'Afternoon', 'Evening'], rows: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => ({ day, counts: [0, 0, 0, 0] })), max: 0 },
  pipeline: [{ stage: 'applied', label: 'Applied', count: 0 }, { stage: 'phone_screen', label: 'Phone screen', count: 0 }, { stage: 'onsite', label: 'Onsite', count: 0 }, { stage: 'offer', label: 'Offer', count: 0 }],
  leaderboard: [],
  attention: [{ rung: 'replied_awaiting', label: 'Replied', count: 0 }], attentionPeople: 0,
};

const rich: PerfPayload = {
  ...base,
  overTime: [
    { bucket: '2026-10-19', sent: 1, accepted: 1, replied: 0, acceptRate: 100, replyRate: 0 },
    { bucket: '2026-10-20', sent: 2, accepted: 0, replied: 1, acceptRate: 0, replyRate: 50 },
  ],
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
  timeToReply: { buckets: [{ min: 1, max: 2, count: 1 }], total: 1, min: 1, max: 1, unit: 'days' },
};

/** The same payload as the server would send for another grouping. */
const withGrouping = (payload: PerfPayload, groupBy: 'variant' | 'company' | 'day'): PerfPayload => ({ ...payload, groups: { ...payload.groups, groupBy } });

function render(payload: PerfPayload, groupBy: 'variant' | 'company' | 'day' = 'variant'): string {
  return renderToStaticMarkup(<Performance payload={payload} groupBy={groupBy} onGroupBy={() => {}} />);
}

/** The charts a view draws, by the name each chart carries. */
function chartNames(html: string): string[] {
  return (html.match(/data-chart="[^"]+"/g) ?? []).map((name) => name.slice(12, -1));
}

describe('Performance', () => {
  it('shows an explicit empty state for a variant grouping with no tagged sends', () => {
    const html = render(base);
    expect(html).toContain('No sends tagged to a variant yet');
    expect(html).toContain('Discovered');
  });

  it('says there is no activity yet instead of drawing an empty line chart', () => {
    const html = render(base, 'company');
    expect(html).toContain('No sends yet');
    // The funnel and the two pacing charts are still there.
    expect(chartNames(html)).toEqual(['funnel', 'pacing-today', 'pacing-week']);
    expect(chartNames(html)).not.toContain('rates');
    expect(chartNames(html)).not.toContain('groups');
    expect(chartNames(html)).not.toContain('scores');
  });

  it('draws a chart for every section once there is data', () => {
    const html = render(rich);
    expect(chartNames(html)).toEqual([
      'funnel',
      'rates',
      'groups',
      'scores',
      'pacing-today',
      'pacing-week',
      'time-to-accept',
      'time-to-reply',
    ]);
    expect(html).toContain('direct');
    expect(html).toContain('cap 10');
    expect(html).toContain('cap 40');
  });

  it('shows sample confidence and reply sentiment beside the grouped rates', () => {
    const html = render(rich);
    expect(html).toContain('sentiment');
  });

  it('labels a variant group as its code and name instead of the raw id', () => {
    const labelled: PerfPayload = {
      ...rich,
      groups: {
        ...rich.groups,
        groups: [{ ...rich.groups.groups[0]!, key: 'var_9f3a', label: 'M1 · Direct ask' }],
      },
    };
    const html = render(labelled);
    expect(html).toContain('M1 · Direct ask');
    expect(html).not.toContain('var_9f3a');
  });

  it('says there is no accept/reply timing yet instead of drawing an empty histogram', () => {
    const html = render(base);
    expect(html).toContain('No accepted connections yet');
    expect(html).toContain('No logged replies yet');
    expect(chartNames(html)).not.toContain('time-to-accept');
    expect(chartNames(html)).not.toContain('time-to-reply');
  });

  it('says there are no scores when no targets exist', () => {
    expect(render(base)).toContain('No scored targets yet');
  });

  it('keeps the group-by control', () => {
    const html = render(withGrouping(rich, 'day'), 'day');
    for (const option of ['variant', 'company', 'day']) {
      expect(html).toContain(`data-group="${option}"`);
    }
    expect(html).toContain('By day');
  });

  it('names the grouping in the rollup table', () => {
    const html = render(withGrouping(rich, 'company'), 'company');
    expect(html).toContain('By company');
    expect(html).toContain('50%');
  });

  it('keeps the score composition note', () => {
    expect(render(rich)).toContain('colours split the score into its parts');
  });

  it('labels the grouping by the payload on screen, not the button just pressed, while the new grouping loads', () => {
    // The reader has clicked "company" but the variant payload is still showing (dimmed) until the fetch lands.
    const html = render(rich, 'company');
    expect(html).toContain('By variant');
    expect(html).not.toContain('By company');
  });
});
