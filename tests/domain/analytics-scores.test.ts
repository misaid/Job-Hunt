import { describe, expect, it } from 'vitest';
import { campaignRollup, scoreDistribution, type AnalyticsInput } from '../../src/domain/analytics.js';
import { DEFAULT_SETTINGS } from '../../src/config.js';
import type { Campaign, Person, ScoreBreakdown, Target } from '../../src/types.js';

const breakdown = (total: number): ScoreBreakdown => ({
  functionRelevance: total - 5, persona: 3, personaKind: 'peer',
  degreeBonus: 2, mutualBonus: 0, unknownTitlePenalty: 0, total,
});

const person = (n: number): Person => ({
  id: `per_${n}`, profileSlug: `p${n}`, name: `P${n}`, headline: '', company: 'Acme',
  profileUrl: `https://www.linkedin.com/in/p${n}`, degree: 2, relationship: 'none',
  discoveredAt: '2026-10-01T00:00:00.000Z', lastSeenAt: '2026-10-01T00:00:00.000Z',
});

const campaign = (id: string, company: string): Campaign => ({
  id, company, roleTitle: 'SWE', jobDescription: '', status: 'active', createdAt: '2026-10-01T00:00:00.000Z',
});

const target = (campaignId: string, personId: string, score: number, status: Target['status'] = 'new'): Target => ({
  campaignId, personId, score, scoreBreakdown: breakdown(score), status, updatedAt: '2026-10-01T00:00:00.000Z',
});

const state = (overrides: Partial<AnalyticsInput>): AnalyticsInput => ({
  campaigns: [], jobs: [], people: [], targets: [], interactions: [], approvals: [], variants: [],
  settings: { ...DEFAULT_SETTINGS },
  ...overrides,
});

describe('scoreDistribution', () => {
  it('buckets target scores in tens and sums the parts per bucket', () => {
    const input = state({
      people: [person(1), person(2), person(3)],
      campaigns: [campaign('cmp_1', 'Acme')],
      targets: [target('cmp_1', 'per_1', 8), target('cmp_1', 'per_2', 15), target('cmp_1', 'per_3', 42)],
    });
    const { buckets, total, min, max } = scoreDistribution(input);
    expect(total).toBe(3);
    expect(min).toBe(8);
    expect(max).toBe(42);
    expect(buckets.map((bucket) => [bucket.min, bucket.count])).toEqual([[0, 1], [10, 1], [20, 0], [30, 0], [40, 1]]);
    expect(buckets[0]?.parts.functionRelevance).toBe(3);
  });

  it('sums a negative penalty part without going negative overall', () => {
    const input = state({
      campaigns: [campaign('cmp_1', 'Acme')],
      people: [person(1)],
      targets: [{ ...target('cmp_1', 'per_1', 4), scoreBreakdown: { ...breakdown(4), unknownTitlePenalty: -6 } }],
    });
    const bucket = scoreDistribution(input).buckets[0];
    expect(bucket?.parts.unknownTitlePenalty).toBe(-6);
  });

  it('reports an empty histogram for no targets', () => {
    expect(scoreDistribution(state({}))).toEqual({ buckets: [], total: 0, min: 0, max: 0 });
  });
});

describe('campaignRollup', () => {
  it('counts targets, contacted, accepted and replied per campaign', () => {
    const input = state({
      campaigns: [campaign('cmp_1', 'Acme, Inc.')],
      people: [person(1), person(2), person(3)],
      targets: [
        target('cmp_1', 'per_1', 40, 'new'),
        target('cmp_1', 'per_2', 55, 'requested'),
        target('cmp_1', 'per_3', 61, 'replied'),
      ],
    });
    const [rollup] = campaignRollup(input);
    expect(rollup).toMatchObject({
      campaignId: 'cmp_1', company: 'Acme, Inc.', companyMediaKey: 'acme-inc',
      targets: 3, contacted: 2, accepted: 1, replied: 1, topScore: 61,
    });
  });

  it('counts as still to greet only the accepted people who have not been messaged', () => {
    const [rollup] = campaignRollup(state({
      campaigns: [campaign('cmp_1', 'Acme')],
      people: [person(1), person(2), person(3)],
      targets: [target('cmp_1', 'per_1', 40, 'connected'), target('cmp_1', 'per_2', 55, 'messaged'), target('cmp_1', 'per_3', 61, 'replied')],
    }));
    expect(rollup).toMatchObject({ accepted: 3, toGreet: 1 });
  });

  it('leaves topScore null for a campaign with no targets', () => {
    const [rollup] = campaignRollup(state({ campaigns: [campaign('cmp_1', 'Acme')] }));
    expect(rollup?.topScore).toBeNull();
    expect(rollup?.targets).toBe(0);
  });
});
