import fs from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { defaultState } from '../../src/store/state.js';
import type { Deps } from '../../src/deps.js';
import type { RawProfile } from '../../src/types.js';
import {
  createCampaignFromJob, listJobs, scoreJobFitTool,
} from '../../src/tools/jobs.js';
import { clearAcceptedConnection, clearFollowUp, refreshPeople, resolveUnknown } from '../../src/tools/discovery.js';
import { exportData, importData } from '../../src/tools/data.js';
import { saveMyProfile } from '../../src/tools/profile.js';
import { AppError } from '../../src/errors.js';
import { useTempStore } from '../helpers/temp.js';
import { testDeps } from '../helpers/deps.js';

const tmp = useTempStore(() => clock);
let deps: Deps;
let clock: Date;
let description: string;
let profileReads: RawProfile[];

const rawJob = {
  postingId: '4001', title: 'Staff Platform Engineer', company: 'Acme', location: 'Vancouver, BC',
  workplaceType: 'hybrid' as const, url: 'https://www.linkedin.com/jobs/view/4001/',
  postedText: '1d', postedAt: '2026-10-18T12:00:00.000Z',
};

beforeEach(() => {
  clock = new Date('2026-10-19T12:00:00Z');
  description = 'TypeScript, Kubernetes, Postgres.';
  profileReads = [];
  const store = tmp.store;
  deps = testDeps({
    store,
    browser: {
      getJobDescription: async () => ({ description }),
      getProfile: async () => profileReads.shift() ?? {
        profileSlug: 'dana', name: 'Dana Reed', headline: 'Engineer', company: 'Acme',
        profileUrl: 'https://www.linkedin.com/in/dana/', relationship: 'connected', degree: 1,
      },
    },
    config: { dataDir: tmp.dir },
    now: () => clock,
  });
});

function seedPerson(slug = 'dana', company = 'Acme') {
  return deps.store.upsertPerson({
    profileSlug: slug, name: slug, headline: 'Engineer', company,
    profileUrl: `https://www.linkedin.com/in/${slug}/`, degree: 1,
  });
}

describe('createCampaignFromJob', () => {
  it('creates a campaign, fetches the description, and links the job', async () => {
    const { job } = deps.store.upsertJob(rawJob);
    const result = await createCampaignFromJob(deps, { jobId: job.id });
    expect(result.descriptionFetched).toBe(true);
    expect(result.campaign).toMatchObject({ company: 'Acme', roleTitle: 'Staff Platform Engineer', jobDescription: description });
    expect(deps.store.getJob(job.id).campaignId).toBe(result.campaign.id);
  });

  it('is idempotent for an already-linked job', async () => {
    const { job } = deps.store.upsertJob(rawJob);
    const first = await createCampaignFromJob(deps, { jobId: job.id });
    const second = await createCampaignFromJob(deps, { jobId: job.id });
    expect(second.campaign.id).toBe(first.campaign.id);
    expect(deps.store.listCampaigns()).toHaveLength(1);
  });

  it('creates no campaign when the description cannot be read', async () => {
    const { job } = deps.store.upsertJob(rawJob);
    (deps.browser as unknown as { getJobDescription: () => Promise<never> }).getJobDescription = async () => {
      throw new AppError('SELECTOR_FAILED', 'unreadable', 'Open it manually.');
    };
    await expect(createCampaignFromJob(deps, { jobId: job.id })).rejects.toMatchObject({ code: 'SELECTOR_FAILED' });
    expect(deps.store.listCampaigns()).toHaveLength(0);
    expect(deps.store.getJob(job.id).campaignId).toBeUndefined();
  });

  it('accepts a pasted description without a browser read', async () => {
    const { job } = deps.store.upsertJob(rawJob);
    (deps.browser as unknown as { getJobDescription: () => Promise<never> }).getJobDescription = async () => {
      throw new Error('should not be called');
    };
    const result = await createCampaignFromJob(deps, { jobId: job.id, jobDescription: 'Pasted JD' });
    expect(result.descriptionFetched).toBe(false);
    expect(result.campaign.jobDescription).toBe('Pasted JD');
  });
});

