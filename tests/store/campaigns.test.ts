import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';

let dir: string;
let store: Store;
const NOW = new Date('2026-10-19T12:00:00.000Z');

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => NOW });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('Store campaigns', () => {
  it('creates an active campaign with an id and timestamp, persisted to disk', () => {
    const campaign = store.createCampaign({
      company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build things.',
    });
    expect(campaign.id.startsWith('cmp_')).toBe(true);
    expect(campaign.status).toBe('active');
    expect(campaign.createdAt).toBe(NOW.toISOString());
    expect(new StateFile(path.join(dir, 'state.json')).doc().campaigns).toHaveLength(1);
  });

  it('archives and unarchives without touching status, idempotently', () => {
    const c = store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'a' });
    store.updateCampaign(c.id, { status: 'paused' });
    expect(store.archiveCampaign(c.id).archivedAt).toBe(NOW.toISOString());
    expect(store.archiveCampaign(c.id).archivedAt).toBe(NOW.toISOString());
    expect(store.getCampaign(c.id).status).toBe('paused');
    const restored = store.unarchiveCampaign(c.id);
    expect(restored.archivedAt).toBeUndefined();
    expect(restored.status).toBe('paused');
    expect(() => store.archiveCampaign('cmp_nope')).toThrowError(/No campaign/);
  });

  it('rejects an empty company or role title', () => {
    expect(() => store.createCampaign({ company: ' ', roleTitle: 'x', jobDescription: 'y' }))
      .toThrowError(/company is required/);
    expect(() => store.createCampaign({ company: 'Acme', roleTitle: '', jobDescription: 'y' }))
      .toThrowError(/role title is required/);
  });

  it('gets, lists, and updates campaigns, throwing NOT_FOUND for unknown ids', () => {
    const a = store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'a' });
    store.createCampaign({ company: 'Globex', roleTitle: 'SRE', jobDescription: 'b' });
    expect(store.listCampaigns()).toHaveLength(2);
    expect(store.getCampaign(a.id).company).toBe('Acme');
    const paused = store.updateCampaign(a.id, { status: 'paused' });
    expect(paused.status).toBe('paused');
    expect(() => store.getCampaign('cmp_missing')).toThrowError(/No campaign/);
  });

  it('stores a company id only when it is a non-empty string', () => {
    const campaign = store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
    expect(store.updateCampaign(campaign.id, { companyId: ' 6035587 ' }).companyId).toBe('6035587');
    // Blank or null clears so the next search resolves the company again.
    expect(store.updateCampaign(campaign.id, { companyId: '   ' }).companyId).toBeUndefined();
    store.updateCampaign(campaign.id, { companyId: '6035587' });
    expect(store.updateCampaign(campaign.id, { companyId: null }).companyId).toBeUndefined();
  });

  it('adds a company URL through the update patch, trimmed and cleared by null or blank', () => {
    const campaign = store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
    expect(store.updateCampaign(campaign.id, { companyUrl: ' https://www.linkedin.com/company/acme/ ' }).companyUrl)
      .toBe('https://www.linkedin.com/company/acme/');
    expect(store.updateCampaign(campaign.id, { companyUrl: '   ' }).companyUrl).toBeUndefined();
    store.updateCampaign(campaign.id, { companyUrl: 'https://www.linkedin.com/company/acme/' });
    expect(store.updateCampaign(campaign.id, { companyUrl: null }).companyUrl).toBeUndefined();
  });

  it('creates backing job with applied status when appliedAt is set', () => {
    const campaign = store.createCampaign({ company: 'Planview', roleTitle: 'SWE', jobDescription: 'D.', appliedAt: '2026-10-26' });
    const job = store.listJobs({ status: 'applied' });
    expect(job).toHaveLength(1);
    expect(job[0].campaignId).toBe(campaign.id);
    expect(job[0].status).toBe('applied');
  });

  it('does not create backing job when appliedAt is missing', () => {
    store.createCampaign({ company: 'Planview', roleTitle: 'SWE', jobDescription: 'D.' });
    expect(store.listJobs()).toHaveLength(0);
  });

  it('addCampaignForJob links job to new campaign and is idempotent', () => {
    const job = store.upsertJob({ postingId: '123', title: 'SWE', company: 'Planview' });
    const campaign = store.addCampaignForJob(job.job.id);
    expect(campaign).not.toBeNull();
    expect(store.getCampaign(campaign!.id)).toBeDefined();
    expect(store.addCampaignForJob(job.job.id)).toBe(campaign);
  });
});
