import { describe, expect, it } from 'vitest';
import type { RawJob } from '../../src/types.js';
import { useTempStore } from '../helpers/temp.js';

const tmp = useTempStore(() => new Date('2026-10-19T12:00:00Z'));

const raw = (postingId: string, overrides: Partial<RawJob> = {}): RawJob => ({
  postingId, title: `Job ${postingId}`, company: 'Acme', location: 'Denver, CO',
  workplaceType: 'hybrid', url: `https://www.linkedin.com/jobs/view/${postingId}/`,
  postedText: '2 days ago', postedAt: '2026-10-17T12:00:00.000Z',
  ...overrides,
});

describe('job records', () => {
  it('creates a record with a job_ id and status new', () => {
    const { job, created } = tmp.store.upsertJob(raw('4001001'));
    expect(created).toBe(true);
    expect(job.id.startsWith('job_')).toBe(true);
    expect(job.status).toBe('new');
    expect(job.firstSeenAt).toBe('2026-10-19T12:00:00.000Z');
    expect(job.lastSeenAt).toBe('2026-10-19T12:00:00.000Z');
  });

  it('deduplicates on postingId and preserves status, notes, and firstSeenAt', () => {
    const first = tmp.store.upsertJob(raw('4001001', { title: 'Old title' }));
    tmp.store.setJobStatus(first.job.id, 'applied', 'referred by Dana');
    const second = tmp.store.upsertJob(raw('4001001', { title: 'New title', workplaceType: 'on_site' }));
    expect(second.created).toBe(false);
    expect(second.job.id).toBe(first.job.id);
    expect(second.job.title).toBe('New title');
    expect(second.job.workplaceType).toBe('on_site');
    expect(second.job.status).toBe('applied');
    expect(second.job.notes).toBe('referred by Dana');
    expect(second.job.firstSeenAt).toBe('2026-10-19T12:00:00.000Z');
    expect(tmp.store.listJobs()).toHaveLength(1);
  });

  it('rejects a blank posting id', () => {
    expect(() => tmp.store.upsertJob(raw('   '))).toThrow(/postingId is required/i);
  });

  it('lists newest first and filters by status and company', () => {
    tmp.store.upsertJob(raw('1', { postedAt: '2026-10-01T00:00:00.000Z', company: 'Acme' }));
    tmp.store.upsertJob(raw('2', { postedAt: '2026-10-18T00:00:00.000Z', company: 'Globex' }));
    tmp.store.upsertJob(raw('3', { postedAt: null, company: 'Acme' }));
    const applied = tmp.store.listJobs().find((job) => job.company === 'Globex');
    if (applied) tmp.store.setJobStatus(applied.id, 'applied');

    expect(tmp.store.listJobs().map((job) => job.postingId)).toEqual(['2', '1', '3']);
    expect(tmp.store.listJobs({ status: 'applied' }).map((job) => job.postingId)).toEqual(['2']);
    expect(tmp.store.listJobs({ company: 'Acme' }).map((job) => job.postingId)).toEqual(['1', '3']);
    expect(tmp.store.listJobs({ limit: 1 }).map((job) => job.postingId)).toEqual(['2']);
  });

  it('reports an unknown job id and an unknown status target', () => {
    expect(() => tmp.store.getJob('job_nope')).toThrow(/No job/);
    expect(() => tmp.store.setJobStatus('job_nope', 'applied')).toThrow(/No job/);
  });

  it('moves a job through the interview pipeline stages', () => {
    const { job } = tmp.store.upsertJob(raw('4001001'));
    for (const status of ['applied', 'phone_screen', 'onsite', 'offer'] as const) {
      expect(tmp.store.setJobStatus(job.id, status).status).toBe(status);
    }
    expect(tmp.store.listJobs({ status: 'offer' }).map((j) => j.id)).toEqual([job.id]);
  });

  it('allows moving a job to rejected from any stage', () => {
    const { job } = tmp.store.upsertJob(raw('4001001'));
    tmp.store.setJobStatus(job.id, 'onsite');
    expect(tmp.store.setJobStatus(job.id, 'rejected').status).toBe('rejected');
  });
});

