import { describe, expect, it } from 'vitest';
import type { RawJob } from '../../src/types.js';
import { useTempStore } from '../helpers/temp.js';

const tmp = useTempStore(() => new Date('2026-10-19T12:00:00Z'));

const raw = (postingId: string): RawJob => ({
  postingId, title: `Job ${postingId}`, company: 'Acme', location: 'Denver, CO', workplaceType: 'hybrid',
  url: `https://www.linkedin.com/jobs/view/${postingId}/`, postedText: '2 days ago', postedAt: '2026-10-17T12:00:00.000Z',
});

/** A job on the board with its own campaign. */
const withCampaign = (postingId: string) => {
  const { job } = tmp.store.upsertJob(raw(postingId));
  const campaign = tmp.store.createCampaign({ company: 'Acme', roleTitle: job.title, jobDescription: 'desc' });
  tmp.store.setJobCampaign(job.id, campaign.id);
  tmp.store.setJobStatus(job.id, 'applied');
  return { jobId: job.id, campaignId: campaign.id };
};

describe('rejecting a job archives its campaign', () => {
  it('archives the campaign and keeps its targets and status', () => {
    const { jobId, campaignId } = withCampaign('6001');
    const before = tmp.store.getCampaign(campaignId);
    tmp.store.setJobStatus(jobId, 'rejected');
    const after = tmp.store.getCampaign(campaignId);
    expect(after.archivedAt).toBe('2026-10-19T12:00:00.000Z');
    expect(after.status).toBe(before.status);
  });

  it('un-archives it when the rejection is undone', () => {
    const { jobId, campaignId } = withCampaign('6002');
    tmp.store.setJobStatus(jobId, 'rejected');
    tmp.store.restoreJob(jobId);
    expect(tmp.store.getCampaign(campaignId).archivedAt).toBeUndefined();
    expect(tmp.store.getCampaign(campaignId).archivedByRejection).toBeUndefined();
  });

  it('leaves an archive the owner chose alone when the job is restored', () => {
    const { jobId, campaignId } = withCampaign('6003');
    tmp.store.archiveCampaign(campaignId);
    tmp.store.setJobStatus(jobId, 'rejected');
    tmp.store.restoreJob(jobId);
    expect(tmp.store.getCampaign(campaignId).archivedAt).toBeDefined();
  });

  it('a manual archive after a rejection becomes the owner\'s and survives Restore', () => {
    const { jobId, campaignId } = withCampaign('6004');
    tmp.store.setJobStatus(jobId, 'rejected');
    tmp.store.archiveCampaign(campaignId);
    tmp.store.restoreJob(jobId);
    expect(tmp.store.getCampaign(campaignId).archivedAt).toBeDefined();
  });

  it('keeps the campaign live while another job on it is still live', () => {
    const { jobId, campaignId } = withCampaign('6005');
    const second = tmp.store.upsertJob(raw('6055')).job;
    tmp.store.setJobCampaign(second.id, campaignId);
    tmp.store.setJobStatus(second.id, 'applied');
    tmp.store.setJobStatus(jobId, 'rejected');
    expect(tmp.store.getCampaign(campaignId).archivedAt).toBeUndefined();
  });

  it('does nothing for a job without a campaign, and clearing a job does not archive', () => {
    const { job } = tmp.store.upsertJob(raw('6006'));
    expect(() => tmp.store.setJobStatus(job.id, 'rejected')).not.toThrow();
    const { jobId, campaignId } = withCampaign('6007');
    tmp.store.setJobStatus(jobId, 'skipped');
    expect(tmp.store.getCampaign(campaignId).archivedAt).toBeUndefined();
  });
});