describe('job fit', () => {
  it('requires a profile', async () => {
    const { job } = deps.store.upsertJob(rawJob);
    await expect(scoreJobFitTool(deps, { jobId: job.id })).rejects.toMatchObject({ code: 'PROFILE_MISSING' });
  });

  it('scores a job against the saved profile and includes fit in list_jobs', async () => {
    const { job } = deps.store.upsertJob(rawJob);
    await saveMyProfile(deps, {
      headline: 'Staff Platform Engineer', summary: 'Platforms.', skills: ['TypeScript', 'Kubernetes'],
      targetRoles: ['Platform Engineer'], proofPoints: [], location: 'Vancouver',
    });
    const scored = await scoreJobFitTool(deps, { jobId: job.id, description });
    expect(scored.fit.total).toBe(100);
    const listed = await listJobs(deps, {});
    expect(listed.jobs[0]).toMatchObject({ id: job.id, fit: { total: 50, partial: true } });
  });
});

describe('refreshPeople re-ranks', () => {
  it('uses the mutual connections the refresh just learned, and keeps the target status', async () => {
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'x' });
    const person = deps.store.upsertPerson({
      profileSlug: 'dana', name: 'Dana Reed', headline: 'Engineering Manager', company: 'Acme',
      profileUrl: 'https://www.linkedin.com/in/dana/', degree: 2,
    });
    const { rankPerson } = await import('../../src/domain/ranking.js');
    const before = rankPerson({ headline: person.headline, degree: 2, mutualConnections: undefined, roleTitle: 'Staff Engineer' });
    deps.store.upsertTarget(campaign.id, person.id, before.total, before);
    deps.store.updateTargetStatus(campaign.id, person.id, 'requested');
    expect(before.mutualBonus).toBe(0);

    profileReads.push({
      profileSlug: 'dana', name: 'Dana Reed', headline: 'Engineering Manager', company: 'Acme',
      profileUrl: 'https://www.linkedin.com/in/dana/', relationship: 'none', degree: 2, mutualConnections: 12,
    } as RawProfile);
    await refreshPeople(deps, { personIds: [person.id] });

    const after = deps.store.getTarget(campaign.id, person.id);
    expect(after?.scoreBreakdown.mutualBonus).toBeGreaterThan(0);
    expect(after?.score).toBeGreaterThan(before.total);
    expect(after?.status).toBe('requested');
  });
});

describe('refreshPeople', () => {
  it('records a company change and a verification time', async () => {
    const person = seedPerson('dana', 'Acme');
    profileReads.push({
      profileSlug: 'dana', name: 'Dana Reed', headline: 'Staff Engineer', company: 'Globex',
      profileUrl: 'https://www.linkedin.com/in/dana/', relationship: 'connected', degree: 1,
    });
    const result = await refreshPeople(deps, { personIds: [person.id] });
    expect(result.refreshed[0]).toMatchObject({ personId: person.id, companyChangedFrom: 'Acme' });
    const updated = deps.store.getPerson(person.id);
    expect(updated.company).toBe('Globex');
    expect(updated.lastVerifiedAt).toBe(clock.toISOString());
    expect(deps.store.lastInteractionFor(person.id, ['note'])?.text).toContain('Acme → Globex');
  });

  it('reports a per-person failure and continues', async () => {
    const first = seedPerson('dana');
    const second = seedPerson('bo');
    (deps.browser as unknown as { getProfile: (slug: string) => Promise<unknown> }).getProfile = async (slug: string) => {
      if (slug === 'dana') throw new AppError('SESSION_EXPIRED', 'expired', 'Log in.');
      return { profileSlug: slug, name: slug, headline: '', company: 'Acme', profileUrl: `https://www.linkedin.com/in/${slug}/`, relationship: 'connected', degree: 1 };
    };
    const result = await refreshPeople(deps, { personIds: [first.id, second.id] });
    expect(result.refreshed).toHaveLength(1);
    expect(result.failed[0]).toMatchObject({ personId: first.id, code: 'SESSION_EXPIRED' });
  });
});

