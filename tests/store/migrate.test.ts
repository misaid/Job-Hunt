import fs from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { defaultState, type StateDoc } from '../../src/store/state.js';
import { migrateState } from '../../src/store/migrate.js';
import { AppError } from '../../src/errors.js';
import type { RawProfile } from '../../src/types.js';
import { useTempStore } from '../helpers/temp.js';

const tmp = useTempStore(() => clock);
let clock: Date;

beforeEach(() => {
  clock = new Date('2026-10-26T12:00:00Z');
});

describe('state migration', () => {
  it('fills settings and collections a document lacks, keeping what it has', () => {
    const doc = migrateState({ version: 4, campaigns: [], settings: { invitesPerDay: 4 } });
    expect(doc.version).toBe(4);
    expect(doc.profile).toBeNull();
    expect(doc.settings.invitesPerDay).toBe(4);
    expect(doc.settings.followUpAfterDays).toBe(7);
    expect(doc.settings.maxInvitesPerCampaignPerDay).toBe(0);
    expect(doc.settings.timezone.length).toBeGreaterThan(0);
    for (const key of ['jobs', 'people', 'targets', 'interactions', 'approvals', 'variants', 'media', 'scheduledTasks',
      'taskRuns', 'notifications', 'draftContexts', 'applyProfiles', 'applyApplications', 'applyDraftRequests'] as const) {
      expect(doc[key], key).toEqual([]);
    }
  });

  it('replaces a collection that is not an array with an empty one', () => {
    const doc = migrateState({ version: 4, campaigns: [], jobs: 'nope', people: { a: 1 }, variants: null });
    expect(doc.jobs).toEqual([]);
    expect(doc.people).toEqual([]);
    expect(doc.variants).toEqual([]);
  });

  it('preserves a profile and collections', () => {
    const source: StateDoc = { ...defaultState(), profile: {
      headline: 'Staff Engineer', summary: 'Builds things.', skills: ['TypeScript'],
      targetRoles: ['Staff Engineer'], proofPoints: ['Shipped v1'], updatedAt: clock.toISOString(),
    } };
    expect(migrateState(source)).toEqual(source);
  });

  it('normalises an empty archivedAt on campaigns to live and keeps a real one', () => {
    const campaign = (id: string, archivedAt: unknown) => ({
      id, company: 'Acme', roleTitle: 'SWE', jobDescription: '', status: 'active', createdAt: clock.toISOString(), archivedAt,
    });
    const source = { ...defaultState(), campaigns: [campaign('a', null), campaign('b', ''), campaign('c', clock.toISOString())] } as unknown as StateDoc;
    const [a, b, c] = migrateState(source).campaigns;
    expect(a).not.toHaveProperty('archivedAt');
    expect(b).not.toHaveProperty('archivedAt');
    expect(c?.archivedAt).toBe(clock.toISOString());
  });

  it('refuses a document from a future schema', () => {
    expect(() => migrateState({ version: 99, campaigns: [] })).toThrow(AppError);
    try { migrateState({ version: 99, campaigns: [] }); } catch (err) {
      expect((err as AppError).code).toBe('STATE_VERSION');
      expect((err as AppError).remedy).toMatch(/^Update jobhunt,/);
    }
  });

  it('refuses a document from an older schema instead of reading it as current', () => {
    for (const version of [1, 2, 3]) {
      expect(() => migrateState({ version, campaigns: [] })).toThrow(expect.objectContaining({ code: 'STATE_VERSION' }));
    }
  });

  it('rejects a malformed document', () => {
    expect(() => migrateState({ version: 4 })).toThrow(/not a valid state document/i);
    expect(() => migrateState({ campaigns: [] })).toThrow(/missing or invalid version/i);
    expect(() => migrateState([])).toThrow(/expected a JSON object/i);
  });
});

describe('profiles', () => {
  it('saves and reads the candidate profile with an updated timestamp', () => {
    tmp.store.saveProfile({
      headline: '  Staff Engineer  ', summary: 'Builds reliable systems.',
      skills: ['TypeScript', ' Go '], targetRoles: ['Staff Engineer'], proofPoints: ['Cut p95 by 40%'],
    });
    const profile = tmp.store.getProfile();
    expect(profile?.headline).toBe('Staff Engineer');
    expect(profile?.skills).toEqual(['TypeScript', 'Go']);
    expect(profile?.updatedAt).toBe(clock.toISOString());
  });
});

describe('approvals', () => {
  it('cancels a pending approval and refuses to cancel a used one', () => {
    const approval = tmp.store.createApproval({ kind: 'invite', payload: { personId: 'per_1', profileSlug: 'a' }, preview: 'x' });
    expect(tmp.store.cancelApproval(approval.id).canceledAt).toBe(clock.toISOString());
    tmp.store.update((doc) => { doc.approvals[0]!.usedAt = clock.toISOString(); });
    expect(() => tmp.store.cancelApproval(approval.id)).toThrow(/already used/i);
  });
});

describe('profile refresh', () => {
  const raw = (company: string): RawProfile => ({
    profileSlug: 'dana', name: 'Dana Reed', headline: 'Engineer', company,
    profileUrl: 'https://www.linkedin.com/in/dana/', relationship: 'connected', degree: 1,
  });

  it('records a company change and verification time', () => {
    const person = tmp.store.upsertPerson({ ...raw('Acme'), location: 'Denver' });
    const result = tmp.store.applyProfileRefresh(person.id, raw('Globex'), clock);
    expect(result.companyChangedFrom).toBe('Acme');
    expect(result.person.company).toBe('Globex');
    expect(result.person.companyChangedAt).toBe(clock.toISOString());
    expect(result.person.lastVerifiedAt).toBe(clock.toISOString());
  });

  it('does not flag a company when it is unchanged', () => {
    const person = tmp.store.upsertPerson(raw('Acme'));
    expect(tmp.store.applyProfileRefresh(person.id, raw('Acme'), clock).companyChangedFrom).toBeNull();
    expect(tmp.store.getPerson(person.id).companyChangedAt).toBeUndefined();
  });
});

describe('job links and replacement', () => {
  it('links a job to a campaign and replaces all state after a backup', () => {
    const { job } = tmp.store.upsertJob({
      postingId: '1', title: 'Staff Engineer', company: 'Acme', location: 'Denver',
      workplaceType: 'hybrid', url: 'https://www.linkedin.com/jobs/view/1/', postedText: '1d', postedAt: null,
    });
    const campaign = tmp.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'x' });
    expect(tmp.store.setJobCampaign(job.id, campaign.id).campaignId).toBe(campaign.id);

    const replacement = defaultState();
    tmp.store.replaceAll(replacement);
    expect(tmp.store.raw()).toEqual(replacement);
    expect(fs.readdirSync(tmp.dir).some((name) => name.startsWith('state.db.bak-'))).toBe(true);
  });
});
