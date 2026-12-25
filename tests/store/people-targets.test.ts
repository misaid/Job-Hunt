import { describe, expect, it } from 'vitest';
import type { RawPerson, ScoreBreakdown } from '../../src/types.js';
import { useTempStore } from '../helpers/temp.js';

const tmp = useTempStore(() => NOW);
const NOW = new Date('2026-10-19T12:00:00.000Z');

const breakdown = (total: number): ScoreBreakdown => ({
  functionRelevance: total, persona: 0, personaKind: 'other',
  degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total,
});

const raw = (slug: string, company = 'Acme'): RawPerson => ({
  profileSlug: slug, name: 'Dana Reed', headline: 'Staff Engineer', company,
  profileUrl: `https://www.linkedin.com/in/${slug}`, degree: 2,
});

describe('Store people', () => {
  it('upserts by profile slug, refreshing lastSeenAt and never duplicating', () => {
    const first = tmp.store.upsertPerson(raw('dana-reed'));
    const second = tmp.store.upsertPerson({ ...raw('dana-reed'), headline: 'Engineering Manager' });
    expect(second.id).toBe(first.id);
    expect(tmp.store.raw().people).toHaveLength(1);
    expect(second.headline).toBe('Engineering Manager');
    expect(second.discoveredAt).toBe(NOW.toISOString());
  });

  it('keeps one person record when the same person appears at two companies', () => {
    const a = tmp.store.upsertPerson(raw('dana-reed', 'Acme'));
    const b = tmp.store.upsertPerson(raw('dana-reed', 'Globex'));
    expect(b.id).toBe(a.id);
    expect(tmp.store.raw().people).toHaveLength(1);
    const c1 = tmp.store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'a' });
    const c2 = tmp.store.createCampaign({ company: 'Globex', roleTitle: 'SWE', jobDescription: 'b' });
    tmp.store.upsertTarget(c1.id, a.id, 60, breakdown(60));
    tmp.store.upsertTarget(c2.id, b.id, 55, breakdown(55));
    expect(tmp.store.raw().targets).toHaveLength(2);
    expect(tmp.store.listTargets({ campaignId: c2.id })).toHaveLength(1);
  });

  it('tracks relationship and notes', () => {
    const person = tmp.store.upsertPerson(raw('dana-reed'));
    expect(person.relationship).toBe('none');
    expect(tmp.store.setPersonRelationship(person.id, 'pending').relationship).toBe('pending');
    expect(tmp.store.setPersonRelationship(person.id, 'connected', 1).degree).toBe(1);
    expect(tmp.store.setPersonNote(person.id, 'shared bootcamp').notes).toBe('shared bootcamp');
  });
});

describe('Store targets', () => {
  it('preserves status and variant on re-upsert of an existing target', () => {
    const campaign = tmp.store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'a' });
    const person = tmp.store.upsertPerson(raw('dana-reed'));
    tmp.store.upsertTarget(campaign.id, person.id, 40, breakdown(40));
    tmp.store.updateTargetStatus(campaign.id, person.id, 'requested');
    const again = tmp.store.upsertTarget(campaign.id, person.id, 70, breakdown(70));
    expect(again.status).toBe('requested');
    expect(again.score).toBe(70);
    expect(tmp.store.raw().targets).toHaveLength(1);
  });

  it('filters by status and min score, sorted by score descending', () => {
    const campaign = tmp.store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'a' });
    const low = tmp.store.upsertPerson(raw('low'));
    const high = tmp.store.upsertPerson(raw('high'));
    tmp.store.upsertTarget(campaign.id, low.id, 20, breakdown(20));
    tmp.store.upsertTarget(campaign.id, high.id, 80, breakdown(80));
    const listed = tmp.store.listTargets({ campaignId: campaign.id, minScore: 50 });
    expect(listed.map((row) => row.person.profileSlug)).toEqual(['high']);
    tmp.store.updateTargetStatus(campaign.id, high.id, 'skipped');
    expect(tmp.store.listTargets({ campaignId: campaign.id, status: 'new' })).toHaveLength(1);
  });

  it('throws NOT_FOUND when updating a target that does not exist', () => {
    expect(() => tmp.store.updateTargetStatus('cmp_x', 'per_x', 'connected')).toThrowError(/No target/);
  });
});
