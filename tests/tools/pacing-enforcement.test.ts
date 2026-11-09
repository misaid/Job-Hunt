import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import { prepareConnectionRequest, prepareMessage, sendConnectionRequest, sendMessage } from '../../src/tools/actions.js';
import { getOutreachContext } from '../../src/tools/discovery.js';
import { AppError } from '../../src/errors.js';

let dir: string;
let deps: Deps;
let invites: string[];
let inviteStatus: string;
let inviteThrows: Error | null;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  invites = [];
  inviteStatus = 'sent';
  inviteThrows = null;
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => new Date('2026-10-19T12:00:00Z') });
  deps = {
    store,
    browser: {
      sendInvite: async (slug: string) => { if (inviteThrows) throw inviteThrows; invites.push(slug); return { status: inviteStatus }; },
      sendMessage: async () => ({ status: 'sent' }),
    } as never,
    config: { dataDir: dir, requireHumanizer: false } as never,
    now: () => new Date('2026-10-19T12:00:00Z'),
    // A real await: lets a second concurrent send run its own pre-checks during the "delay".
    sleep: () => new Promise((resolve) => setTimeout(resolve, 5)),
    random: () => 0.5,
  };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const breakdown = { functionRelevance: 1, persona: 1, personaKind: 'peer' as const, degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 2 };

function seedCampaign(slugs: string[], connected = false) {
  const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'x' });
  const people = slugs.map((slug) => {
    const person = deps.store.upsertPerson({
      profileSlug: slug, name: slug, headline: 'Engineer', company: 'Acme',
      profileUrl: `https://www.linkedin.com/in/${slug}/`, degree: connected ? 1 : 2,
    });
    if (connected) deps.store.setPersonRelationship(person.id, 'connected', 1);
    deps.store.upsertTarget(campaign.id, person.id, 5, breakdown);
    return person;
  });
  return { campaign, people };
}