describe('addJobForCampaign', () => {
  it('creates a job from the campaign\'s own fields when none exists yet', () => {
    // createCampaign with appliedAt already backs itself with a job (see
    // campaigns.test.ts); addJobForCampaign only needs to create one for a
    // campaign that has none — the not-applied-to case below.
    const notApplied = tmp.store.createCampaign({ company: 'Globex', roleTitle: 'SWE', jobDescription: 'y' });
    const { job, created } = tmp.store.addJobForCampaign(notApplied.id);
    expect(created).toBe(true);
    expect(job.campaignId).toBe(notApplied.id);
    expect(job.company).toBe('Globex');
    expect(job.title).toBe('SWE');
    expect(job.status).toBe('campaign_started');
  });

  it('records a campaign_started history entry for a campaign without appliedAt', () => {
    const campaign = tmp.store.createCampaign({ company: 'Globex', roleTitle: 'SWE', jobDescription: 'y' });
    const { job } = tmp.store.addJobForCampaign(campaign.id);
    expect(job.history).toEqual([{ status: 'campaign_started', at: '2026-10-19T12:00:00.000Z' }]);
  });

  it('is a no-op for a campaign createCampaign already backed with a job (appliedAt was set)', () => {
    const applied = tmp.store.createCampaign({ company: 'Michetti', roleTitle: 'Junior Developer', jobDescription: 'x', appliedAt: '2026-10-21' });
    const { job, created } = tmp.store.addJobForCampaign(applied.id);
    expect(created).toBe(false);
    expect(job.campaignId).toBe(applied.id);
    expect(job.company).toBe('Michetti');
    expect(job.title).toBe('Junior Developer');
    expect(job.status).toBe('applied');
  });

  it('accepts overrides for title, location, workplaceType, url, and postedAt', () => {
    const campaign = tmp.store.createCampaign({ company: 'Michetti', roleTitle: 'Junior Developer', jobDescription: 'x' });
    const { job } = tmp.store.addJobForCampaign(campaign.id, {
      title: 'Junior Dev (confirmed)', location: 'Edmonton, AB', workplaceType: 'on_site',
      url: 'https://example.com/posting', postedAt: '2026-10-15T00:00:00.000Z',
    });
    expect(job).toMatchObject({
      title: 'Junior Dev (confirmed)', location: 'Edmonton, AB', workplaceType: 'on_site',
      url: 'https://example.com/posting', postedAt: '2026-10-15T00:00:00.000Z',
    });
  });

  it('is idempotent: a second call returns the same job instead of creating a duplicate', () => {
    const campaign = tmp.store.createCampaign({ company: 'Michetti', roleTitle: 'Junior Developer', jobDescription: 'x' });
    const first = tmp.store.addJobForCampaign(campaign.id);
    tmp.store.setJobStatus(first.job.id, 'onsite');
    const second = tmp.store.addJobForCampaign(campaign.id);
    expect(second.created).toBe(false);
    expect(second.job.id).toBe(first.job.id);
    expect(second.job.status).toBe('onsite');
    expect(tmp.store.listJobs({}).filter((j) => j.campaignId === campaign.id)).toHaveLength(1);
  });

  it('reports an unknown campaign id', () => {
    expect(() => tmp.store.addJobForCampaign('cmp_missing')).toThrowError(/No campaign/);
  });
});

describe('addAppliedJob', () => {
  it('creates an applied job with no campaign from company and title alone', () => {
    const job = tmp.store.addAppliedJob({ company: 'Michetti', title: 'Junior Developer' });
    expect(job.id.startsWith('job_')).toBe(true);
    expect(job.company).toBe('Michetti');
    expect(job.title).toBe('Junior Developer');
    expect(job.status).toBe('applied');
    expect(job.campaignId).toBeUndefined();
    expect(job.postedAt).toBe('2026-10-19T12:00:00.000Z');
  });

  it('accepts overrides for location, workplaceType, url, postedAt, and note', () => {
    const job = tmp.store.addAppliedJob({
      company: 'Michetti', title: 'Junior Developer', location: 'Edmonton, AB', workplaceType: 'on_site',
      url: 'https://example.com/posting', postedAt: '2026-10-15T00:00:00.000Z', note: 'applied through referral',
    });
    expect(job).toMatchObject({
      location: 'Edmonton, AB', workplaceType: 'on_site', url: 'https://example.com/posting',
      postedAt: '2026-10-15T00:00:00.000Z', notes: 'applied through referral',
    });
  });

  it('creates a separate job record on each call, with no dedup key', () => {
    tmp.store.addAppliedJob({ company: 'Michetti', title: 'Junior Developer' });
    tmp.store.addAppliedJob({ company: 'Michetti', title: 'Junior Developer' });
    expect(tmp.store.listJobs({ company: 'Michetti' })).toHaveLength(2);
  });

  it('rejects a blank company or title', () => {
    expect(() => tmp.store.addAppliedJob({ company: ' ', title: 'x' })).toThrowError(/company is required/);
    expect(() => tmp.store.addAppliedJob({ company: 'Acme', title: '  ' })).toThrowError(/title is required/);
  });
});

