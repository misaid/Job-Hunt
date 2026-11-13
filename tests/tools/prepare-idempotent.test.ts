import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import { prepareFollowUpTool, prepareMessageTool, sendMessage } from '../../src/tools/actions.js';
import { buildServer } from '../../src/mcp/build-server.js';

let dir: string;
let deps: Deps;
let sent: string[];
const NOW = new Date('2026-10-19T12:00:00Z');

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  sent = [];
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => NOW });
  deps = {
    store,
    browser: { sendMessage: async (_slug: string, text: string) => { sent.push(text); return { status: 'sent' }; } } as never,
    config: { dataDir: dir, requireHumanizer: false } as never,
    now: () => NOW, sleep: async () => undefined, random: () => 0.5,
  };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function seed() {
  const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Engineer', jobDescription: 'Build.' });
  const person = deps.store.upsertPerson({ profileSlug: 'dana', name: 'Dana', headline: 'Engineer', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/dana/', degree: 1 });
  deps.store.setPersonRelationship(person.id, 'connected', 1);
  deps.store.upsertTarget(campaign.id, person.id, 70, { functionRelevance: 40, persona: 18, personaKind: 'peer', degreeBonus: 8, mutualBonus: 4, unknownTitlePenalty: 0, total: 70 });
  return { campaign, person };
}
const pending = (personId: string) => deps.store.listApprovals().filter((a) => a.payload.personId === personId && a.usedAt === undefined && a.canceledAt === undefined);

describe('prepare_message is idempotent per person', () => {
  it('returns the pending draft and prepares nothing, even for different text', async () => {
    const { person } = seed();
    const first = await prepareMessageTool(deps, { personId: person.id, text: 'Hello Dana, quick question about your team.' });
    expect(first.existing).toBe(false);
    const second = await prepareMessageTool(deps, { personId: person.id, text: 'A completely different opener for Dana.' });
    expect(second).toMatchObject({ existing: true, approvalId: (first as { approvalId: string }).approvalId, submittedTextUsed: false });
    expect(pending(person.id)).toHaveLength(1);
    expect(deps.store.listInteractions({ personId: person.id, type: 'message_prepared' })).toHaveLength(1);
  });

  it('replaceExisting prepares the new text and cancels the old draft, which can no longer be sent', async () => {
    const { person } = seed();
    const first = await prepareMessageTool(deps, { personId: person.id, text: 'Hello Dana, quick question about your team.' }) as { approvalId: string };
    const second = await prepareMessageTool(deps, { personId: person.id, text: 'A completely different opener for Dana.', replaceExisting: true }) as { approvalId: string; existing: boolean; replacedApprovalIds?: string[] };
    expect(second.existing).toBe(false);
    expect(second.approvalId).not.toBe(first.approvalId);
    expect(second.replacedApprovalIds).toEqual([first.approvalId]);
    expect(pending(person.id).map((a) => a.id)).toEqual([second.approvalId]);
    await expect(sendMessage(deps, { approvalId: first.approvalId })).rejects.toMatchObject({ code: 'APPROVAL_CANCELED' });
    expect(sent).toEqual([]);
  });

  it('keeps the old draft when the replacement is refused', async () => {
    const { person } = seed();
    const first = await prepareMessageTool(deps, { personId: person.id, text: 'Hello Dana, quick question about your team.' }) as { approvalId: string };
    await expect(prepareMessageTool(deps, { personId: person.id, text: '', replaceExisting: true })).rejects.toBeDefined();
    expect(pending(person.id).map((a) => a.id)).toEqual([first.approvalId]);
  });

  it('a canceled or expired draft does not block a new one', async () => {
    const { person } = seed();
    const first = await prepareMessageTool(deps, { personId: person.id, text: 'Hello Dana, quick question about your team.' }) as { approvalId: string };
    deps.store.cancelApproval(first.approvalId);
    const next = await prepareMessageTool(deps, { personId: person.id, text: 'Another try for Dana here.' });
    expect(next.existing).toBe(false);
  });

  it('a pending first message does not stand in for a follow-up draft, and each stage is guarded on its own', async () => {
    const { campaign, person } = seed();
    deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id, text: 'Hi', at: new Date('2026-10-01T12:00:00Z') });
    const message = await prepareMessageTool(deps, { personId: person.id, campaignId: campaign.id, text: 'Hello again Dana, a second note.' }) as { approvalId: string };
    const followUp = await prepareFollowUpTool(deps, { personId: person.id, campaignId: campaign.id, text: 'Following up on my note, Dana.' });
    expect(followUp.existing).toBe(false);
    expect((followUp as { approvalId: string }).approvalId).not.toBe(message.approvalId);
    const again = await prepareFollowUpTool(deps, { personId: person.id, campaignId: campaign.id, text: 'Yet another follow up wording.' });
    expect(again).toMatchObject({ existing: true, approvalId: (followUp as { approvalId: string }).approvalId });
  });

  it('is registered with the tools', () => {
    const tools = (buildServer(deps) as unknown as { _registeredTools: Record<string, { inputSchema?: unknown }> })._registeredTools;
    expect(tools.prepare_message).toBeDefined();
    expect(JSON.stringify(tools.prepare_message)).toContain('replaceExisting');
    expect(JSON.stringify(tools.prepare_follow_up)).toContain('replaceExisting');
  });
});