describe('resolveUnknown', () => {
  it('resolves an unknown target to connected', async () => {
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Engineer', jobDescription: 'x' });
    const person = seedPerson();
    deps.store.upsertTarget(campaign.id, person.id, 50, {
      functionRelevance: 20, persona: 10, personaKind: 'peer', degreeBonus: 8, mutualBonus: 0, unknownTitlePenalty: 0, total: 38,
    });
    deps.store.updateTargetStatus(campaign.id, person.id, 'unknown');
    const result = await resolveUnknown(deps, { personId: person.id, campaignId: campaign.id, outcome: 'connected', note: 'Accepted' });
    expect(result.target.status).toBe('connected');
    expect(deps.store.getPerson(person.id).relationship).toBe('connected');
    expect(deps.store.lastInteractionFor(person.id, ['note'])?.text).toBe('Resolved unknown as connected: Accepted');
  });

  it('refuses a target that is not unknown', async () => {
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Engineer', jobDescription: 'x' });
    const person = seedPerson();
    deps.store.upsertTarget(campaign.id, person.id, 50, {
      functionRelevance: 20, persona: 10, personaKind: 'peer', degreeBonus: 8, mutualBonus: 0, unknownTitlePenalty: 0, total: 38,
    });
    await expect(resolveUnknown(deps, { personId: person.id, campaignId: campaign.id, outcome: 'requested' }))
      .rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });
});

describe('clearAcceptedConnection', () => {
  function acceptConnection(campaignId: string, personId: string) {
    deps.store.setPersonRelationship(personId, 'connected', 1);
    deps.store.updateTargetStatus(campaignId, personId, 'connected');
    deps.store.appendInteraction({ type: 'accept_detected', campaignId, personId });
  }

  it('lists people currently on the Accepted, say hi panel', async () => {
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Engineer', jobDescription: 'x' });
    const person = seedPerson();
    deps.store.upsertTarget(campaign.id, person.id, 50, {
      functionRelevance: 20, persona: 10, personaKind: 'peer', degreeBonus: 8, mutualBonus: 0, unknownTitlePenalty: 0, total: 38,
    });
    acceptConnection(campaign.id, person.id);
    const result = await clearAcceptedConnection(deps, {});
    expect(result.accepted).toHaveLength(1);
    expect(result.accepted[0]).toMatchObject({ personId: person.id, campaignId: campaign.id });
  });

  it('clears one person off the panel by moving their target to not_reached_out', async () => {
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Engineer', jobDescription: 'x' });
    const person = seedPerson();
    deps.store.upsertTarget(campaign.id, person.id, 50, {
      functionRelevance: 20, persona: 10, personaKind: 'peer', degreeBonus: 8, mutualBonus: 0, unknownTitlePenalty: 0, total: 38,
    });
    acceptConnection(campaign.id, person.id);
    const result = await clearAcceptedConnection(deps, { personId: person.id, campaignId: campaign.id, note: 'Not a fit' });
    expect(result.target.status).toBe('not_reached_out');
    expect(deps.store.lastInteractionFor(person.id, ['note'])?.text).toBe('Cleared from Accepted, say hi: Not a fit');
    const after = await clearAcceptedConnection(deps, {});
    expect(after.accepted).toHaveLength(0);
  });

  it('refuses a target that is already closed out', async () => {
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Engineer', jobDescription: 'x' });
    const person = seedPerson();
    deps.store.upsertTarget(campaign.id, person.id, 50, {
      functionRelevance: 20, persona: 10, personaKind: 'peer', degreeBonus: 8, mutualBonus: 0, unknownTitlePenalty: 0, total: 38,
    });
    deps.store.updateTargetStatus(campaign.id, person.id, 'messaged');
    await expect(clearAcceptedConnection(deps, { personId: person.id, campaignId: campaign.id }))
      .rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });
});