describe('addCampaignForJob', () => {
  it('creates and links a campaign from the job\'s own fields', () => {
    const job = tmp.store.addAppliedJob({ company: 'Michetti', title: 'Junior Developer', postedAt: '2026-10-21T00:00:00.000Z' });
    const campaign = tmp.store.addCampaignForJob(job.id);
    expect(campaign.company).toBe('Michetti');
    expect(campaign.roleTitle).toBe('Junior Developer');
    // Applied when the job was recorded as applied, not when the posting went up (postedAt).
    expect(campaign.appliedAt).toBe(tmp.store.getJob(job.id).history?.[0]?.at);
    expect(campaign.appliedAt).not.toBe('2026-10-21T00:00:00.000Z');
    expect(campaign.status).toBe('active');
    expect(tmp.store.getJob(job.id).campaignId).toBe(campaign.id);
  });

  it('accepts overrides for company, roleTitle, and appliedAt', () => {
    const job = tmp.store.addAppliedJob({ company: 'Michetti', title: 'Junior Developer' });
    const campaign = tmp.store.addCampaignForJob(job.id, { company: 'Michetti Inc.', roleTitle: 'Developer II', appliedAt: '2026-10-01T00:00:00.000Z' });
    expect(campaign).toMatchObject({ company: 'Michetti Inc.', roleTitle: 'Developer II', appliedAt: '2026-10-01T00:00:00.000Z' });
  });

  it('is idempotent: a second call returns the same campaign', () => {
    const job = tmp.store.addAppliedJob({ company: 'Michetti', title: 'Junior Developer' });
    const first = tmp.store.addCampaignForJob(job.id);
    const second = tmp.store.addCampaignForJob(job.id);
    expect(second).toBe(first);
    expect(tmp.store.listCampaigns()).toHaveLength(1);
  });

  it('reports an unknown job id', () => {
    expect(() => tmp.store.addCampaignForJob('job_missing')).toThrowError(/No job/);
  });

  it('addCampaignForJob on a new job without appliedAt sets campaign_started', () => {
    const { job } = tmp.store.upsertJob(raw('5001001'));
    const campaign = tmp.store.addCampaignForJob(job.id);
    expect(campaign.appliedAt).toBeUndefined();
    const after = tmp.store.getJob(job.id);
    expect(after.status).toBe('campaign_started');
    expect(after.history).toEqual([{ status: 'campaign_started', at: '2026-10-19T12:00:00.000Z' }]);
  });

  it('addCampaignForJob on a new job with an explicit appliedAt leaves the job new', () => {
    const { job } = tmp.store.upsertJob(raw('5001002'));
    tmp.store.addCampaignForJob(job.id, { appliedAt: '2026-10-01T00:00:00.000Z' });
    expect(tmp.store.getJob(job.id).status).toBe('new');
  });

  it('addCampaignForJob on an applied job leaves status applied', () => {
    const job = tmp.store.addAppliedJob({ company: 'Michetti', title: 'Junior Developer' });
    tmp.store.addCampaignForJob(job.id);
    expect(tmp.store.getJob(job.id).status).toBe('applied');
  });
});

