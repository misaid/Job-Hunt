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

function seed(status: 'requested' | 'connected', count = 1) {
  const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Engineer', jobDescription: 'Build.' });
  const people = [];
  for (let i = 0; i < count; i += 1) {
    const person = deps.store.upsertPerson({ profileSlug: `p${i}`, name: `P${i}`, headline: 'Engineer', company: 'Acme', profileUrl: `https://www.linkedin.com/in/p${i}/`, degree: 2 });
    deps.store.upsertTarget(campaign.id, person.id, 10, { functionRelevance: 0, persona: 0, personaKind: 'peer', degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 10 });
    deps.store.updateTargetStatus(campaign.id, person.id, status);
    deps.store.appendInteraction({ type: 'invite_sent', personId: person.id, campaignId: campaign.id, at: new Date('2026-10-10T10:00:00Z') });
    people.push(person);
  }
  return people;
}

describe('check_accepted_connections for one person', () => {
  it('checks only the named person when personId is given', async () => {
    const [first] = seed('requested', 2);
    const result = await checkAcceptedConnections(deps, { personId: first!.id });
    expect(visited).toEqual([[first!.profileSlug]]);
    expect(result.notChecked).toBe(0);
  });

  it('personId for someone not pending returns nothing and opens no browser', async () => {
    const [first] = seed('connected', 1);
    const result = await checkAcceptedConnections(deps, { personId: first!.id });
    expect(visited).toHaveLength(0);
    expect(result).toEqual({ newlyConnected: [], stillPending: [], notChecked: 0 });
  });
});