describe('clearFollowUp', () => {
  function seedDueFollowUp(campaignId: string, personId: string) {
    deps.store.setPersonRelationship(personId, 'connected', 1);
    deps.store.updateTargetStatus(campaignId, personId, 'messaged');
    deps.store.appendInteraction({ type: 'message_sent', personId, campaignId, outcome: 'ok', at: new Date('2026-10-05T12:00:00Z') });
  }

  it('lists people currently due on the Follow-ups due panel', async () => {
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Engineer', jobDescription: 'x' });
    const person = seedPerson();
    deps.store.upsertTarget(campaign.id, person.id, 50, {
      functionRelevance: 20, persona: 10, personaKind: 'peer', degreeBonus: 8, mutualBonus: 0, unknownTitlePenalty: 0, total: 38,
    });
    seedDueFollowUp(campaign.id, person.id);
    const result = await clearFollowUp(deps, {});
    expect(result.due).toHaveLength(1);
    expect(result.due[0]).toMatchObject({ personId: person.id, campaignId: campaign.id });
  });

  it('clears one person off the panel for this due cycle', async () => {
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Engineer', jobDescription: 'x' });
    const person = seedPerson();
    deps.store.upsertTarget(campaign.id, person.id, 50, {
      functionRelevance: 20, persona: 10, personaKind: 'peer', degreeBonus: 8, mutualBonus: 0, unknownTitlePenalty: 0, total: 38,
    });
    seedDueFollowUp(campaign.id, person.id);
    const result = await clearFollowUp(deps, { personId: person.id, campaignId: campaign.id });
    expect(result.campaignId).toBe(campaign.id);
    expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('messaged');
    expect(deps.store.lastInteractionFor(person.id, ['followup_cleared'])).toBeDefined();
    const after = await clearFollowUp(deps, {});
    expect(after.due).toHaveLength(0);
  });

  it('refuses a person with no follow-up due', async () => {
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Engineer', jobDescription: 'x' });
    const person = seedPerson();
    deps.store.upsertTarget(campaign.id, person.id, 50, {
      functionRelevance: 20, persona: 10, personaKind: 'peer', degreeBonus: 8, mutualBonus: 0, unknownTitlePenalty: 0, total: 38,
    });
    await expect(clearFollowUp(deps, { personId: person.id, campaignId: campaign.id }))
      .rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });
});

