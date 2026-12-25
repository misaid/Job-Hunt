import { beforeEach, describe, expect, it } from 'vitest';
import type { Deps } from '../../src/deps.js';
import { checkAcceptedConnections } from '../../src/tools/discovery.js';
import { useTempStore } from '../helpers/temp.js';
import { testDeps } from '../helpers/deps.js';

const tmp = useTempStore(() => NOW);
let deps: Deps;
let visited: string[][];
const NOW = new Date('2026-10-19T12:00:00Z');

beforeEach(() => {
  visited = [];
  const store = tmp.store;
  deps = testDeps({
    store,
    browser: { checkRelationship: async (slugs: string[]) => { visited.push(slugs); return slugs.map((slug) => ({ slug, relationship: 'none', degree: 2 })); } },
    now: () => NOW,
  });
});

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
  it('checks every pending target in one call by default', async () => {
    seedPending(30);
    const result = await checkAcceptedConnections(deps, {});
    expect(visited).toHaveLength(1);
    expect(visited[0]).toHaveLength(30);
    expect(result.notChecked).toBe(0);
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
