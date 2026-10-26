import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import type { RawJob } from '../../src/types.js';
import { addJobForCampaign, listJobs, searchJobs, setJobStatus } from '../../src/tools/jobs.js';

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
  searchJobsStub = vi.fn(async () => ({ jobs: [raw('1'), raw('2')], hiddenRemote: 3 }));
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => new Date('2026-10-19T12:00:00Z') });
  deps = {
    store,
    browser: { searchJobs: searchJobsStub } as never,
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

  it('rejects a blank keyword or location before touching the browser', async () => {
    await expect(searchJobs(deps, { keywords: '  ', location: 'Denver' })).rejects.toThrow(/keywords/i);
    await expect(searchJobs(deps, { keywords: 'pm', location: ' ' })).rejects.toThrow(/location/i);
    expect(searchJobsStub).not.toHaveBeenCalled();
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
    const created = await addJobForCampaign(deps, { campaignId: campaign.id });
    expect(created.job.campaignId).toBe(campaign.id);
    expect(created.job.status).toBe('applied');
    expect(created.created).toBe(true);

    const onsite = await setJobStatus(deps, { jobId: created.job.id, status: 'onsite' });
    expect(onsite.status).toBe('onsite');
    expect(await listJobs(deps, { company: 'Michetti' })).toHaveLength(1);
  });

  it('reports an unknown campaign id', async () => {
    await expect(addJobForCampaign(deps, { campaignId: 'cmp_missing' })).rejects.toThrow(/No campaign/);
  });
});
