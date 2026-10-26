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
    expect(fetched.targetCounts).toEqual({ new: 0, requested: 0, connected: 0, not_reached_out: 0, messaged: 0, replied: 0, skipped: 0, unknown: 0 });
  });

  it('lists and updates campaigns', async () => {
    const created = await createCampaign(deps, { company: 'Acme', roleTitle: 'SWE', jobDescription: 'x' });
    expect(await listCampaigns(deps, {})).toHaveLength(1);
    const updated = await updateCampaign(deps, { campaignId: created.id, status: 'paused' });
    expect(updated.status).toBe('paused');
  });
});