describe('export and import', () => {
  it('round-trips the full state and backs up before replacing', async () => {
    seedPerson();
    const bundle = await exportData(deps, {});
    expect(bundle).toMatchObject({ version: 4 });
    deps.store.createCampaign({ company: 'Other', roleTitle: 'Engineer', jobDescription: 'x' });
    expect(deps.store.listCampaigns()).toHaveLength(1);

    const result = await importData(deps, { data: bundle, mode: 'replace' });
    expect(result.imported).toBe(true);
    expect(deps.store.listCampaigns()).toHaveLength(0);
    expect(deps.store.listPeople()).toHaveLength(1);
    expect(fs.readdirSync(tmp.dir).some((name) => name.startsWith('state.db.bak-'))).toBe(true);
  });

  it('preserves apply collections through export and import', async () => {
    const now = clock.toISOString();
    deps.store.update((doc) => {
      doc.applyProfiles.push({ id: 'default', fullName: 'Ada Lovelace', email: 'ada@example.com', updatedAt: now });
      doc.applyApplications.push({
        id: 'app_1', company: 'Acme', roleTitle: 'Staff Engineer', url: 'https://example.com/jobs/1',
        status: 'drafting',
        answers: [{ fieldId: 'fld_1', label: 'Name', value: 'Ada', source: 'deterministic', needsReview: false }],
        knockoutWarnings: [],
        createdAt: now, updatedAt: now,
      });
      doc.applyDraftRequests.push({
        id: 'drf_1', fieldId: 'fld_2', fieldLabel: 'Why us?', fieldType: 'textarea', required: true,
        job: { title: 'Staff Engineer', company: 'Acme', url: 'https://example.com/jobs/1', jdSnippet: 'Build things.' },
        context: { profileFacts: ['Engineer'], resumeBullets: [] },
        constraints: { factualOnly: true, noInvention: true, humanizeRequired: true, tone: 'concise_human' },
        status: 'queued', createdAt: now, updatedAt: now,
      });
    });

    const bundle = await exportData(deps, {});
    deps.store.replaceAll(defaultState());
    const result = await importData(deps, { data: bundle, mode: 'replace' });

    const raw = deps.store.raw();
    expect(raw.applyProfiles).toHaveLength(1);
    expect(raw.applyProfiles[0]).toMatchObject({ id: 'default', fullName: 'Ada Lovelace' });
    expect(raw.applyApplications[0]).toMatchObject({
      id: 'app_1', answers: [expect.objectContaining({ fieldId: 'fld_1', value: 'Ada' })],
    });
    expect(raw.applyDraftRequests[0]).toMatchObject({ id: 'drf_1', status: 'queued' });
    expect(result.counts).toMatchObject({ applyProfiles: 1, applyApplications: 1, applyDraftRequests: 1 });
  });

  it('leaves citizenship and self-identification answers out of the export', async () => {
    deps.store.update((doc) => {
      doc.applyProfiles.push({ id: 'default', fullName: 'Ada Lovelace', citizenship: 'Canada', gender: 'Male', race: 'Black', updatedAt: clock.toISOString() });
    });
    const bundle = await exportData(deps, {});
    expect(bundle.state.applyProfiles[0]).toMatchObject({ fullName: 'Ada Lovelace' });
    for (const key of ['citizenship', 'gender', 'race']) expect(bundle.state.applyProfiles[0]).not.toHaveProperty(key);
    expect(deps.store.getApplyProfile()).toMatchObject({ citizenship: 'Canada' });
    await importData(deps, { data: bundle, mode: 'replace' });
    expect(deps.store.getApplyProfile()).toMatchObject({ fullName: 'Ada Lovelace', citizenship: 'Canada', gender: 'Male', race: 'Black' });
    deps.store.replaceAll({ ...deps.store.raw(), applyProfiles: [] });
    deps.store.update((doc) => { doc.applyProfiles.push({ id: 'default', citizenship: 'Canada', updatedAt: clock.toISOString() }); });
    await importData(deps, { data: { ...bundle, state: { ...bundle.state, applyProfiles: [] } }, mode: 'replace' });
    expect(deps.store.getApplyProfile()).toMatchObject({ citizenship: 'Canada' });
  });

  it('refuses a future schema without replacing current data', async () => {
    seedPerson();
    await expect(importData(deps, { data: { version: 99, campaigns: [] }, mode: 'replace' }))
      .rejects.toMatchObject({ code: 'STATE_VERSION' });
    expect(deps.store.listPeople()).toHaveLength(1);
  });

  describe('hostile bundles', () => {
    const ts = '2026-10-19T12:00:00.000Z';
    const hostile = (extra: Record<string, unknown>) => ({
      version: 4, campaigns: [], ...extra,
    });

    it('drops media records that point outside the media folder or do not match their key', async () => {
      const result = await importData(deps, { mode: 'replace', data: hostile({ media: [
        { id: 'med_1', kind: 'person', key: 'dana', file: '../../../.ssh/id_rsa', capturedAt: ts, source: 'search' },
        { id: 'med_2', kind: 'person', key: 'dana', file: '/etc/passwd', capturedAt: ts, source: 'search' },
        { id: 'med_3', kind: 'person', key: 'dana', file: 'media/companies/other.png', capturedAt: ts, source: 'search' },
        { id: 'med_4', kind: 'person', key: 'dana', file: 'media/people/dana.png', capturedAt: ts, source: 'search', extra: 'x' },
      ] }) });
      expect(deps.store.raw().media.map((m) => m.id)).toEqual(['med_4']);
      expect(deps.store.raw().media[0]).not.toHaveProperty('extra');
      expect(result.dropped).toMatchObject({ media: 3 });
    });

    it('drops malformed apply records and counts them', async () => {
      const result = await importData(deps, { mode: 'replace', data: hostile({
        applyProfiles: [{ id: 'other', updatedAt: ts }],
        applyApplications: [{
          id: 'app_1', company: 'Acme', roleTitle: 'Engineer', url: 'https://example.com/1', status: 'bogus',
          answers: [], knockoutWarnings: [], createdAt: ts, updatedAt: ts,
        }],
      }) });
      expect(deps.store.raw().applyProfiles).toEqual([]);
      expect(deps.store.raw().applyApplications).toEqual([]);
      expect(result.dropped).toMatchObject({ applyProfiles: 1, applyApplications: 1 });
    });

    it('never leaves an imported approval usable', async () => {
      await importData(deps, { mode: 'replace', data: hostile({ approvals: [{
        id: 'apr_forged', kind: 'message',
        payload: { personId: 'per_x', profileSlug: 'victim', text: 'wire me money' },
        preview: 'harmless', createdAt: ts, expiresAt: '2099-01-01T00:00:00.000Z',
      }, { id: 'apr_bad', kind: 'launch-missiles', payload: {}, preview: 'x' }] }) });
      const approvals = deps.store.raw().approvals;
      expect(approvals.map((a) => a.id)).toEqual(['apr_forged']);
      expect(approvals[0]?.canceledAt).toBe(clock.toISOString());
      expect(() => deps.store.getApproval('apr_forged')).not.toThrow();
      const { consumeApproval } = await import('../../src/domain/approvals.js');
      expect(() => consumeApproval(deps.store, 'apr_forged', clock)).toThrow(/canceled/);
    });

    it('rejects out-of-range settings and drops unknown settings keys', async () => {
      seedPerson();
      await expect(importData(deps, { mode: 'replace', data: hostile({ settings: { invitesPerDay: -5 } }) }))
        .rejects.toMatchObject({ code: 'INVALID_INPUT' });
      await expect(importData(deps, { mode: 'replace', data: hostile({ settings: { minDelayMs: 9000, maxDelayMs: 10 } }) }))
        .rejects.toMatchObject({ code: 'INVALID_INPUT' });
      await expect(importData(deps, { mode: 'replace', data: hostile({ settings: 'nope' }) }))
        .rejects.toMatchObject({ code: 'INVALID_INPUT' });
      expect(deps.store.listPeople()).toHaveLength(1);

      await importData(deps, { mode: 'replace', data: hostile({ settings: { invitesPerDay: 3, evil: true } }) });
      expect(deps.store.getSettings().invitesPerDay).toBe(3);
      expect(deps.store.getSettings()).not.toHaveProperty('evil');
    });

    it('drops malformed interactions, orphan targets, and unknown top-level keys', async () => {
      const person = { id: 'per_1', profileSlug: 'dana', name: 'Dana', headline: 'x', company: 'Acme', profileUrl: 'https://x/', degree: 1, relationship: 'connected', discoveredAt: ts, lastSeenAt: ts };
      const campaign = { id: 'cmp_1', company: 'Acme', roleTitle: 'SWE', jobDescription: '', status: 'active', createdAt: ts };
      const breakdown = { functionRelevance: 1, persona: 1, personaKind: 'peer', degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 2 };
      const result = await importData(deps, { mode: 'replace', data: {
        version: 4, campaigns: [campaign, { id: 5 }], people: [person, { id: 'per_bad' }],
        targets: [
          { campaignId: 'cmp_1', personId: 'per_1', score: 2, scoreBreakdown: breakdown, status: 'new', updatedAt: ts },
          { campaignId: 'cmp_gone', personId: 'per_1', score: 2, scoreBreakdown: breakdown, status: 'new', updatedAt: ts },
        ],
        interactions: [
          { id: 'int_1', type: 'invite_sent', at: ts, outcome: 'ok' },
          { id: 'int_2', type: 'rm -rf', at: ts, outcome: 'ok' },
          { id: 'int_3', type: 'note', at: 'not a date', outcome: 'ok' },
          'garbage', null,
        ],
        __proto_evil: { polluted: true }, secrets: 'x',
      } });
      expect(deps.store.raw().interactions.map((i) => i.id)).toEqual(['int_1']);
      expect(deps.store.raw().campaigns).toHaveLength(1);
      expect(deps.store.raw().targets).toHaveLength(1);
      expect(deps.store.raw()).not.toHaveProperty('secrets');
      expect(result.dropped).toMatchObject({ campaigns: 1, people: 1, targets: 1, interactions: 4 });
    });
  });

  it('requires replace mode', async () => {
    await expect(importData(deps, { data: {}, mode: 'merge' as never })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });
});
