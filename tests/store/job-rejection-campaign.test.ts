import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { RawJob } from '../../src/types.js';

let dir: string;
let store: Store;

const raw = (postingId: string): RawJob => ({
  postingId, title: `Job ${postingId}`, company: 'Acme', location: 'Denver, CO', workplaceType: 'hybrid',
  url: `https://www.linkedin.com/jobs/view/${postingId}/`, postedText: '2 days ago', postedAt: '2026-10-17T12:00:00.000Z',
});

/** A job on the board with its own campaign. */
const withCampaign = (postingId: string) => {
  const { job } = store.upsertJob(raw(postingId));
  const campaign = store.createCampaign({ company: 'Acme', roleTitle: job.title, jobDescription: 'desc' });
  store.setJobCampaign(job.id, campaign.id);
  store.setJobStatus(job.id, 'applied');
  return { jobId: job.id, campaignId: campaign.id };
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => new Date('2026-10-19T12:00:00Z') });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('rejecting a job archives its campaign', () => {
  it('archives the campaign and keeps its targets and status', () => {
    const { jobId, campaignId } = withCampaign('6001');
    const before = store.getCampaign(campaignId);
    store.setJobStatus(jobId, 'rejected');
    const after = store.getCampaign(campaignId);
    expect(after.archivedAt).toBe('2026-10-19T12:00:00.000Z');
    expect(after.status).toBe(before.status);
  });

  it('un-archives it when the rejection is undone', () => {
    const { jobId, campaignId } = withCampaign('6002');
    store.setJobStatus(jobId, 'rejected');
    store.restoreJob(jobId);
    expect(store.getCampaign(campaignId).archivedAt).toBeUndefined();
    expect(store.getCampaign(campaignId).archivedByRejection).toBeUndefined();
  });

  it('leaves an archive the owner chose alone when the job is restored', () => {
    const { jobId, campaignId } = withCampaign('6003');
    store.archiveCampaign(campaignId);
    store.setJobStatus(jobId, 'rejected');
    store.restoreJob(jobId);
    expect(store.getCampaign(campaignId).archivedAt).toBeDefined();
  });

  it('a manual archive after a rejection becomes the owner\'s and survives Restore', () => {
    const { jobId, campaignId } = withCampaign('6004');
    store.setJobStatus(jobId, 'rejected');
    store.archiveCampaign(campaignId);
    store.restoreJob(jobId);
    expect(store.getCampaign(campaignId).archivedAt).toBeDefined();
  });

  it('keeps the campaign live while another job on it is still live', () => {
    const { jobId, campaignId } = withCampaign('6005');
    const second = store.upsertJob(raw('6055')).job;
    store.setJobCampaign(second.id, campaignId);
    store.setJobStatus(second.id, 'applied');
    store.setJobStatus(jobId, 'rejected');
    expect(store.getCampaign(campaignId).archivedAt).toBeUndefined();
  });

  it('does nothing for a job without a campaign, and clearing a job does not archive', () => {
    const { job } = store.upsertJob(raw('6006'));
    expect(() => store.setJobStatus(job.id, 'rejected')).not.toThrow();
    const { jobId, campaignId } = withCampaign('6007');
    store.setJobStatus(jobId, 'skipped');
    expect(store.getCampaign(campaignId).archivedAt).toBeUndefined();
  });
});
