import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile, defaultState, type StateDoc } from '../../src/store/state.js';
import { migrateState } from '../../src/store/migrate.js';
import { Store } from '../../src/store/repository.js';
import { AppError } from '../../src/errors.js';
import type { Campaign, Job, RawProfile } from '../../src/types.js';

let dir: string;
let clock: Date;
let store: Store;
let statePath: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  statePath = path.join(dir, 'state.json');
  clock = new Date('2026-10-26T12:00:00Z');
  store = new Store({ stateFile: new StateFile(statePath), now: () => clock });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('state migration', () => {
  it('upgrades a version 1 document and keeps existing settings', () => {
    const doc = migrateState({
      version: 1,
      campaigns: [],
      settings: { invitesPerDay: 4 },
    });
    expect(doc.version).toBe(4);
    expect(doc.profile).toBeNull();
    expect(doc.settings.invitesPerDay).toBe(4);
    expect(doc.settings.followUpAfterDays).toBe(7);
    expect(doc.settings.maxInvitesPerCampaignPerDay).toBe(0);
    expect(doc.settings.timezone.length).toBeGreaterThan(0);
  });

  it('preserves a version 2 profile and collections', () => {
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

  it('rejects a malformed document', () => {
    expect(() => migrateState({ version: 1 })).toThrow(/not a valid state document/i);
  });

  it('writes a one-time v1 backup before reading', () => {
    fs.writeFileSync(statePath, JSON.stringify({ version: 1, campaigns: [], settings: {} }), { mode: 0o600 });
    const file = new StateFile(statePath);
    expect(file.doc().version).toBe(4);
    expect(fs.existsSync(`${statePath}.v1.bak`)).toBe(true);
    file.doc();
    expect(fs.readdirSync(dir).filter((name) => name.includes('.v1.bak'))).toHaveLength(1);
  });
});

describe('v3 to v4', () => {
  const job = (id: string, status: Job['status'], campaignId?: string): Job => ({
    id, postingId: id, title: id, company: 'Acme', location: '', workplaceType: 'remote', url: '', postedText: '', postedAt: null,
    status, ...(campaignId ? { campaignId } : {}),
    firstSeenAt: '2026-10-01T00:00:00.000Z', lastSeenAt: '2026-10-01T00:00:00.000Z',
  });
  const campaign = (id: string, appliedAt?: string): Campaign => ({
    id, company: 'Acme', roleTitle: 'SWE', jobDescription: '', status: 'active', createdAt: '2026-10-01T00:00:00.000Z',
    ...(appliedAt ? { appliedAt } : {}),
  });

  it('v3 to v4 moves jobs that have a campaign without appliedAt from new to campaign_started', () => {
    const doc = migrateState({
      version: 3,
      campaigns: [campaign('cmp_open'), campaign('cmp_done', '2026-10-05T00:00:00.000Z')],
      jobs: [
        job('with_campaign', 'new', 'cmp_open'),
        job('lone', 'new'),
        job('applied', 'applied', 'cmp_done'),
        job('applied_no_date', 'applied', 'cmp_open'),
        job('new_but_applied_campaign', 'new', 'cmp_done'),
      ],
    });
    expect(doc.version).toBe(4);
    const byId = new Map(doc.jobs.map((j) => [j.id, j]));
    expect(byId.get('with_campaign')?.status).toBe('campaign_started');
    expect(byId.get('with_campaign')?.history).toEqual([{ status: 'campaign_started', at: expect.any(String) }]);
    expect(byId.get('lone')?.status).toBe('new');
    expect(byId.get('lone')?.history).toBeUndefined();
    expect(byId.get('applied')?.status).toBe('applied');
    expect(byId.get('applied_no_date')?.status).toBe('applied');
    expect(byId.get('new_but_applied_campaign')?.status).toBe('new');
  });

  it('gives variants without a code M, F and N codes in array order per stage and keeps their names', () => {
    const variant = (id: string, name: string, stage: 'connection_note' | 'first_message' | 'follow_up') => ({ id, name, stage, template: '' });
    const doc = migrateState({
      version: 3,
      campaigns: [],
      variants: [
        variant('v1', 'advice-first', 'first_message'),
        variant('v2', 'warm intro', 'connection_note'),
        variant('v3', 'direct ask', 'first_message'),
        variant('v4', 'nudge', 'follow_up'),
      ],
    });
    expect(doc.variants.map((v) => [v.id, v.code, v.name])).toEqual([
      ['v1', 'M1', 'advice-first'],
      ['v2', 'N1', 'warm intro'],
      ['v3', 'M2', 'direct ask'],
      ['v4', 'F1', 'nudge'],
    ]);
  });

  it('does not change codes that exist and continues numbering after them', () => {
    const doc = migrateState({
      version: 3,
      campaigns: [],
      variants: [
        { id: 'v1', name: 'a', stage: 'first_message', template: '', code: 'M5' },
        { id: 'v2', name: 'b', stage: 'first_message', template: '' },
      ],
    });
    expect(doc.variants.map((v) => v.code)).toEqual(['M5', 'M6']);
  });

  it('leaves a version 4 document alone', () => {
    const source = { ...defaultState(), campaigns: [campaign('cmp_open')], jobs: [job('j', 'new', 'cmp_open')] };
    expect(migrateState(source).jobs[0]?.status).toBe('new');
  });
});

describe('profiles', () => {
  it('saves and reads the candidate profile with an updated timestamp', () => {
    store.saveProfile({
      headline: '  Staff Engineer  ', summary: 'Builds reliable systems.',
      skills: ['TypeScript', ' Go '], targetRoles: ['Staff Engineer'], proofPoints: ['Cut p95 by 40%'],
    });
    const profile = store.getProfile();
    expect(profile?.headline).toBe('Staff Engineer');
    expect(profile?.skills).toEqual(['TypeScript', 'Go']);
    expect(profile?.updatedAt).toBe(clock.toISOString());
  });
});

describe('approvals', () => {
  it('cancels a pending approval and refuses to cancel a used one', () => {
    const approval = store.createApproval({ kind: 'invite', payload: { personId: 'per_1', profileSlug: 'a' }, preview: 'x' });
    expect(store.cancelApproval(approval.id).canceledAt).toBe(clock.toISOString());
    store.update((doc) => { doc.approvals[0]!.usedAt = clock.toISOString(); });
    expect(() => store.cancelApproval(approval.id)).toThrow(/already used/i);
  });
});

describe('profile refresh', () => {
  const raw = (company: string): RawProfile => ({
    profileSlug: 'dana', name: 'Dana Reed', headline: 'Engineer', company,
    profileUrl: 'https://www.linkedin.com/in/dana/', relationship: 'connected', degree: 1,
  });

  it('records a company change and verification time', () => {
    const person = store.upsertPerson({ ...raw('Acme'), location: 'Denver' });
    const result = store.applyProfileRefresh(person.id, raw('Globex'), clock);
    expect(result.companyChangedFrom).toBe('Acme');
    expect(result.person.company).toBe('Globex');
    expect(result.person.companyChangedAt).toBe(clock.toISOString());
    expect(result.person.lastVerifiedAt).toBe(clock.toISOString());
  });

  it('does not flag a company when it is unchanged', () => {
    const person = store.upsertPerson(raw('Acme'));
    expect(store.applyProfileRefresh(person.id, raw('Acme'), clock).companyChangedFrom).toBeNull();
    expect(store.getPerson(person.id).companyChangedAt).toBeUndefined();
  });
});

describe('job links and replacement', () => {
  it('links a job to a campaign and replaces all state after a backup', () => {
    const { job } = store.upsertJob({
      postingId: '1', title: 'Staff Engineer', company: 'Acme', location: 'Denver',
      workplaceType: 'hybrid', url: 'https://www.linkedin.com/jobs/view/1/', postedText: '1d', postedAt: null,
    });
    const campaign = store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'x' });
    expect(store.setJobCampaign(job.id, campaign.id).campaignId).toBe(campaign.id);

    const replacement = defaultState();
    store.replaceAll(replacement);
    expect(store.raw()).toEqual(replacement);
    expect(fs.readdirSync(dir).some((name) => name.startsWith('state.json.bak-'))).toBe(true);
  });
});