describe('per-campaign caps', () => {
  it('blocks the second invite for a campaign once the cap of 1 is used, at prepare and at send', async () => {
    deps.store.updateSettings({ maxInvitesPerCampaignPerDay: 1, minDelayMs: 0, maxDelayMs: 0 });
    const { campaign, people } = seedCampaign(['a', 'b', 'c']);
    const first = await prepareConnectionRequest(deps, { personId: people[0]!.id, campaignId: campaign.id });
    const second = await prepareConnectionRequest(deps, { personId: people[1]!.id, campaignId: campaign.id });
    await sendConnectionRequest(deps, { approvalId: first.approvalId });
    await expect(sendConnectionRequest(deps, { approvalId: second.approvalId })).rejects.toMatchObject({ code: 'RATE_LIMITED', message: expect.stringContaining('per-campaign') });
    await expect(prepareConnectionRequest(deps, { personId: people[2]!.id, campaignId: campaign.id })).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(invites).toEqual(['a']);
    // The failed send consumed nothing.
    expect(deps.store.getApproval(second.approvalId).usedAt).toBeUndefined();
  });

  it('applies to messages', async () => {
    deps.store.updateSettings({ maxMessagesPerCampaignPerDay: 1, minDelayMs: 0, maxDelayMs: 0 });
    const { campaign, people } = seedCampaign(['a', 'b'], true);
    const first = await prepareMessage(deps, { personId: people[0]!.id, campaignId: campaign.id, text: 'Hello a, a note.' });
    await sendMessage(deps, { approvalId: first.approvalId });
    await expect(prepareMessage(deps, { personId: people[1]!.id, campaignId: campaign.id, text: 'Hello b, a note.' })).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('shows the per-campaign cap in get_outreach_context pacing', async () => {
    deps.store.updateSettings({ maxInvitesPerCampaignPerDay: 1, minDelayMs: 0, maxDelayMs: 0 });
    const { campaign, people } = seedCampaign(['a', 'b']);
    const first = await prepareConnectionRequest(deps, { personId: people[0]!.id, campaignId: campaign.id });
    await sendConnectionRequest(deps, { approvalId: first.approvalId });
    const ctx = await getOutreachContext(deps, { personId: people[1]!.id, campaignId: campaign.id });
    expect(ctx.pacing.invite.allowed).toBe(false);
  });
});

describe('ambiguous and unconfirmed sends count toward the caps', () => {
  it('counts an ambiguous invite', async () => {
    deps.store.updateSettings({ invitesPerDay: 1, minDelayMs: 0, maxDelayMs: 0 });
    const { campaign, people } = seedCampaign(['a', 'b']);
    const first = await prepareConnectionRequest(deps, { personId: people[0]!.id, campaignId: campaign.id });
    inviteStatus = 'ambiguous';
    await expect(sendConnectionRequest(deps, { approvalId: first.approvalId })).rejects.toMatchObject({ code: 'AMBIGUOUS_WRITE' });
    await expect(prepareConnectionRequest(deps, { personId: people[1]!.id, campaignId: campaign.id })).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('counts an unconfirmed invite (the adapter threw after consuming)', async () => {
    deps.store.updateSettings({ invitesPerDay: 1, minDelayMs: 0, maxDelayMs: 0 });
    const { campaign, people } = seedCampaign(['a', 'b']);
    const first = await prepareConnectionRequest(deps, { personId: people[0]!.id, campaignId: campaign.id });
    inviteThrows = new Error('page crashed');
    await expect(sendConnectionRequest(deps, { approvalId: first.approvalId })).rejects.toMatchObject({ code: 'AMBIGUOUS_WRITE' });
    inviteThrows = null;
    await expect(prepareConnectionRequest(deps, { personId: people[1]!.id, campaignId: campaign.id })).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('does not count a send known not to have happened', async () => {
    deps.store.updateSettings({ invitesPerDay: 1, minDelayMs: 0, maxDelayMs: 0 });
    const { campaign, people } = seedCampaign(['a', 'b']);
    const first = await prepareConnectionRequest(deps, { personId: people[0]!.id, campaignId: campaign.id });
    inviteThrows = new AppError('FORBIDDEN_CHARACTERS', 'bad char', 'fix it');
    await expect(sendConnectionRequest(deps, { approvalId: first.approvalId })).rejects.toMatchObject({ code: 'FORBIDDEN_CHARACTERS' });
    expect(deps.store.listInteractions({ type: 'invite_sent' })).toHaveLength(0);
    inviteThrows = null;
    await expect(prepareConnectionRequest(deps, { personId: people[1]!.id, campaignId: campaign.id })).resolves.toBeDefined();
  });
});

describe('concurrent sends', () => {
  it('cannot exceed the daily cap when two sends run at once', async () => {
    deps.store.updateSettings({ invitesPerDay: 1, minDelayMs: 1, maxDelayMs: 1 });
    const { campaign, people } = seedCampaign(['a', 'b']);
    const a = await prepareConnectionRequest(deps, { personId: people[0]!.id, campaignId: campaign.id });
    const b = await prepareConnectionRequest(deps, { personId: people[1]!.id, campaignId: campaign.id });
    const results = await Promise.allSettled([
      sendConnectionRequest(deps, { approvalId: a.approvalId }),
      sendConnectionRequest(deps, { approvalId: b.approvalId }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ code: 'RATE_LIMITED' });
    expect(invites).toHaveLength(1);
  });

  it('re-checks the cap after the delay when the cap is reached while waiting', async () => {
    deps.store.updateSettings({ invitesPerDay: 1, minDelayMs: 1, maxDelayMs: 1 });
    const { campaign, people } = seedCampaign(['a', 'b']);
    const a = await prepareConnectionRequest(deps, { personId: people[0]!.id, campaignId: campaign.id });
    // Another process records an invite while this send sleeps.
    deps.sleep = async () => { deps.store.appendInteraction({ type: 'invite_sent', personId: people[1]!.id }); };
    await expect(sendConnectionRequest(deps, { approvalId: a.approvalId })).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(invites).toEqual([]);
    expect(deps.store.getApproval(a.approvalId).usedAt).toBeUndefined();
  });
});

describe('send-time note validation', () => {
  it('refuses a stored note that no longer fits before consuming the approval', async () => {
    deps.store.updateSettings({ minDelayMs: 0, maxDelayMs: 0 });
    const { campaign, people } = seedCampaign(['a']);
    const a = await prepareConnectionRequest(deps, { personId: people[0]!.id, campaignId: campaign.id, note: 'Hello there, this is a fairly long note.' });
    deps.store.updateSettings({ noteMaxChars: 10 });
    await expect(sendConnectionRequest(deps, { approvalId: a.approvalId })).rejects.toBeInstanceOf(AppError);
    expect(invites).toEqual([]);
    expect(deps.store.getApproval(a.approvalId).usedAt).toBeUndefined();
  });
});
