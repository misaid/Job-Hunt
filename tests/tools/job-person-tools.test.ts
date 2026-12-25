import { beforeEach, describe, expect, it } from 'vitest';
import type { Deps } from '../../src/deps.js';
import { getJob, restoreJob, saveDiscoveredJob, setJobStatus } from '../../src/tools/jobs.js';
import { getPerson } from '../../src/tools/discovery.js';
import { useTempStore } from '../helpers/temp.js';
import { testDeps } from '../helpers/deps.js';

const tmp = useTempStore(() => new Date('2026-10-19T12:00:00Z'));
let deps: Deps;

beforeEach(() => {
  const store = tmp.store;
  // Any browser access fails the test: these tools must read stored data only.
  const browser = new Proxy({}, { get: () => { throw new Error('the browser must not be used'); } });
  deps = testDeps({ store, browser, config: { dataDir: tmp.dir }, now: () => new Date('2026-10-19T12:00:00Z') });
});

const newJob = async () => (await saveDiscoveredJob(deps, { source: 'other', title: 'Platform Engineer', company: 'Acme', location: 'Denver, CO' })).job;

describe('restore_job', () => {
  it('puts a cleared job back in the stage it was in', async () => {
    const job = await newJob();
    await setJobStatus(deps, { jobId: job.id, status: 'phone_screen' });
    await setJobStatus(deps, { jobId: job.id, status: 'skipped' });
    const result = await restoreJob(deps, { jobId: job.id });
    expect(result.restored).toBe(true);
    expect(result.job.status).toBe('phone_screen');
    expect(result.job.previousStatus).toBeUndefined();
  });

  it('restores a rejected job the same way the dashboard does', async () => {
    const job = await newJob();
    await setJobStatus(deps, { jobId: job.id, status: 'onsite' });
    await setJobStatus(deps, { jobId: job.id, status: 'rejected' });
    expect((await restoreJob(deps, { jobId: job.id })).job.status).toBe('onsite');
  });

  it('returns restored false for a live job instead of throwing, and leaves it alone', async () => {
    const job = await newJob();
    await setJobStatus(deps, { jobId: job.id, status: 'applied' });
    const result = await restoreJob(deps, { jobId: job.id });
    expect(result).toMatchObject({ restored: false, job: { status: 'applied' } });
  });

  it('is repeatable', async () => {
    const job = await newJob();
    await setJobStatus(deps, { jobId: job.id, status: 'applied' });
    await setJobStatus(deps, { jobId: job.id, status: 'skipped' });
    expect((await restoreJob(deps, { jobId: job.id })).restored).toBe(true);
    expect((await restoreJob(deps, { jobId: job.id })).restored).toBe(false);
  });

  it('rejects an unknown job', async () => {
    await expect(restoreJob(deps, { jobId: 'job_nope' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('get_job and get_person', () => {
  it('get_job returns the stored job with its history and linked campaign, without the browser', async () => {
    const job = await newJob();
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Platform Engineer', jobDescription: 'Build the platform.' });
    deps.store.setJobCampaign(job.id, campaign.id);
    const detail = await getJob(deps, { jobId: job.id });
    expect(detail?.job.id).toBe(job.id);
    expect(detail?.campaign).toMatchObject({ id: campaign.id, company: 'Acme' });
    expect(detail?.description).toBe('Build the platform.');
    await expect(getJob(deps, { jobId: 'job_nope' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('get_person returns the stored person with notes and timeline, without the browser', async () => {
    const person = deps.store.upsertPerson({ profileSlug: 'dana', name: 'Dana Test', headline: 'Engineer at Acme', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/dana/', degree: 2 });
    deps.store.setPersonNote(person.id, 'Likes rock climbing');
    deps.store.appendInteraction({ type: 'invite_sent', personId: person.id });
    const detail = await getPerson(deps, { personId: person.id });
    expect(detail?.person.name).toBe('Dana Test');
    expect(detail?.notes).toBe('Likes rock climbing');
    expect(detail?.interactions.map((i) => i.type)).toEqual(['invite_sent']);
    await expect(getPerson(deps, { personId: 'per_nope' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