describe('clearing and restoring jobs', () => {
  const appliedAt = (stage: 'applied' | 'onsite') => {
    const job = tmp.store.addAppliedJob({ company: 'Acme', title: 'Engineer' });
    if (stage !== 'applied') tmp.store.setJobStatus(job.id, stage);
    return job.id;
  };

  it('records the stage a job was cleared from', () => {
    const id = appliedAt('onsite');
    const cleared = tmp.store.setJobStatus(id, 'skipped');
    expect(cleared.previousStatus).toBe('onsite');
  });

  it('restores a cleared job to its previous stage', () => {
    const id = appliedAt('onsite');
    tmp.store.setJobStatus(id, 'skipped');
    const restored = tmp.store.restoreJob(id);
    expect(restored.status).toBe('onsite');
    expect(restored.previousStatus).toBeUndefined();
  });

  it('restores to applied when no previous stage was recorded', () => {
    const { job } = tmp.store.upsertJob(raw('5001'));
    tmp.store.update((doc) => { doc.jobs.find((j) => j.id === job.id)!.status = 'skipped'; });
    expect(tmp.store.restoreJob(job.id).status).toBe('applied');
  });

  it('restores a job rejected before previousStatus existed to its last live stage from history', () => {
    const id = appliedAt('onsite');
    tmp.store.setJobStatus(id, 'rejected');
    tmp.store.update((doc) => { delete doc.jobs.find((j) => j.id === id)!.previousStatus; });
    expect(tmp.store.restoreJob(id).status).toBe('onsite');
  });

  it('caps a job history at 200 entries and keeps the first', () => {
    const { job } = tmp.store.upsertJob(raw('5002'));
    const first = tmp.store.getJob(job.id).history?.[0];
    for (let i = 0; i < 150; i += 1) {
      tmp.store.setJobStatus(job.id, 'skipped');
      tmp.store.restoreJob(job.id);
      tmp.store.setJobStatus(job.id, 'rejected');
      tmp.store.restoreJob(job.id);
    }
    const h = tmp.store.getJob(job.id).history ?? [];
    expect(h.length).toBeLessThanOrEqual(200);
    if (first) expect(h[0]).toEqual(first);
  });

  it('keeps the original previous stage when an already cleared job is cleared again', () => {
    const id = appliedAt('onsite');
    tmp.store.setJobStatus(id, 'skipped');
    expect(tmp.store.setJobStatus(id, 'skipped').previousStatus).toBe('onsite');
  });

  it('forgets the previous stage once the job moves out of cleared', () => {
    const id = appliedAt('applied');
    tmp.store.setJobStatus(id, 'skipped');
    expect(tmp.store.setJobStatus(id, 'offer').previousStatus).toBeUndefined();
  });

  it('reports an unknown job id on restore', () => {
    expect(() => tmp.store.restoreJob('job_missing')).toThrowError(/No job/);
  });

  it('refuses to restore a job that is not cleared', () => {
    const id = appliedAt('onsite');
    expect(() => tmp.store.restoreJob(id)).toThrowError(/not cleared/);
    expect(tmp.store.getJob(id).status).toBe('onsite');
  });

  it('restores a posting skipped from new back to new', () => {
    const { job } = tmp.store.upsertJob(raw('6001'));
    tmp.store.setJobStatus(job.id, 'skipped');
    expect(tmp.store.restoreJob(job.id).status).toBe('new');
  });
});

describe('job history and interviews', () => {
  it('records when a job entered each stage', () => {
    const job = tmp.store.addAppliedJob({ company: 'Acme', title: 'Engineer' });
    tmp.store.setJobStatus(job.id, 'phone_screen');
    expect(tmp.store.getJob(job.id).history).toEqual([
      { status: 'applied', at: '2026-10-19T12:00:00.000Z' },
      { status: 'phone_screen', at: '2026-10-19T12:00:00.000Z' },
    ]);
  });

  it('does not log a stage change that changes nothing', () => {
    const job = tmp.store.addAppliedJob({ company: 'Acme', title: 'Engineer' });
    tmp.store.setJobStatus(job.id, 'applied');
    expect(tmp.store.getJob(job.id).history).toHaveLength(1);
  });

  it('sets and clears an interview time', () => {
    const job = tmp.store.addAppliedJob({ company: 'Acme', title: 'Engineer' });
    expect(tmp.store.setJobInterview(job.id, '2026-10-22T20:00:00.000Z').interviewAt).toBe('2026-10-22T20:00:00.000Z');
    expect(tmp.store.setJobInterview(job.id, null).interviewAt).toBeUndefined();
  });

  it('rejects an interview time that is not a date', () => {
    const job = tmp.store.addAppliedJob({ company: 'Acme', title: 'Engineer' });
    expect(() => tmp.store.setJobInterview(job.id, 'soon')).toThrowError(/valid date/);
  });

  it('records the applied stage for jobs created through a campaign with an applied date', () => {
    const campaign = tmp.store.createCampaign({ company: 'Acme', roleTitle: 'Engineer', jobDescription: '', appliedAt: '2026-10-19T00:00:00.000Z' });
    const viaCreate = tmp.store.listJobs().find((j) => j.campaignId === campaign.id);
    expect(viaCreate?.history).toEqual([{ status: 'applied', at: '2026-10-19T12:00:00.000Z' }]);
    const second = tmp.store.createCampaign({ company: 'Globex', roleTitle: 'Dev', jobDescription: '' });
    tmp.store.update((doc) => { doc.campaigns.find((c) => c.id === second.id)!.appliedAt = '2026-10-19T00:00:00.000Z'; });
    const { job } = tmp.store.addJobForCampaign(second.id);
    expect(job.history).toEqual([{ status: 'applied', at: '2026-10-19T12:00:00.000Z' }]);
  });
});

