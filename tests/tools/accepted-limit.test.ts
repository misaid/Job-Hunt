import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import { checkAcceptedConnections } from '../../src/tools/discovery.js';

let dir: string;
let deps: Deps;
let visited: string[][];
const NOW = new Date('2026-10-19T12:00:00Z');

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  visited = [];
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => NOW });
  deps = {
    store,
    browser: { checkRelationship: async (slugs: string[]) => { visited.push(slugs); return slugs.map((slug) => ({ slug, relationship: 'none', degree: 2 })); } } as never,
    config: {} as never, now: () => NOW, sleep: async () => undefined, random: () => 0.5,
  };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function seedPending(count: number) {
  const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Engineer', jobDescription: 'Build.' });
  for (let i = 0; i < count; i += 1) {
    const person = deps.store.upsertPerson({ profileSlug: `p${i}`, name: `P${i}`, headline: 'Engineer', company: 'Acme', profileUrl: `https://www.linkedin.com/in/p${i}/`, degree: 2 });
    deps.store.upsertTarget(campaign.id, person.id, 10, { functionRelevance: 0, persona: 0, personaKind: 'peer', degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 10 });
    deps.store.updateTargetStatus(campaign.id, person.id, 'requested');
    deps.store.appendInteraction({ type: 'invite_sent', personId: person.id, campaignId: campaign.id, at: new Date('2026-10-10T10:00:00Z') });
  }
  return campaign;
}

describe('check_accepted_connections bounds', () => {
  it('visits at most 20 profiles by default and says how many were left', async () => {
    seedPending(30);
    const result = await checkAcceptedConnections(deps, {});
    expect(visited).toHaveLength(1);
    expect(visited[0]).toHaveLength(20);
    expect(result.notChecked).toBe(10);
  });

  it('honours an explicit limit', async () => {
    seedPending(30);
    await checkAcceptedConnections(deps, { limit: 5 });
    expect(visited[0]).toHaveLength(5);
  });

  it('refuses a since that is not a date, before opening the browser', async () => {
    seedPending(2);
    await expect(checkAcceptedConnections(deps, { since: 'last tuesday' })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(visited).toHaveLength(0);
  });

  it('filters by a valid since, including a date-only value', async () => {
    seedPending(3);
    expect((await checkAcceptedConnections(deps, { since: '2026-10-11' })).stillPending).toEqual([]);
    expect(visited).toHaveLength(0);
    await checkAcceptedConnections(deps, { since: '2026-10-10' });
    expect(visited[0]).toHaveLength(3);
  });
});
