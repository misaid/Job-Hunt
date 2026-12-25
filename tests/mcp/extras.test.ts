import { beforeEach, describe, expect, it } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../../src/deps.js';
import { registerExtras } from '../../src/mcp/extras.js';
import { saveMyProfile } from '../../src/tools/profile.js';
import { useTempStore } from '../helpers/temp.js';
import { testDeps } from '../helpers/deps.js';

const tmp = useTempStore(() => new Date('2026-10-19T12:00:00Z'));
let deps: Deps;

beforeEach(() => {
  const store = tmp.store;
  deps = testDeps({
    store, config: { dataDir: tmp.dir },
    now: () => new Date('2026-10-19T12:00:00Z'),
  });
});

interface FakeServer {
  prompts: Map<string, { config: { argsSchema?: Record<string, unknown> }; cb: (args: Record<string, unknown>) => Promise<unknown> }>;
  resources: Map<string, { uri: string; cb: (uri: URL) => Promise<{ contents: Array<{ text: string }> }> }>;
}

function fakeServer(): FakeServer {
  const prompts = new Map();
  const resources = new Map();
  const server = {
    registerPrompt: (name: string, config: unknown, cb: unknown) => prompts.set(name, { config, cb }),
    registerResource: (name: string, uri: string, _config: unknown, cb: unknown) => resources.set(name, { uri, cb }),
  } as unknown as McpServer;
  registerExtras(server, deps);
  return { prompts, resources } as FakeServer;
}

function seed() {
  const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build platforms.' });
  const person = deps.store.upsertPerson({
    profileSlug: 'dana', name: 'Dana Reed', headline: 'Engineer', company: 'Acme',
    profileUrl: 'https://www.linkedin.com/in/dana/', degree: 2,
  });
  deps.store.upsertTarget(campaign.id, person.id, 70, {
    functionRelevance: 40, persona: 18, personaKind: 'peer', degreeBonus: 8, mutualBonus: 4, unknownTitlePenalty: 0, total: 70,
  });
  return { campaign, person };
}

describe('draft_outreach prompt', () => {
  it('embeds the saved profile and the approval boundary', async () => {
    const { campaign, person } = seed();
    await saveMyProfile(deps, {
      headline: 'Staff Platform Engineer', summary: 'Builds platforms.', skills: ['TypeScript'],
      targetRoles: ['Platform Engineer'], proofPoints: ['Cut p95'], location: 'Vancouver',
    });
    const { prompts } = fakeServer();
    const prompt = prompts.get('draft_outreach');
    const result = await prompt!.cb({ personId: person.id, campaignId: campaign.id }) as { messages: Array<{ content: { text: string } }> };
    const text = result.messages[0]!.content.text;
    expect(text).toContain('Dana Reed');
    expect(text).toContain('Staff Platform Engineer');
    expect(text).toContain('prepare_connection_request');
    expect(text).toContain('Nothing is sent');
  });

  it('fails clearly without a profile', async () => {
    const { person } = seed();
    const { prompts } = fakeServer();
    await expect(prompts.get('draft_outreach')!.cb({ personId: person.id })).rejects.toMatchObject({ code: 'PROFILE_MISSING' });
  });
});

describe('resources', () => {
  it('serves today, approvals, and profile as JSON', async () => {
    const { person } = seed();
    const { resources } = fakeServer();
    const today = await resources.get('today')!.cb(new URL('linkedin-mcp://today'));
    expect(JSON.parse(today.contents[0]!.text).groups).toHaveLength(6);

    const approvals = await resources.get('approvals')!.cb(new URL('linkedin-mcp://approvals'));
    expect(JSON.parse(approvals.contents[0]!.text)).toEqual({ approvals: [] });

    await saveMyProfile(deps, {
      headline: 'Engineer', summary: 'Builds.', skills: [], targetRoles: [], proofPoints: [],
    });
    const profile = await resources.get('profile')!.cb(new URL('linkedin-mcp://profile'));
    expect(JSON.parse(profile.contents[0]!.text).profile.headline).toBe('Engineer');
    expect(deps.store.getPerson(person.id).name).toBe('Dana Reed');
  });
});
