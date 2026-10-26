import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { RawJob } from '../../src/types.js';

let dir: string;
let store: Store;

const raw = (postingId: string, overrides: Partial<RawJob> = {}): RawJob => ({
  postingId, title: `Job ${postingId}`, company: 'Acme', location: 'Denver, CO',
  workplaceType: 'hybrid', url: `https://www.linkedin.com/jobs/view/${postingId}/`,
  postedText: '2 days ago', postedAt: '2026-10-17T12:00:00.000Z',
  ...overrides,
});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => new Date('2026-10-19T12:00:00Z') });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('job records', () => {
  it('creates a record with a job_ id and status new', () => {
    const { job, created } = store.upsertJob(raw('4001001'));
    expect(created).toBe(true);
    expect(job.id.startsWith('job_')).toBe(true);
    expect(job.status).toBe('new');
    expect(job.firstSeenAt).toBe('2026-10-19T12:00:00.000Z');
    expect(job.lastSeenAt).toBe('2026-10-19T12:00:00.000Z');
  });

  it('deduplicates on postingId and preserves status, notes, and firstSeenAt', () => {
    const first = store.upsertJob(raw('4001001', { title: 'Old title' }));
    store.setJobStatus(first.job.id, 'applied', 'referred by Dana');
    const second = store.upsertJob(raw('4001001', { title: 'New title', workplaceType: 'on_site' }));
    expect(second.created).toBe(false);
    expect(second.job.id).toBe(first.job.id);
    expect(second.job.title).toBe('New title');
    expect(second.job.workplaceType).toBe('on_site');
    expect(second.job.status).toBe('applied');
    expect(second.job.notes).toBe('referred by Dana');
    expect(second.job.firstSeenAt).toBe('2026-10-19T12:00:00.000Z');
    expect(store.listJobs()).toHaveLength(1);
  });

  it('rejects a blank posting id', () => {
    expect(() => store.upsertJob(raw('   '))).toThrow(/postingId is required/i);
  });

  it('lists newest first and filters by status and company', () => {
    store.upsertJob(raw('1', { postedAt: '2026-10-01T00:00:00.000Z', company: 'Acme' }));
    store.upsertJob(raw('2', { postedAt: '2026-10-18T00:00:00.000Z', company: 'Globex' }));
    store.upsertJob(raw('3', { postedAt: null, company: 'Acme' }));
    const applied = store.listJobs().find((job) => job.company === 'Globex');
    if (applied) store.setJobStatus(applied.id, 'applied');

    expect(store.listJobs().map((job) => job.postingId)).toEqual(['2', '1', '3']);
    expect(store.listJobs({ status: 'applied' }).map((job) => job.postingId)).toEqual(['2']);
    expect(store.listJobs({ company: 'Acme' }).map((job) => job.postingId)).toEqual(['1', '3']);
    expect(store.listJobs({ limit: 1 }).map((job) => job.postingId)).toEqual(['2']);
  });

  it('reports an unknown job id and an unknown status target', () => {
    expect(() => store.getJob('job_nope')).toThrow(/No job/);
    expect(() => store.setJobStatus('job_nope', 'applied')).toThrow(/No job/);
  });

  it('moves a job through the interview pipeline stages', () => {
    const { job } = store.upsertJob(raw('4001001'));
    for (const status of ['applied', 'phone_screen', 'onsite', 'offer'] as const) {
      expect(store.setJobStatus(job.id, status).status).toBe(status);
    }
    expect(store.listJobs({ status: 'offer' }).map((j) => j.id)).toEqual([job.id]);
  });

  it('allows moving a job to rejected from any stage', () => {
    const { job } = store.upsertJob(raw('4001001'));
    store.setJobStatus(job.id, 'onsite');
    expect(store.setJobStatus(job.id, 'rejected').status).toBe('rejected');
  });
});

describe('addJobForCampaign', () => {
  it('creates a job from the campaign\'s own fields, defaulting status by whether it was applied to', () => {
    const applied = store.createCampaign({ company: 'Michetti', roleTitle: 'Junior Developer', jobDescription: 'x', appliedAt: '2026-10-21' });
    const { job, created } = store.addJobForCampaign(applied.id);
    expect(created).toBe(true);
    expect(job.campaignId).toBe(applied.id);
    expect(job.company).toBe('Michetti');
    expect(job.title).toBe('Junior Developer');
    expect(job.status).toBe('applied');

    const notApplied = store.createCampaign({ company: 'Globex', roleTitle: 'SWE', jobDescription: 'y' });
    expect(store.addJobForCampaign(notApplied.id).job.status).toBe('new');
  });

  it('accepts overrides for title, location, workplaceType, url, and postedAt', () => {
    const campaign = store.createCampaign({ company: 'Michetti', roleTitle: 'Junior Developer', jobDescription: 'x' });
    const { job } = store.addJobForCampaign(campaign.id, {
      title: 'Junior Dev (confirmed)', location: 'Edmonton, AB', workplaceType: 'on_site',
      url: 'https://example.com/posting', postedAt: '2026-10-15T00:00:00.000Z',
    });
    expect(job).toMatchObject({
      title: 'Junior Dev (confirmed)', location: 'Edmonton, AB', workplaceType: 'on_site',
      url: 'https://example.com/posting', postedAt: '2026-10-15T00:00:00.000Z',
    });
  });

  it('is idempotent: a second call returns the same job instead of creating a duplicate', () => {
    const campaign = store.createCampaign({ company: 'Michetti', roleTitle: 'Junior Developer', jobDescription: 'x' });
    const first = store.addJobForCampaign(campaign.id);
    store.setJobStatus(first.job.id, 'onsite');
    const second = store.addJobForCampaign(campaign.id);
    expect(second.created).toBe(false);
    expect(second.job.id).toBe(first.job.id);
    expect(second.job.status).toBe('onsite');
    expect(store.listJobs({}).filter((j) => j.campaignId === campaign.id)).toHaveLength(1);
  });

  it('reports an unknown campaign id', () => {
    expect(() => store.addJobForCampaign('cmp_missing')).toThrowError(/No campaign/);
  });
});
