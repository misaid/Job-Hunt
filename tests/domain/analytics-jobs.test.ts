import { describe, expect, it } from 'vitest';
import { jobOutreach, jobOutreachLookup, type AnalyticsInput } from '../../src/domain/analytics.js';
import { DEFAULT_SETTINGS } from '../../src/config.js';
import type { Campaign, Person, ScoreBreakdown, Target } from '../../src/types.js';

const breakdown: ScoreBreakdown = {
  functionRelevance: 30, persona: 10, personaKind: 'peer', degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 40,
};

const person = (n: number): Person => ({
  id: `per_${n}`, profileSlug: `p${n}`, name: `P${n}`, headline: '', company: 'Acme',
  profileUrl: `https://www.linkedin.com/in/p${n}`, degree: 2, relationship: 'none',
  discoveredAt: '2026-10-01T00:00:00.000Z', lastSeenAt: '2026-10-01T00:00:00.000Z',
});

const campaign = (id: string, company: string): Campaign => ({
  id, company, roleTitle: 'SWE', jobDescription: '', status: 'active', createdAt: '2026-10-01T00:00:00.000Z',
});

const target = (campaignId: string, personId: string, status: Target['status']): Target => ({
  campaignId, personId, score: 40, scoreBreakdown: breakdown, status, updatedAt: '2026-10-01T00:00:00.000Z',
});

const state = (overrides: Partial<AnalyticsInput>): AnalyticsInput => ({
  campaigns: [], jobs: [], people: [], targets: [], interactions: [], approvals: [], variants: [], media: [],
  settings: { ...DEFAULT_SETTINGS },
  ...overrides,
});

describe('jobOutreach', () => {
  it('sums contacted, accepted, and replied across every campaign at the job\'s company', () => {
    const input = state({
      campaigns: [campaign('cmp_1', 'Acme, Inc.'), campaign('cmp_2', 'Acme, Inc.')],
      people: [person(1), person(2), person(3)],
      targets: [
        target('cmp_1', 'per_1', 'requested'),
        target('cmp_1', 'per_2', 'replied'),
        target('cmp_2', 'per_3', 'connected'),
      ],
    });
    // The job's own company string differs in punctuation/case from the campaign's,
    // the same normalization gap the shared company logo already bridges.
    expect(jobOutreach(input, 'acme inc')).toEqual({ contacted: 3, accepted: 2, replied: 1 });
  });

  it('reports zeros for a company with no matching campaign', () => {
    const input = state({ campaigns: [campaign('cmp_1', 'Globex')] });
    expect(jobOutreach(input, 'Acme')).toEqual({ contacted: 0, accepted: 0, replied: 0 });
  });

  it('answers the same as jobOutreach for every company, from one rollup', () => {
    const input = state({
      campaigns: [campaign('cmp_1', 'Acme, Inc.'), campaign('cmp_2', 'Acme, Inc.'), campaign('cmp_3', 'Globex')],
      people: [person(1), person(2), person(3)],
      targets: [target('cmp_1', 'per_1', 'requested'), target('cmp_2', 'per_2', 'replied'), target('cmp_3', 'per_3', 'connected')],
    });
    const lookup = jobOutreachLookup(input);
    for (const company of ['acme inc', 'Globex', 'Nowhere']) expect(lookup(company)).toEqual(jobOutreach(input, company));
    // A caller may change what it gets back without touching the shared totals.
    Object.assign(lookup('Globex'), { contacted: 99 });
    expect(lookup('Globex').contacted).toBe(1);
  });
});
