import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import { createCampaign, getCampaign, listCampaigns, updateCampaign } from '../../src/tools/campaigns.js';

let dir: string;
let deps: Deps;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => new Date('2026-10-19T12:00:00Z') });
  deps = {
    store,
    browser: { ensure: async () => ({ valid: true }) } as never,
    config: {} as never,
    now: () => new Date('2026-10-19T12:00:00Z'),
    sleep: async () => undefined,
    random: () => 0.5,
  };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('campaign tools', () => {
  it('creates and retrieves a campaign with counts', async () => {
    const created = await createCampaign(deps, { company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
    expect(created.id.startsWith('cmp_')).toBe(true);
    const fetched = await getCampaign(deps, { campaignId: created.id });
    expect(fetched.campaign.company).toBe('Acme');
    expect(fetched.targetCounts).toEqual({ new: 0, requested: 0, connected: 0, not_reached_out: 0, messaged: 0, replied: 0, skipped: 0, unknown: 0, email_required: 0 });
  });

  it('lists and updates campaigns', async () => {
    const created = await createCampaign(deps, { company: 'Acme', roleTitle: 'SWE', jobDescription: 'x' });
    expect(await listCampaigns(deps, {})).toHaveLength(1);
    const updated = await updateCampaign(deps, { campaignId: created.id, status: 'paused' });
    expect(updated.status).toBe('paused');
  });

  it('clears companyId and companyUrl with null or an empty string', async () => {
    const created = await createCampaign(deps, { company: 'Acme', roleTitle: 'SWE', jobDescription: 'x', companyId: '123', companyUrl: 'https://www.linkedin.com/company/acme/' });
    expect((await updateCampaign(deps, { campaignId: created.id, companyId: null })).companyId).toBeUndefined();
    expect((await updateCampaign(deps, { campaignId: created.id, companyUrl: '' })).companyUrl).toBeUndefined();
  });
});

describe('create_campaign', () => {
  it('returns the existing campaign for the same company and role, ignoring case', async () => {
    const first = await createCampaign(deps, { company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
    const again = await createCampaign(deps, { company: ' ACME ', roleTitle: 'staff engineer', jobDescription: 'Other text.' });
    expect(first.existing).toBe(false);
    expect(again.existing).toBe(true);
    expect(again.id).toBe(first.id);
    expect(again.jobDescription).toBe('Build.');
    expect(deps.store.listCampaigns()).toHaveLength(1);
    expect(deps.store.raw().jobs).toHaveLength(1);
  });

  it('creates a different campaign for a different role, or when the earlier one is archived', async () => {
    const first = await createCampaign(deps, { company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'x' });
    const other = await createCampaign(deps, { company: 'Acme', roleTitle: 'Data Engineer', jobDescription: 'x' });
    expect(other.id).not.toBe(first.id);
    deps.store.archiveCampaign(first.id);
    const fresh = await createCampaign(deps, { company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'x' });
    expect(fresh.existing).toBe(false);
    expect(fresh.id).not.toBe(first.id);
  });

  it('always gives the campaign a job record: campaign_started, or applied with appliedAt', async () => {
    const started = await createCampaign(deps, { company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'x' });
    expect(started.job).toMatchObject({ campaignId: started.id, status: 'campaign_started' });
    const applied = await createCampaign(deps, { company: 'Globex', roleTitle: 'SRE', jobDescription: 'x', appliedAt: '2026-10-15' });
    expect(applied.job).toMatchObject({ campaignId: applied.id, status: 'applied' });
    expect(deps.store.raw().jobs).toHaveLength(2);
  });

  it('adds the missing job to an older campaign that has none, once', async () => {
    const legacy = deps.store.createCampaign({ company: 'Initech', roleTitle: 'Analyst', jobDescription: 'x' });
    expect(deps.store.raw().jobs).toHaveLength(0);
    const again = await createCampaign(deps, { company: 'Initech', roleTitle: 'Analyst', jobDescription: 'x' });
    expect(again).toMatchObject({ id: legacy.id, existing: true });
    await createCampaign(deps, { company: 'Initech', roleTitle: 'Analyst', jobDescription: 'x' });
    expect(deps.store.raw().jobs).toHaveLength(1);
  });
});