describe('upsertDiscoveredJob', () => {
  it('creates a new job with a discovered: posting id', () => {
    const { job, created } = tmp.store.upsertDiscoveredJob({ source: 'indeed', title: 'IT Admin', company: 'Acme', location: 'Edmonton, AB' });
    expect(created).toBe(true);
    expect(job.status).toBe('new');
    expect(job.postingId.startsWith('discovered:')).toBe(true);
    expect(job.id.startsWith('job_')).toBe(true);
    expect(job.workplaceType).toBe('unknown');
  });

  it('matches the same job from another source by normalized company, title, and first location token', () => {
    const first = tmp.store.upsertDiscoveredJob({ source: 'indeed', title: 'Senior IT Admin ', company: 'Acme Corp.', location: 'Edmonton, AB' });
    const second = tmp.store.upsertDiscoveredJob({ source: 'hiringcafe', title: 'senior it admin', company: 'acme corp', location: 'Edmonton, Alberta' });
    expect(second.created).toBe(false);
    expect(second.job.id).toBe(first.job.id);
    expect(tmp.store.listJobs()).toHaveLength(1);
  });

  it('does not match the same role in a different city', () => {
    tmp.store.upsertDiscoveredJob({ source: 'indeed', title: 'IT Admin', company: 'Acme', location: 'Edmonton, AB' });
    const other = tmp.store.upsertDiscoveredJob({ source: 'indeed', title: 'IT Admin', company: 'Acme', location: 'Calgary, AB' });
    expect(other.created).toBe(true);
    expect(tmp.store.listJobs()).toHaveLength(2);
  });

  it('matches on the same url even when the title text differs', () => {
    const first = tmp.store.upsertDiscoveredJob({ source: 'indeed', title: 'IT Admin', company: 'Acme', url: 'https://ca.indeed.com/viewjob?jk=abc123' });
    const second = tmp.store.upsertDiscoveredJob({ source: 'other', title: 'Systems Administrator II', company: 'Acme Inc', url: 'https://ca.indeed.com/viewjob?jk=abc123' });
    expect(second.created).toBe(false);
    expect(second.job.id).toBe(first.job.id);
  });

  it('keeps the status and history of an applied job when it is rediscovered', () => {
    const applied = tmp.store.addAppliedJob({ company: 'Acme', title: 'IT Admin', location: 'Edmonton, AB' });
    const again = tmp.store.upsertDiscoveredJob({ source: 'indeed', title: 'IT Admin', company: 'Acme', location: 'Edmonton' });
    expect(again.created).toBe(false);
    expect(again.job.id).toBe(applied.id);
    expect(again.job.status).toBe('applied');
    expect(again.job.history).toEqual(applied.history);
  });

  it('matches a job already stored from a LinkedIn search', () => {
    const found = tmp.store.upsertJob(raw('4001001', { title: 'Product Manager', company: 'Acme', location: 'Denver, CO' }));
    const again = tmp.store.upsertDiscoveredJob({ source: 'hiringcafe', title: 'Product Manager', company: 'ACME', location: 'Denver, Colorado' });
    expect(again.created).toBe(false);
    expect(again.job.id).toBe(found.job.id);
  });

  it('rejects an empty company or title', () => {
    expect(() => tmp.store.upsertDiscoveredJob({ source: 'indeed', title: 'IT Admin', company: '  ' })).toThrowError(/company is required/);
    expect(() => tmp.store.upsertDiscoveredJob({ source: 'indeed', title: '', company: 'Acme' })).toThrowError(/title is required/);
  });

  it('keeps different query ids apart so distinct postings do not merge', () => {
    const a = tmp.store.upsertDiscoveredJob({ source: 'indeed', title: 'IT Admin', company: 'Acme', location: 'Edmonton', url: 'https://ca.indeed.com/viewjob?jk=abc123' });
    const b = tmp.store.upsertDiscoveredJob({ source: 'indeed', title: 'Help Desk', company: 'Globex', location: 'Calgary', url: 'https://ca.indeed.com/viewjob?jk=zzz999' });
    expect(b.created).toBe(true);
    expect(b.job.id).not.toBe(a.job.id);
    const c = tmp.store.upsertDiscoveredJob({ source: 'other', title: 'Ops', company: 'Initech', url: 'https://boards.example.com/jobs?gh_jid=1' });
    const d = tmp.store.upsertDiscoveredJob({ source: 'other', title: 'QA Lead', company: 'Hooli', url: 'https://boards.example.com/jobs?gh_jid=2' });
    expect(d.created).toBe(true);
    expect(d.job.id).not.toBe(c.job.id);
  });

  it('ignores tracking params and param order when comparing urls', () => {
    const a = tmp.store.upsertDiscoveredJob({ source: 'indeed', title: 'IT Admin', company: 'Acme', url: 'https://ca.indeed.com/viewjob?jk=abc123&utm_source=x' });
    const b = tmp.store.upsertDiscoveredJob({ source: 'other', title: 'Totally different', company: 'Other Co', url: 'https://www.ca.indeed.com/viewjob/?vjk=q1&jk=abc123&fbclid=z' });
    expect(b.created).toBe(false);
    expect(b.job.id).toBe(a.job.id);
  });

  it('matches when the location is omitted on rediscovery', () => {
    const first = tmp.store.upsertDiscoveredJob({ source: 'indeed', title: 'IT Admin', company: 'Acme', location: 'Edmonton, AB' });
    const again = tmp.store.upsertDiscoveredJob({ source: 'hiringcafe', title: 'IT Admin', company: 'Acme' });
    expect(again.created).toBe(false);
    expect(again.job.id).toBe(first.job.id);
  });

  it('matches when the location is added on a later save', () => {
    const first = tmp.store.upsertDiscoveredJob({ source: 'hiringcafe', title: 'IT Admin', company: 'Acme' });
    const again = tmp.store.upsertDiscoveredJob({ source: 'indeed', title: 'IT Admin', company: 'Acme', location: 'Edmonton, AB' });
    expect(again.created).toBe(false);
    expect(again.job.id).toBe(first.job.id);
    expect(again.job.location).toBe('Edmonton, AB');
  });

  it('does not guess when a blank-location rediscovery fits several cities', () => {
    tmp.store.upsertDiscoveredJob({ source: 'indeed', title: 'IT Admin', company: 'Acme', location: 'Edmonton, AB' });
    tmp.store.upsertDiscoveredJob({ source: 'indeed', title: 'IT Admin', company: 'Acme', location: 'Calgary, AB' });
    const blank = tmp.store.upsertDiscoveredJob({ source: 'hiringcafe', title: 'IT Admin', company: 'Acme' });
    expect(blank.created).toBe(true);
    expect(tmp.store.listJobs()).toHaveLength(3);
  });

  it('fills empty fields on rediscovery but never overwrites or touches status', () => {
    const first = tmp.store.upsertDiscoveredJob({ source: 'hiringcafe', title: 'IT Admin', company: 'Acme', location: 'Edmonton' });
    tmp.store.setJobStatus(first.job.id, 'applied', 'my note');
    const again = tmp.store.upsertDiscoveredJob({ source: 'indeed', title: 'IT Admin', company: 'Acme', location: 'Edmonton', url: 'https://ca.indeed.com/viewjob?jk=a1', workplaceType: 'hybrid' });
    expect(again.created).toBe(false);
    expect(again.job.url).toBe('https://ca.indeed.com/viewjob?jk=a1');
    expect(again.job.workplaceType).toBe('hybrid');
    expect(again.job.status).toBe('applied');
    expect(again.job.notes).toBe('my note');
    const third = tmp.store.upsertDiscoveredJob({ source: 'other', title: 'IT Admin', company: 'Acme', location: 'Edmonton', url: 'https://other.example.com/x', workplaceType: 'remote' });
    expect(third.job.url).toBe('https://ca.indeed.com/viewjob?jk=a1');
    expect(third.job.workplaceType).toBe('hybrid');
  });

  it('adopts a discovered job when search_jobs later returns it, keeping status and notes', () => {
    const found = tmp.store.upsertDiscoveredJob({ source: 'indeed', title: 'Product Manager', company: 'Acme Corp.', location: 'Denver, CO' });
    tmp.store.setJobStatus(found.job.id, 'applied', 'mine');
    const searched = tmp.store.upsertJob(raw('4001001', { title: 'Product Manager', company: 'Acme Corp', location: 'Denver, Colorado' }));
    expect(searched.created).toBe(false);
    expect(searched.job.id).toBe(found.job.id);
    expect(searched.job.postingId).toBe('4001001');
    expect(searched.job.status).toBe('applied');
    expect(searched.job.notes).toBe('mine');
    expect(tmp.store.listJobs()).toHaveLength(1);
    expect(tmp.store.upsertJob(raw('4001001')).job.id).toBe(found.job.id);
  });

  it('adopts a discovered job by url when search_jobs later returns it', () => {
    const found = tmp.store.upsertDiscoveredJob({ source: 'other', title: 'Whatever', company: 'Elsewhere', url: 'https://www.linkedin.com/jobs/view/4001002' });
    const searched = tmp.store.upsertJob(raw('4001002'));
    expect(searched.created).toBe(false);
    expect(searched.job.id).toBe(found.job.id);
  });

  it('does not adopt another LinkedIn-search job with the same company and title', () => {
    tmp.store.upsertJob(raw('4001001', { title: 'Same', company: 'Acme', location: 'Denver, CO' }));
    const second = tmp.store.upsertJob(raw('4001002', { title: 'Same', company: 'Acme', location: 'Denver, CO' }));
    expect(second.created).toBe(true);
  });

  it('search-then-discovery resolves to the searched job', () => {
    const searched = tmp.store.upsertJob(raw('4001001', { title: 'Product Manager', company: 'Acme', location: 'Denver, CO' }));
    const found = tmp.store.upsertDiscoveredJob({ source: 'hiringcafe', title: 'Product Manager', company: 'Acme', location: 'Denver' });
    expect(found.created).toBe(false);
    expect(found.job.id).toBe(searched.job.id);
    expect(found.job.postingId).toBe('4001001');
  });
});

