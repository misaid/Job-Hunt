import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import type { RawJob } from '../../src/types.js';
import { saveDiscoveredJob, recordSubmission, addAppliedJob, addCampaignForJob, createCampaignFromJob, addJobForCampaign, listJobs, searchJobs, setJobStatus } from '../../src/tools/jobs.js';

let dir: string;
let deps: Deps;
let searchJobsStub: ReturnType<typeof vi.fn>;

const raw = (postingId: string): RawJob => ({
  postingId, title: `Job ${postingId}`, company: 'Acme', location: 'Denver, CO',
  workplaceType: 'hybrid', url: `https://www.linkedin.com/jobs/view/${postingId}/`,
  postedText: '2 days ago', postedAt: '2026-10-17T12:00:00.000Z',
});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  searchJobsStub = vi.fn(async () => ({ jobs: [raw('1'), raw('2')], hiddenRemote: 3, droppedStale: 4, undated: 1 }));
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => new Date('2026-10-19T12:00:00Z') });
  deps = {
    store,
    browser: { searchJobs: searchJobsStub } as never,
    media: { capture: vi.fn(async (_input: any, writePng: any) => { await writePng(path.join(dir, 'logo.png')); return { id: 'm1', kind: 'company', key: 'acme', file: 'media/companies/acme.png', capturedAt: 'x', source: 'search' }; }) } as never,
    config: { dataDir: dir } as never,
    now: () => new Date('2026-10-19T12:00:00Z'),
    sleep: async () => undefined,
    random: () => 0.5,
  };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('search_jobs', () => {
  it('persists what it finds and reports discovered and hiddenRemote', async () => {
    const first = await searchJobs(deps, { keywords: 'product manager', location: 'Denver, CO' });
    expect(first.discovered).toBe(2);
    expect(first.hiddenRemote).toBe(3);
    expect(first.jobs).toHaveLength(2);

    const second = await searchJobs(deps, { keywords: 'product manager', location: 'Denver, CO' });
    expect(second.discovered).toBe(0);
    expect(deps.store.listJobs()).toHaveLength(2);
  });

  it('tells the caller which place LinkedIn actually searched, so a wrong guess is visible', async () => {
    searchJobsStub.mockResolvedValueOnce({ jobs: [raw('1')], hiddenRemote: 0, searchedLocation: 'Edmonton, Alberta, Canada' });
    const result = await searchJobs(deps, { keywords: 'it support', location: 'Edmonton, AB' });
    expect(result.searchedLocation).toBe('Edmonton, Alberta, Canada');
  });

  it('omits searchedLocation when the browser did not report one', async () => {
    const result = await searchJobs(deps, { keywords: 'pm', location: 'Denver' });
    expect(result).not.toHaveProperty('searchedLocation');
  });

  it('searches the last 7 days unless told otherwise', async () => {
    await searchJobs(deps, { keywords: 'pm', location: 'Denver' });
    expect(searchJobsStub).toHaveBeenLastCalledWith(expect.objectContaining({ postedWithinDays: 7 }));
    await searchJobs(deps, { keywords: 'pm', location: 'Denver', postedWithinDays: 3 });
    expect(searchJobsStub).toHaveBeenLastCalledWith(expect.objectContaining({ postedWithinDays: 3 }));
  });

  it('reports how many postings were dropped as too old and how many have no readable date', async () => {
    const result = await searchJobs(deps, { keywords: 'pm', location: 'Denver' });
    expect(result.droppedStale).toBe(4);
    expect(result.undated).toBe(1);
  });

  it('rejects a blank keyword or location before touching the browser', async () => {
    await expect(searchJobs(deps, { keywords: '  ', location: 'Denver' })).rejects.toThrow(/keywords/i);
    await expect(searchJobs(deps, { keywords: 'pm', location: ' ' })).rejects.toThrow(/location/i);
    expect(searchJobsStub).not.toHaveBeenCalled();
  });

  it('captures a company logo from the search card URL (no navigation)', async () => {
    searchJobsStub.mockResolvedValueOnce({ jobs: [{ ...raw('9'), company: 'LogoCo', companyLogoUrl: 'https://media.licdn.com/dms/image/v2/C4/logo.png' }], hiddenRemote: 0, droppedStale: 0, undated: 0 });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(Buffer.from('png-bytes')));
    const capture = vi.fn(async (_input: any, writePng: any) => { await writePng(path.join(dir, 'logo.png')); return { id: 'm1', kind: 'company', key: 'logoco', file: 'media/companies/logoco.png', capturedAt: 'x', source: 'search' }; });
    (deps.media as any).capture = capture;
    await searchJobs(deps, { keywords: 'pm', location: 'Denver, CO' });
    expect(fetchSpy).toHaveBeenCalled();
    expect(capture).toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe('list_jobs and set_job_status', () => {
  it('lists stored records and updates status and note', async () => {
    await searchJobs(deps, { keywords: 'pm', location: 'Denver' });
    const [first] = deps.store.listJobs();
    const updated = await setJobStatus(deps, { jobId: first?.id ?? '', status: 'applied', note: 'referred' });
    expect(updated.status).toBe('applied');
    expect(updated.notes).toBe('referred');
    expect(await listJobs(deps, { status: 'applied' })).toHaveLength(1);
  });

  it('reports an unknown job id', async () => {
    await expect(setJobStatus(deps, { jobId: 'job_nope', status: 'applied' })).rejects.toThrow(/No job/);
  });

  it('accepts interview-pipeline stages', async () => {
    await searchJobs(deps, { keywords: 'pm', location: 'Denver' });
    const [first] = deps.store.listJobs();
    const updated = await setJobStatus(deps, { jobId: first?.id ?? '', status: 'onsite' });
    expect(updated.status).toBe('onsite');
    expect(await listJobs(deps, { status: 'onsite' })).toHaveLength(1);
  });
});

describe('add_job_for_campaign', () => {
  it('creates a job for a campaign applied to directly, then tracks it like any other', async () => {
    const campaign = deps.store.createCampaign({ company: 'Michetti', roleTitle: 'Junior Developer', jobDescription: 'x', appliedAt: '2026-10-21' });
    // createCampaign with appliedAt already backed itself with a job, so this
    // call is the idempotent no-op path, not the creating one.
    const created = await addJobForCampaign(deps, { campaignId: campaign.id });
    expect(created.job.campaignId).toBe(campaign.id);
    expect(created.job.status).toBe('applied');
    expect(created.created).toBe(false);

    const onsite = await setJobStatus(deps, { jobId: created.job.id, status: 'onsite' });
    expect(onsite.status).toBe('onsite');
    expect(await listJobs(deps, { company: 'Michetti' })).toHaveLength(1);
  });

  it('reports an unknown campaign id', async () => {
    await expect(addJobForCampaign(deps, { campaignId: 'cmp_missing' })).rejects.toThrow(/No campaign/);
  });
});

describe('add_applied_job', () => {
  it('records a job applied to outside search_jobs, with no campaign yet', async () => {
    const job = await addAppliedJob(deps, { company: 'Michetti', title: 'Junior Developer' });
    expect(job.status).toBe('applied');
    expect(job.campaignId).toBeUndefined();
    expect(await listJobs(deps, { company: 'Michetti' })).toHaveLength(1);
  });

  it('rejects a blank company', async () => {
    await expect(addAppliedJob(deps, { company: ' ', title: 'Junior Developer' })).rejects.toThrow(/company is required/);
  });
});

describe('add_campaign_for_job', () => {
  it('creates and links a campaign for a job with none, reporting existing: false', async () => {
    const job = await addAppliedJob(deps, { company: 'Michetti', title: 'Junior Developer', postedAt: '2026-10-21T00:00:00.000Z' });
    const result = await addCampaignForJob(deps, { jobId: job.id });
    expect(result.existing).toBe(false);
    expect(result.campaign.company).toBe('Michetti');
    // Not the posting date: the job was recorded as applied when it was added.
    expect(result.campaign.appliedAt).not.toBe('2026-10-21T00:00:00.000Z');
    expect(result.campaign.appliedAt).toBe(deps.store.getJob(job.id).history?.[0]?.at);
    expect(result.job.campaignId).toBe(result.campaign.id);
  });

  it('is idempotent, reporting existing: true on the second call', async () => {
    const job = await addAppliedJob(deps, { company: 'Michetti', title: 'Junior Developer' });
    const first = await addCampaignForJob(deps, { jobId: job.id });
    const second = await addCampaignForJob(deps, { jobId: job.id });
    expect(second.existing).toBe(true);
    expect(second.campaign.id).toBe(first.campaign.id);
  });

  it('reports an unknown job id', async () => {
    await expect(addCampaignForJob(deps, { jobId: 'job_missing' })).rejects.toThrow(/No job/);
  });
});

describe('archive_campaign', () => {
  it('hides an archived campaign from list_campaigns unless asked, and restores it', async () => {
    const { archiveCampaign, unarchiveCampaign, listCampaigns } = await import('../../src/tools/campaigns.js');
    const a = deps.store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'a' });
    deps.store.createCampaign({ company: 'Globex', roleTitle: 'SRE', jobDescription: 'b' });
    await archiveCampaign(deps, { campaignId: a.id });
    expect((await listCampaigns(deps, {})).map((c) => c.company)).toEqual(['Globex']);
    expect(await listCampaigns(deps, { includeArchived: true })).toHaveLength(2);
    await unarchiveCampaign(deps, { campaignId: a.id });
    expect(await listCampaigns(deps, {})).toHaveLength(2);
  });
});

describe('createCampaignFromJob', () => {
  it('createCampaignFromJob moves a new job to campaign_started', async () => {
    await searchJobs(deps, { keywords: 'pm', location: 'Denver' });
    const job = deps.store.listJobs()[0]!;
    expect(job.status).toBe('new');
    const result = await createCampaignFromJob(deps, { jobId: job.id, jobDescription: 'Pasted JD' });
    expect(result.job.status).toBe('campaign_started');
    expect(deps.store.getJob(job.id).history?.map((entry) => entry.status)).toEqual(['campaign_started']);
  });

  it('leaves an applied job applied', async () => {
    const job = await addAppliedJob(deps, { company: 'Michetti', title: 'Junior Developer' });
    const result = await createCampaignFromJob(deps, { jobId: job.id, jobDescription: 'Pasted JD' });
    expect(result.job.status).toBe('applied');
  });
});

describe('save_discovered_job', () => {
  it('stores a new job and reports created, then dedupes across sources', async () => {
    const first = await saveDiscoveredJob(deps, { source: 'indeed', title: 'IT Admin', company: 'Acme', location: 'Edmonton, AB' });
    expect(first.created).toBe(true);
    expect(first.job.status).toBe('new');
    const second = await saveDiscoveredJob(deps, { source: 'hiringcafe', title: 'it admin', company: 'Acme', location: 'Edmonton, Alberta' });
    expect(second.created).toBe(false);
    expect(second.job.id).toBe(first.job.id);
    expect(deps.store.listJobs()).toHaveLength(1);
  });

  it('rejects a blank company with INVALID_INPUT', async () => {
    await expect(saveDiscoveredJob(deps, { source: 'indeed', title: 'IT Admin', company: ' ' })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

});

describe('record_submission', () => {
  it('records once and reports alreadyRecorded on the repeat (no campaign auto-created)', async () => {
    const saved = await saveDiscoveredJob(deps, { source: 'indeed', title: 'IT Admin', company: 'Acme', description: 'Posting text' });
    const first = await recordSubmission(deps, { jobId: saved.job.id });
    expect(first.alreadyRecorded).toBe(false);
    expect(first.job.status).toBe('applied');
    expect(first.campaign).toBeUndefined();
    const second = await recordSubmission(deps, { jobId: saved.job.id });
    expect(second.alreadyRecorded).toBe(true);
    expect(second.campaign).toBeUndefined();
    expect(deps.store.listCampaigns()).toHaveLength(0);
  });

  it('rejects an unknown job with NOT_FOUND', async () => {
    await expect(recordSubmission(deps, { jobId: 'job_missing' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('refuses when description is missing and tells agent to save description', async () => {
    const saved = await saveDiscoveredJob(deps, { source: 'linkedin', title: 'Dev', company: 'Acme', url: 'https://www.linkedin.com/jobs/view/123/' });
    await expect(recordSubmission(deps, { jobId: saved.job.id })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      remedy: expect.stringMatching(/save_job_description/),
    });
    await expect(recordSubmission(deps, { jobId: saved.job.id })).rejects.toMatchObject({
      remedy: expect.not.stringMatching(/paste/i),
    });
  });
});
