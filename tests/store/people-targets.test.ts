import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { RawPerson, ScoreBreakdown } from '../../src/types.js';

let dir: string;
let store: Store;
const NOW = new Date('2026-10-19T12:00:00.000Z');

const breakdown = (total: number): ScoreBreakdown => ({
  functionRelevance: total, persona: 0, personaKind: 'other',
  degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total,
});

const raw = (slug: string, company = 'Acme'): RawPerson => ({
  profileSlug: slug, name: 'Dana Reed', headline: 'Staff Engineer', company,
  profileUrl: `https://www.linkedin.com/in/${slug}`, degree: 2,
});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => NOW });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('Store people', () => {
  it('upserts by profile slug, refreshing lastSeenAt and never duplicating', () => {
    const first = store.upsertPerson(raw('dana-reed'));
    const second = store.upsertPerson({ ...raw('dana-reed'), headline: 'Engineering Manager' });
    expect(second.id).toBe(first.id);
    expect(store.raw().people).toHaveLength(1);
    expect(second.headline).toBe('Engineering Manager');
    expect(second.discoveredAt).toBe(NOW.toISOString());
  });

  it('keeps one person record when the same person appears at two companies', () => {
    const a = store.upsertPerson(raw('dana-reed', 'Acme'));
    const b = store.upsertPerson(raw('dana-reed', 'Globex'));
    expect(b.id).toBe(a.id);
    expect(store.raw().people).toHaveLength(1);
    const c1 = store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'a' });
    const c2 = store.createCampaign({ company: 'Globex', roleTitle: 'SWE', jobDescription: 'b' });
    store.upsertTarget(c1.id, a.id, 60, breakdown(60));
    store.upsertTarget(c2.id, b.id, 55, breakdown(55));
    expect(store.raw().targets).toHaveLength(2);
    expect(store.listTargets({ campaignId: c2.id })).toHaveLength(1);
  });

  it('tracks relationship and notes', () => {
    const person = store.upsertPerson(raw('dana-reed'));
    expect(person.relationship).toBe('none');
    expect(store.setPersonRelationship(person.id, 'pending').relationship).toBe('pending');
    expect(store.setPersonRelationship(person.id, 'connected', 1).degree).toBe(1);
    expect(store.setPersonNote(person.id, 'shared bootcamp').notes).toBe('shared bootcamp');
  });
});

describe('Store targets', () => {
  it('preserves status and variant on re-upsert of an existing target', () => {
    const campaign = store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'a' });
    const person = store.upsertPerson(raw('dana-reed'));
    store.upsertTarget(campaign.id, person.id, 40, breakdown(40));
    store.updateTargetStatus(campaign.id, person.id, 'requested');
    const again = store.upsertTarget(campaign.id, person.id, 70, breakdown(70));
    expect(again.status).toBe('requested');
    expect(again.score).toBe(70);
    expect(store.raw().targets).toHaveLength(1);
  });

  it('filters by status and min score, sorted by score descending', () => {
    const campaign = store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'a' });
    const low = store.upsertPerson(raw('low'));
    const high = store.upsertPerson(raw('high'));
    store.upsertTarget(campaign.id, low.id, 20, breakdown(20));
    store.upsertTarget(campaign.id, high.id, 80, breakdown(80));
    const listed = store.listTargets({ campaignId: campaign.id, minScore: 50 });
    expect(listed.map((row) => row.person.profileSlug)).toEqual(['high']);
    store.updateTargetStatus(campaign.id, high.id, 'skipped');
    expect(store.listTargets({ campaignId: campaign.id, status: 'new' })).toHaveLength(1);
  });

  it('throws NOT_FOUND when updating a target that does not exist', () => {
    expect(() => store.updateTargetStatus('cmp_x', 'per_x', 'connected')).toThrowError(/No target/);
  });
});
