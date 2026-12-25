import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Deps } from '../../src/deps.js';
import type { RawJob } from '../../src/types.js';
import { saveDiscoveredJob, recordSubmission, addAppliedJob, addCampaignForJob, createCampaignFromJob, addJobForCampaign, listJobs, searchJobs, setJobStatus } from '../../src/tools/jobs.js';
import { useTempStore } from '../helpers/temp.js';
import { testDeps } from '../helpers/deps.js';

const tmp = useTempStore(() => new Date('2026-10-19T12:00:00Z'));
let deps: Deps;
let searchJobsStub: ReturnType<typeof vi.fn>;

const raw = (postingId: string): RawJob => ({
  postingId, title: `Job ${postingId}`, company: 'Acme', location: 'Denver, CO',
  workplaceType: 'hybrid', url: `https://www.linkedin.com/jobs/view/${postingId}/`,
  postedText: '2 days ago', postedAt: '2026-10-17T12:00:00.000Z',
});

beforeEach(() => {
  searchJobsStub = vi.fn(async () => ({ jobs: [raw('1'), raw('2')], hiddenRemote: 3, droppedStale: 4, undated: 1 }));
  const store = tmp.store;
  deps = testDeps({
    store,
    browser: { searchJobs: searchJobsStub },
    media: { capture: vi.fn(async (_input: any, writePng: any) => { await writePng(path.join(tmp.dir, 'logo.png')); return { id: 'm1', kind: 'company', key: 'acme', file: 'media/companies/acme.png', capturedAt: 'x', source: 'search' }; }) },
    config: { dataDir: tmp.dir },
    now: () => new Date('2026-10-19T12:00:00Z'),
  });
});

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
    const capture = vi.fn(async (_input: any, writePng: any) => { await writePng(path.join(tmp.dir, 'logo.png')); return { id: 'm1', kind: 'company', key: 'logoco', file: 'media/companies/logoco.png', capturedAt: 'x', source: 'search' }; });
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
    expect((await listJobs(deps, { status: 'applied' })).jobs).toHaveLength(1);
  });

  it('reports an unknown job id', async () => {
    await expect(setJobStatus(deps, { jobId: 'job_nope', status: 'applied' })).rejects.toThrow(/No job/);
  });

  it('accepts interview-pipeline stages', async () => {
    await searchJobs(deps, { keywords: 'pm', location: 'Denver' });
    const [first] = deps.store.listJobs();
    const updated = await setJobStatus(deps, { jobId: first?.id ?? '', status: 'onsite' });
    expect(updated.status).toBe('onsite');
    expect((await listJobs(deps, { status: 'onsite' })).jobs).toHaveLength(1);
  });
});

describe('list_jobs filters', () => {
  const seed = (postingId: string, over: Partial<RawJob>) => deps.store.upsertJob({ ...raw(postingId), ...over });

  it('matches company by exact name, case-insensitively; query does the partial match', async () => {
    seed('a', { company: 'Meta' });
    seed('b', { company: 'Metalab' });
    const ids = async (input: Parameters<typeof listJobs>[1]) =>
      (await listJobs(deps, input)).jobs.map((job) => job.postingId).sort();
    expect(await ids({ company: 'meta' })).toEqual(['a']);
    expect(await ids({ query: 'meta' })).toEqual(['a', 'b']);
  });

  it('filters by posting date, with the stored day standing in for an unreadable age', async () => {
    seed('old', { postedAt: '2026-09-01T00:00:00.000Z' });
    seed('recent', { postedAt: '2026-10-17T12:00:00.000Z' });
    seed('undated', { postedAt: null });
    const ids = async (input: Parameters<typeof listJobs>[1]) =>
      (await listJobs(deps, input)).jobs.map((job) => job.postingId).sort();
    expect(await ids({ postedWithinDays: 7 })).toEqual(['recent', 'undated']);
    expect(await ids({ postedAfter: '2026-09-15' })).toEqual(['recent', 'undated']);
    expect(await ids({ postedBefore: '2026-10-01' })).toEqual(['old']);
    expect(await ids({ postedAfter: '2026-08-01', postedBefore: '2026-10-01' })).toEqual(['old']);
  });

  it('filters on the day a job was first stored', async () => {
    seed('a', {});
    expect((await listJobs(deps, { addedWithinDays: 1 })).total).toBe(1);
    expect((await listJobs(deps, { addedBefore: '2026-10-01' })).total).toBe(0);
  });

  it('matches status lists, company and query case-insensitively, and workplace type', async () => {
    seed('1', { title: 'Platform Engineer', company: 'Acme Corp', workplaceType: 'on_site' });
    seed('2', { title: 'Designer', company: 'Globex', location: 'Calgary, AB' });
    const [globex] = deps.store.listJobs({ company: 'globex' });
    deps.store.setJobStatus(globex!.id, 'applied');
    expect((await listJobs(deps, { company: 'acme corp' })).jobs.map((j) => j.postingId)).toEqual(['1']);
    expect((await listJobs(deps, { query: 'calgary' })).jobs.map((j) => j.postingId)).toEqual(['2']);
    expect((await listJobs(deps, { workplaceType: 'on_site' })).jobs.map((j) => j.postingId)).toEqual(['1']);
    expect((await listJobs(deps, { status: ['new', 'applied'] })).total).toBe(2);
  });

  it('rejects a date it cannot read', async () => {
    await expect(listJobs(deps, { postedAfter: 'last week' })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('pages with limit and offset and reports the total and next offset', async () => {
    for (const id of ['1', '2', '3']) seed(id, { postedAt: `2026-10-0${id}T00:00:00.000Z` });
    const first = await listJobs(deps, { limit: 2 });
    expect(first).toMatchObject({ total: 3, returned: 2, offset: 0, nextOffset: 2 });
    expect(first.jobs.map((j) => j.postingId)).toEqual(['3', '2']);
    const last = await listJobs(deps, { limit: 2, offset: 2 });
    expect(last.jobs.map((j) => j.postingId)).toEqual(['1']);
    expect(last).not.toHaveProperty('nextOffset');
  });

  it('caps an unbounded call and returns summaries without the posting text', async () => {
    for (let i = 0; i < 55; i += 1) seed(`bulk${i}`, { postedAt: null });
    const job = deps.store.listJobs({ limit: 1 })[0]!;
    deps.store.setJobDescription(job.id, 'Full posting text.');
    const result = await listJobs(deps, {});
    expect(result).toMatchObject({ total: 55, returned: 50, nextOffset: 50 });
    const row = result.jobs.find((candidate) => candidate.id === job.id)! as Record<string, unknown>;
    expect(row).toMatchObject({ hasDescription: true });
    expect(row).not.toHaveProperty('description');
    const full = (await listJobs(deps, { detail: 'full', limit: 100 })).jobs.find((candidate) => candidate.id === job.id)! as Record<string, unknown>;
    expect(full['description']).toBe('Full posting text.');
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
    expect((await listJobs(deps, { company: 'Michetti' })).jobs).toHaveLength(1);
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
    expect((await listJobs(deps, { company: 'Michetti' })).jobs).toHaveLength(1);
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
