import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SqliteStateStore } from '../../src/store/sqlite-state.js';
import { useTempStore } from '../helpers/temp.js';

const tmp = useTempStore(() => NOW);
const NOW = new Date('2026-10-19T12:00:00.000Z');

describe('Store campaigns', () => {
  it('creates an active campaign with an id and timestamp, persisted to disk', () => {
    const campaign = tmp.store.createCampaign({
      company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build things.',
    });
    expect(campaign.id.startsWith('cmp_')).toBe(true);
    expect(campaign.status).toBe('active');
    expect(campaign.createdAt).toBe(NOW.toISOString());
    expect(new SqliteStateStore(path.join(tmp.dir, 'state.db')).doc().campaigns).toHaveLength(1);
  });

  it('archives and unarchives without touching status, idempotently', () => {
    const c = tmp.store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'a' });
    tmp.store.updateCampaign(c.id, { status: 'paused' });
    expect(tmp.store.archiveCampaign(c.id).archivedAt).toBe(NOW.toISOString());
    expect(tmp.store.archiveCampaign(c.id).archivedAt).toBe(NOW.toISOString());
    expect(tmp.store.getCampaign(c.id).status).toBe('paused');
    const restored = tmp.store.unarchiveCampaign(c.id);
    expect(restored.archivedAt).toBeUndefined();
    expect(restored.status).toBe('paused');
    expect(() => tmp.store.archiveCampaign('cmp_nope')).toThrowError(/No campaign/);
  });

  it('rejects an empty company or role title', () => {
    expect(() => tmp.store.createCampaign({ company: ' ', roleTitle: 'x', jobDescription: 'y' }))
      .toThrowError(/company is required/);
    expect(() => tmp.store.createCampaign({ company: 'Acme', roleTitle: '', jobDescription: 'y' }))
      .toThrowError(/role title is required/);
  });

  it('gets, lists, and updates campaigns, throwing NOT_FOUND for unknown ids', () => {
    const a = tmp.store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'a' });
    tmp.store.createCampaign({ company: 'Globex', roleTitle: 'SRE', jobDescription: 'b' });
    expect(tmp.store.listCampaigns()).toHaveLength(2);
    expect(tmp.store.getCampaign(a.id).company).toBe('Acme');
    const paused = tmp.store.updateCampaign(a.id, { status: 'paused' });
    expect(paused.status).toBe('paused');
    expect(() => tmp.store.getCampaign('cmp_missing')).toThrowError(/No campaign/);
  });

  it('stores a company id only when it is a non-empty string', () => {
    const campaign = tmp.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
    expect(tmp.store.updateCampaign(campaign.id, { companyId: ' 6035587 ' }).companyId).toBe('6035587');
    // Blank or null clears so the next search resolves the company again.
    expect(tmp.store.updateCampaign(campaign.id, { companyId: '   ' }).companyId).toBeUndefined();
    tmp.store.updateCampaign(campaign.id, { companyId: '6035587' });
    expect(tmp.store.updateCampaign(campaign.id, { companyId: null }).companyId).toBeUndefined();
  });

  it('adds a company URL through the update patch, trimmed and cleared by null or blank', () => {
    const campaign = tmp.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
    expect(tmp.store.updateCampaign(campaign.id, { companyUrl: ' https://www.linkedin.com/company/acme/ ' }).companyUrl)
      .toBe('https://www.linkedin.com/company/acme/');
    expect(tmp.store.updateCampaign(campaign.id, { companyUrl: '   ' }).companyUrl).toBeUndefined();
    tmp.store.updateCampaign(campaign.id, { companyUrl: 'https://www.linkedin.com/company/acme/' });
    expect(tmp.store.updateCampaign(campaign.id, { companyUrl: null }).companyUrl).toBeUndefined();
  });

  it('creates backing job with applied status when appliedAt is set', () => {
    const campaign = tmp.store.createCampaign({ company: 'Planview', roleTitle: 'SWE', jobDescription: 'D.', appliedAt: '2026-10-26' });
    const job = tmp.store.listJobs({ status: 'applied' });
    expect(job).toHaveLength(1);
    expect(job[0].campaignId).toBe(campaign.id);
    expect(job[0].status).toBe('applied');
  });

  it('does not create backing job when appliedAt is missing', () => {
    tmp.store.createCampaign({ company: 'Planview', roleTitle: 'SWE', jobDescription: 'D.' });
    expect(tmp.store.listJobs()).toHaveLength(0);
  });

  it('addCampaignForJob links job to new campaign and is idempotent', () => {
    const job = tmp.store.upsertJob({ postingId: '123', title: 'SWE', company: 'Planview' });
    const campaign = tmp.store.addCampaignForJob(job.job.id);
    expect(campaign).not.toBeNull();
    expect(tmp.store.getCampaign(campaign!.id)).toBeDefined();
    expect(tmp.store.addCampaignForJob(job.job.id)).toBe(campaign);
  });
});
