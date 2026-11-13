import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import { jobDetailPayload, jobsPayload, summaryPayload } from '../../src/dashboard/api.js';
import { createCampaign } from '../../src/tools/campaigns.js';
import type { Deps } from '../../src/deps.js';

let dir: string;
let clock: Date;
let store: Store;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  clock = new Date('2026-10-26T12:00:00Z');
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock });
  store.saveProfile({ headline: 'Data engineer', summary: 'Pipelines.', skills: ['Python', 'SQL', 'Spark'], targetRoles: ['Data Engineer'], proofPoints: [] });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('job fit is the same on the card and in the drawer', () => {
  it('scores both against the campaign description', () => {
    const campaign = store.createCampaign({ company: 'Acme', roleTitle: 'Data Engineer', jobDescription: 'We use Python, SQL and Spark daily.', appliedAt: '2026-10-20' });
    const job = store.listJobs().find((j) => j.campaignId === campaign.id)!;
    const fromList = jobsPayload(store.raw()).jobs.find((j) => j.id === job.id)!;
    const detail = jobDetailPayload(store.raw(), job.id)!;
    expect(detail.fit).not.toBeNull();
    expect(fromList.fit).toBe(detail.fit!.total);
    expect(detail.job.fit).toBe(detail.fit!.total);
  });
});

describe('applied-today goal', () => {
  const applied = (state = store.raw()) => summaryPayload(state, clock).goals.applied.value;

  it('counts an application once, and a restore or move-back later the same day does not count it again', () => {
    const old = store.addAppliedJob({ company: 'Old Co', title: 'Dev' });
    // It was applied to two weeks ago.
    store.update((doc) => { doc.jobs.find((j) => j.id === old.id)!.history = [{ status: 'applied', at: '2026-10-12T12:00:00.000Z' }]; });
    expect(applied()).toBe(0);
    store.setJobStatus(old.id, 'skipped');
    store.restoreJob(old.id);
    expect(applied()).toBe(0);
    store.setJobStatus(old.id, 'onsite');
    store.setJobStatus(old.id, 'applied');
    expect(applied()).toBe(0);

    store.addAppliedJob({ company: 'New Co', title: 'Dev' });
    expect(applied()).toBe(1);
  });
});

describe('appliedAt', () => {
  it('create_campaign refuses text that is not a date, and stores a real one as ISO', async () => {
    const deps = { store } as unknown as Deps;
    await expect(createCampaign(deps, { company: 'Acme', roleTitle: 'SWE', jobDescription: 'x', appliedAt: 'last tuesday' })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(store.listCampaigns()).toHaveLength(0);
    const ok = await createCampaign(deps, { company: 'Acme', roleTitle: 'SWE', jobDescription: 'x', appliedAt: '2026-10-20' });
    expect(ok.appliedAt).toBe('2026-10-20T00:00:00.000Z');
  });

  it('add_campaign_for_job does not borrow the posting date, and leaves appliedAt empty for a job never applied to', () => {
    const { job } = store.upsertJob({
      postingId: '1', title: 'Data Engineer', company: 'Acme', location: 'Remote', workplaceType: 'remote',
      url: 'https://www.linkedin.com/jobs/view/1/', postedText: '1d', postedAt: '2026-09-01T00:00:00.000Z',
    });
    expect(job.status).toBe('new');
    const campaign = store.addCampaignForJob(job.id);
    expect(campaign.appliedAt).toBeUndefined();
    expect(() => store.addCampaignForJob(job.id, { appliedAt: 'soon' })).not.toThrow(); // already linked: returns the existing one
  });
});

describe('stage age across Mark rejected and Undo', () => {
  it('keeps the original age after reject, undo and a reload from disk', () => {
    const job = store.addAppliedJob({ company: 'Hooli', title: 'Data Engineer' });
    store.update((doc) => { doc.jobs.find((j) => j.id === job.id)!.history = [{ status: 'applied', at: '2026-10-12T12:00:00.000Z' }]; });
    const ageOf = (state = store.raw()): string | null => jobsPayload(state).jobs.find((j) => j.id === job.id)!.stageAt ?? null;
    expect(ageOf()).toBe('2026-10-12T12:00:00.000Z');
    clock = new Date('2026-10-26T13:00:00Z');
    store.setJobStatus(job.id, 'rejected');
    store.setJobStatus(job.id, 'applied');
    expect(ageOf()).toBe('2026-10-12T12:00:00.000Z');
    const reloaded = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock });
    expect(ageOf(reloaded.raw())).toBe('2026-10-12T12:00:00.000Z');
  });

  it('keeps the age through archive and restore, and prefers an earlier application date', () => {
    const job = store.addAppliedJob({ company: 'Pied Piper', title: 'Dev' });
    store.update((doc) => { doc.jobs.find((j) => j.id === job.id)!.history = [{ status: 'applied', at: '2026-10-20T12:00:00.000Z' }]; });
    store.setJobStatus(job.id, 'skipped');
    store.restoreJob(job.id);
    expect(jobsPayload(store.raw()).jobs.find((j) => j.id === job.id)!.stageAt).toBe('2026-10-20T12:00:00.000Z');
    // A genuine move on and back is a new stay.
    store.setJobStatus(job.id, 'phone_screen');
    store.setJobStatus(job.id, 'applied');
    expect(jobsPayload(store.raw()).jobs.find((j) => j.id === job.id)!.stageAt).not.toBe('2026-10-20T12:00:00.000Z');
  });
});

describe('restoring a rejected job', () => {
  it('remembers the stage it was rejected from and puts it back there', () => {
    const job = store.addAppliedJob({ company: 'Hooli', title: 'Dev' });
    store.setJobStatus(job.id, 'phone_screen');
    store.setJobStatus(job.id, 'rejected');
    expect(store.getJob(job.id).previousStatus).toBe('phone_screen');
    const restored = store.restoreJob(job.id);
    expect(restored.status).toBe('phone_screen');
    expect(restored.previousStatus).toBeUndefined();
    expect(() => store.restoreJob(job.id)).toThrow();
  });
});
