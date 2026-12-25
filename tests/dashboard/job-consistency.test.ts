import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { SqliteStateStore } from '../../src/store/sqlite-state.js';
import { Store } from '../../src/store/repository.js';
import { jobDetailPayload, jobsPayload, summaryPayload } from '../../src/dashboard/api.js';
import { createCampaign } from '../../src/tools/campaigns.js';
import type { Deps } from '../../src/deps.js';
import { useTempStore } from '../helpers/temp.js';

const tmp = useTempStore(() => clock);
let clock: Date;
beforeEach(() => {
  clock = new Date('2026-10-26T12:00:00Z');
  tmp.store.saveProfile({ headline: 'Data engineer', summary: 'Pipelines.', skills: ['Python', 'SQL', 'Spark'], targetRoles: ['Data Engineer'], proofPoints: [] });
});

describe('job fit is the same on the card and in the drawer', () => {
  it('scores both against the campaign description', () => {
    const campaign = tmp.store.createCampaign({ company: 'Acme', roleTitle: 'Data Engineer', jobDescription: 'We use Python, SQL and Spark daily.', appliedAt: '2026-10-20' });
    const job = tmp.store.listJobs().find((j) => j.campaignId === campaign.id)!;
    const fromList = jobsPayload(tmp.store.raw()).jobs.find((j) => j.id === job.id)!;
    const detail = jobDetailPayload(tmp.store.raw(), job.id)!;
    expect(detail.fit).not.toBeNull();
    expect(fromList.fit).toBe(detail.fit!.total);
    expect(detail.job.fit).toBe(detail.fit!.total);
  });
});

describe('applied-today goal', () => {
  const applied = (state = tmp.store.raw()) => summaryPayload(state, clock).goals.applied.value;

  it('counts an application once, and a restore or move-back later the same day does not count it again', () => {
    const old = tmp.store.addAppliedJob({ company: 'Old Co', title: 'Dev' });
    // It was applied to two weeks ago.
    tmp.store.update((doc) => { doc.jobs.find((j) => j.id === old.id)!.history = [{ status: 'applied', at: '2026-10-12T12:00:00.000Z' }]; });
    expect(applied()).toBe(0);
    tmp.store.setJobStatus(old.id, 'skipped');
    tmp.store.restoreJob(old.id);
    expect(applied()).toBe(0);
    tmp.store.setJobStatus(old.id, 'onsite');
    tmp.store.setJobStatus(old.id, 'applied');
    expect(applied()).toBe(0);

    tmp.store.addAppliedJob({ company: 'New Co', title: 'Dev' });
    expect(applied()).toBe(1);
  });
});

describe('appliedAt', () => {
  it('create_campaign refuses text that is not a date, and stores a real one as ISO', async () => {
    const deps = { store: tmp.store } as unknown as Deps;
    await expect(createCampaign(deps, { company: 'Acme', roleTitle: 'SWE', jobDescription: 'x', appliedAt: 'last tuesday' })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(tmp.store.listCampaigns()).toHaveLength(0);
    const ok = await createCampaign(deps, { company: 'Acme', roleTitle: 'SWE', jobDescription: 'x', appliedAt: '2026-10-20' });
    expect(ok.appliedAt).toBe('2026-10-20T00:00:00.000Z');
  });

  it('add_campaign_for_job does not borrow the posting date, and leaves appliedAt empty for a job never applied to', () => {
    const { job } = tmp.store.upsertJob({
      postingId: '1', title: 'Data Engineer', company: 'Acme', location: 'Remote', workplaceType: 'remote',
      url: 'https://www.linkedin.com/jobs/view/1/', postedText: '1d', postedAt: '2026-09-01T00:00:00.000Z',
    });
    expect(job.status).toBe('new');
    const campaign = tmp.store.addCampaignForJob(job.id);
    expect(campaign.appliedAt).toBeUndefined();
    expect(() => tmp.store.addCampaignForJob(job.id, { appliedAt: 'soon' })).not.toThrow(); // already linked: returns the existing one
  });
});

describe('stage age across Mark rejected and Undo', () => {
  it('keeps the original age after reject, undo and a reload from disk', () => {
    const job = tmp.store.addAppliedJob({ company: 'Hooli', title: 'Data Engineer' });
    tmp.store.update((doc) => { doc.jobs.find((j) => j.id === job.id)!.history = [{ status: 'applied', at: '2026-10-12T12:00:00.000Z' }]; });
    const ageOf = (state = tmp.store.raw()): string | null => jobsPayload(state).jobs.find((j) => j.id === job.id)!.stageAt ?? null;
    expect(ageOf()).toBe('2026-10-12T12:00:00.000Z');
    clock = new Date('2026-10-26T13:00:00Z');
    tmp.store.setJobStatus(job.id, 'rejected');
    tmp.store.setJobStatus(job.id, 'applied');
    expect(ageOf()).toBe('2026-10-12T12:00:00.000Z');
    const reloaded = new Store({ stateFile: new SqliteStateStore(path.join(tmp.dir, 'state.db')), now: () => clock });
    expect(ageOf(reloaded.raw())).toBe('2026-10-12T12:00:00.000Z');
  });

  it('keeps the age through archive and restore, and prefers an earlier application date', () => {
    const job = tmp.store.addAppliedJob({ company: 'Pied Piper', title: 'Dev' });
    tmp.store.update((doc) => { doc.jobs.find((j) => j.id === job.id)!.history = [{ status: 'applied', at: '2026-10-20T12:00:00.000Z' }]; });
    tmp.store.setJobStatus(job.id, 'skipped');
    tmp.store.restoreJob(job.id);
    expect(jobsPayload(tmp.store.raw()).jobs.find((j) => j.id === job.id)!.stageAt).toBe('2026-10-20T12:00:00.000Z');
    // A genuine move on and back is a new stay.
    tmp.store.setJobStatus(job.id, 'phone_screen');
    tmp.store.setJobStatus(job.id, 'applied');
    expect(jobsPayload(tmp.store.raw()).jobs.find((j) => j.id === job.id)!.stageAt).not.toBe('2026-10-20T12:00:00.000Z');
  });
});

describe('restoring a rejected job', () => {
  it('remembers the stage it was rejected from and puts it back there', () => {
    const job = tmp.store.addAppliedJob({ company: 'Hooli', title: 'Dev' });
    tmp.store.setJobStatus(job.id, 'phone_screen');
    tmp.store.setJobStatus(job.id, 'rejected');
    expect(tmp.store.getJob(job.id).previousStatus).toBe('phone_screen');
    const restored = tmp.store.restoreJob(job.id);
    expect(restored.status).toBe('phone_screen');
    expect(restored.previousStatus).toBeUndefined();
    expect(() => tmp.store.restoreJob(job.id)).toThrow();
  });
});
