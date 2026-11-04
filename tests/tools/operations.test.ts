import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import type { RawProfile } from '../../src/types.js';
import {
  createCampaignFromJob, listJobs, scoreJobFitTool,
} from '../../src/tools/jobs.js';
import { clearAcceptedConnection, clearFollowUp, refreshPeople, resolveUnknown } from '../../src/tools/discovery.js';
import { exportData, importData } from '../../src/tools/data.js';
import { saveMyProfile } from '../../src/tools/profile.js';
import { AppError } from '../../src/errors.js';

let dir: string;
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
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  clock = new Date('2026-10-19T12:00:00Z');
  description = 'TypeScript, Kubernetes, Postgres.';
  profileReads = [];
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock });
  deps = {
    store,
    browser: {
      getJobDescription: async () => ({ description }),
      getProfile: async () => profileReads.shift() ?? {
        profileSlug: 'dana', name: 'Dana Reed', headline: 'Engineer', company: 'Acme',
        profileUrl: 'https://www.linkedin.com/in/dana/', relationship: 'connected', degree: 1,
      },
    } as never,
    config: { dataDir: dir } as never,
    now: () => clock,
    sleep: async () => undefined,
    random: () => 0.5,
  };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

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
    expect(listed[0]).toMatchObject({ id: job.id, fit: { total: 50, partial: true } });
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
    expect(bundle).toMatchObject({ version: 2 });
    deps.store.createCampaign({ company: 'Other', roleTitle: 'Engineer', jobDescription: 'x' });
    expect(deps.store.listCampaigns()).toHaveLength(1);

    const result = await importData(deps, { data: bundle, mode: 'replace' });
    expect(result.imported).toBe(true);
    expect(deps.store.listCampaigns()).toHaveLength(0);
    expect(deps.store.listPeople()).toHaveLength(1);
    expect(fs.readdirSync(dir).some((name) => name.startsWith('state.json.bak-'))).toBe(true);
  });

  it('refuses a future schema without replacing current data', async () => {
    seedPerson();
    await expect(importData(deps, { data: { version: 99, campaigns: [] }, mode: 'replace' }))
      .rejects.toMatchObject({ code: 'STATE_VERSION' });
    expect(deps.store.listPeople()).toHaveLength(1);
  });

  it('requires replace mode', async () => {
    await expect(importData(deps, { data: {}, mode: 'merge' as never })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });
});