describe('recordSubmission', () => {
  it('from new: marks the job applied and does not create a campaign', () => {
    const { job } = tmp.store.upsertJob(raw('5001'));
    tmp.store.setJobDescription(job.id, 'Posting text');
    const result = tmp.store.recordSubmission(job.id);
    expect(result.alreadyRecorded).toBe(false);
    expect(result.job.status).toBe('applied');
    expect(result.job.campaignId).toBeUndefined();
    expect(result.campaign).toBeUndefined();
    expect(result.job.history).toEqual([{ status: 'applied', at: '2026-10-19T12:00:00.000Z' }]);
    expect(tmp.store.listCampaigns()).toHaveLength(0);
  });

  it('from campaign_started: reuses the campaign and sets appliedAt', () => {
    const { job } = tmp.store.upsertJob(raw('5002'));
    const started = tmp.store.addCampaignForJob(job.id);
    tmp.store.setJobDescription(job.id, 'Posting text');
    expect(started.appliedAt).toBeUndefined();
    const result = tmp.store.recordSubmission(job.id);
    expect(result.alreadyRecorded).toBe(false);
    expect(result.campaign?.id).toBe(started.id);
    expect(result.campaign?.appliedAt).toBe('2026-10-19T12:00:00.000Z');
    expect(result.job.status).toBe('applied');
    expect(result.job.history?.map((entry) => entry.status)).toEqual(['campaign_started', 'applied']);
    expect(tmp.store.listCampaigns()).toHaveLength(1);
  });

  it('is idempotent: a second call changes nothing and creates no campaign', () => {
    const { job } = tmp.store.upsertJob(raw('5003'));
    tmp.store.setJobDescription(job.id, 'Posting text');
    const first = tmp.store.recordSubmission(job.id);
    const second = tmp.store.recordSubmission(job.id, { appliedAt: '2026-01-01' });
    expect(second.alreadyRecorded).toBe(true);
    expect(second.campaign).toBeUndefined();
    expect(first.campaign).toBeUndefined();
    expect(second.job.history).toHaveLength(1);
    expect(tmp.store.listCampaigns()).toHaveLength(0);
    expect(tmp.store.listJobs()).toHaveLength(1);
  });

  it.each(['applied', 'phone_screen', 'onsite', 'offer', 'rejected'] as const)('leaves a %s job unchanged', (status) => {
    const { job } = tmp.store.upsertJob(raw(`5-${status}`));
    tmp.store.setJobDescription(job.id, 'Posting text');
    tmp.store.setJobStatus(job.id, status);
    const result = tmp.store.recordSubmission(job.id);
    expect(result.alreadyRecorded).toBe(true);
    expect(result.job.status).toBe(status);
    expect(result.job.history).toHaveLength(1);
    expect(result.campaign).toBeUndefined();
    expect(tmp.store.listCampaigns()).toHaveLength(0);
  });

  it('treats a legacy already-applied job with no description as alreadyRecorded (idempotent)', () => {
    const job = tmp.store.addAppliedJob({ company: 'Acme', title: 'Legacy' }); // no description
    const result = tmp.store.recordSubmission(job.id);
    expect(result.alreadyRecorded).toBe(true);
    expect(result.job.status).toBe('applied');
    expect(result.campaign).toBeUndefined();
  });

  it('does not backfill a campaign for an already-applied job with no campaign', () => {
    const job = tmp.store.addAppliedJob({ company: 'Acme', title: 'Dev' });
    tmp.store.setJobDescription(job.id, 'Posting text');
    const result = tmp.store.recordSubmission(job.id);
    expect(result.alreadyRecorded).toBe(true);
    expect(result.campaign).toBeUndefined();
    expect(tmp.store.listCampaigns()).toHaveLength(0);
  });

  it('refuses a skipped job and changes nothing', () => {
    const { job } = tmp.store.upsertJob(raw('5004'));
    tmp.store.setJobStatus(job.id, 'skipped');
    expect(() => tmp.store.recordSubmission(job.id)).toThrowError(expect.objectContaining({ code: 'INVALID_INPUT', remedy: expect.stringMatching(/restore/i) }));
    expect(tmp.store.getJob(job.id).status).toBe('skipped');
    expect(tmp.store.listCampaigns()).toHaveLength(0);
  });

  it('refuses a job with no saved description and does not mark it applied (gives agent-facing remedy)', () => {
    const { job } = tmp.store.upsertJob(raw('5010'));
    try {
      tmp.store.recordSubmission(job.id);
      throw new Error('expected INVALID_INPUT');
    } catch (e: any) {
      expect(e.code).toBe('INVALID_INPUT');
      expect(String(e.message)).toMatch(/description/i);
      expect(String(e.remedy)).toMatch(/save_job_description/);
      expect(String(e.remedy)).toMatch(/https:\/\/www\.linkedin\.com\/jobs\/view\/5010/);
      expect(String(e.remedy)).not.toMatch(/paste/i);
    }
    expect(tmp.store.getJob(job.id).status).toBe('new');
    expect(tmp.store.listCampaigns()).toHaveLength(0);
  });

  it('refuses a job with no description and no url with an agent-facing remedy', () => {
    const nod = tmp.store.upsertDiscoveredJob({ source: 'other', title: 'NoUrl', company: 'Acme' });
    expect(nod.job.url).toBe('');
    try {
      tmp.store.recordSubmission(nod.job.id);
      throw new Error('expected INVALID_INPUT');
    } catch (e: any) {
      expect(e.code).toBe('INVALID_INPUT');
      expect(String(e.remedy)).toMatch(/save_job_description/);
      expect(String(e.remedy)).not.toMatch(/paste/i);
    }
    expect(tmp.store.getJob(nod.job.id).status).toBe('new');
  });

  it('throws NOT_FOUND for an unknown job', () => {
    expect(() => tmp.store.recordSubmission('job_missing')).toThrowError(expect.objectContaining({ code: 'NOT_FOUND' }));
  });

  it('normalizes an explicit appliedAt on an existing campaign', () => {
    const { job } = tmp.store.upsertJob(raw('5005'));
    tmp.store.setJobDescription(job.id, 'Posting text');
    const started = tmp.store.addCampaignForJob(job.id);
    const result = tmp.store.recordSubmission(job.id, { appliedAt: '2026-10-01' });
    expect(result.campaign?.id).toBe(started.id);
    expect(result.campaign?.appliedAt).toBe('2026-10-01T00:00:00.000Z');
  });

  it('rejects a non-date appliedAt without changing the job', () => {
    const { job } = tmp.store.upsertJob(raw('5006'));
    tmp.store.setJobDescription(job.id, 'Posting text');
    expect(() => tmp.store.recordSubmission(job.id, { appliedAt: 'yesterday-ish' })).toThrowError(expect.objectContaining({ code: 'INVALID_INPUT' }));
    expect(tmp.store.getJob(job.id).status).toBe('new');
    expect(tmp.store.listCampaigns()).toHaveLength(0);
  });
});

describe('job description', () => {
  it('is saved with a discovered job and fills a gap on a repeat, never overwriting', () => {
    const first = tmp.store.upsertDiscoveredJob({ source: 'indeed', title: 'IT Support', company: 'Acme', location: 'Edmonton', description: '  Reset passwords.  ' });
    expect(first.job.description).toBe('Reset passwords.');
    const again = tmp.store.upsertDiscoveredJob({ source: 'indeed', title: 'IT Support', company: 'Acme', location: 'Edmonton', description: 'Something else' });
    expect(again.created).toBe(false);
    expect(again.job.description).toBe('Reset passwords.');
  });

  it('fills a stored job that had none, and can be replaced or removed', () => {
    const { job } = tmp.store.upsertDiscoveredJob({ source: 'other', title: 'Dev', company: 'Acme' });
    expect(job.description).toBeUndefined();
    expect(tmp.store.upsertDiscoveredJob({ source: 'other', title: 'Dev', company: 'Acme', description: 'Build things.' }).job.description).toBe('Build things.');
    expect(tmp.store.setJobDescription(job.id, 'New text').description).toBe('New text');
    expect(tmp.store.setJobDescription(job.id, '  ').description).toBeUndefined();
  });
});

