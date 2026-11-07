import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import { prepareConnectionRequest, prepareMessage, sendConnectionRequest, sendMessage } from '../../src/tools/actions.js';
import { actionLogPath, readActionLog } from '../../src/tools/log.js';
import { AppError } from '../../src/errors.js';

let dir: string;
let deps: Deps;
let sent: string[];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  sent = [];
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => new Date('2026-10-19T12:00:00Z') });
  deps = {
    store,
    browser: {
      ensure: async () => ({ valid: true }),
      sendInvite: async (slug: string, note?: string) => { sent.push(`invite:${slug}:${note ?? ''}`); return { status: 'sent' }; },
      sendMessage: async (slug: string, text: string, recipientName: string) => { sent.push(`message:${slug}:${recipientName}:${text}`); return { status: 'sent' }; },
    } as never,
    config: { dataDir: dir } as never,
    now: () => new Date('2026-10-19T12:00:00Z'),
    sleep: async () => undefined,
    random: () => 0.5,
  };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function seedPerson(relationship: 'none' | 'connected' = 'none') {
  const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
  const person = deps.store.upsertPerson({
    profileSlug: 'dana', name: 'Dana', headline: 'Staff Engineer at Acme', company: 'Acme',
    profileUrl: 'https://www.linkedin.com/in/dana/', degree: relationship === 'connected' ? 1 : 2,
  });
  if (relationship === 'connected') deps.store.setPersonRelationship(person.id, 'connected', 1);
  deps.store.upsertTarget(campaign.id, person.id, 70, {
    functionRelevance: 40, persona: 18, personaKind: 'peer', degreeBonus: 8, mutualBonus: 4, unknownTitlePenalty: 0, total: 70,
  });
  return { campaign, person };
}

describe('connection request tools', () => {
  it('prepares a preview and sends only with the approval id', async () => {
    const { campaign, person } = seedPerson();
    const prepared = await prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id, note: 'Hi Dana, saw the platform team.' });
    expect(prepared.preview).toContain('Hi Dana');
    expect(prepared.charCount).toBe(31);
    expect(sent).toEqual([]);
    const result = await sendConnectionRequest(deps, { approvalId: prepared.approvalId });
    expect(result.status).toBe('sent');
    expect(sent).toEqual(['invite:dana:Hi Dana, saw the platform team.']);
    expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('requested');
    expect(readActionLog(actionLogPath(deps.config))).toEqual([
      expect.objectContaining({ tool: 'send_connection_request', outcome: 'ok', personId: person.id, approvalId: prepared.approvalId, campaignId: campaign.id, detail: 'sent' }),
    ]);
  });

  it('refuses to prepare for an already-connected person', async () => {
    const { campaign, person } = seedPerson('connected');
    await expect(prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id })).rejects.toThrow(/already connected/i);
  });

  it('refuses a second approval for the same person while one is pending', async () => {
    const { campaign, person } = seedPerson();
    await prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id });
    await sendConnectionRequest(deps, { approvalId: deps.store.listApprovals()[0]?.id ?? '' });
    await expect(prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id })).rejects.toThrow(/pending/i);
  });

  it('marks the target unknown and throws AMBIGUOUS_WRITE when the send cannot be confirmed', async () => {
    const { campaign, person } = seedPerson();
    (deps.browser as unknown as { sendInvite: () => Promise<{ status: string }> }).sendInvite = async () => ({ status: 'ambiguous' });
    const prepared = await prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id, note: 'Hi' });
    await expect(sendConnectionRequest(deps, { approvalId: prepared.approvalId })).rejects.toThrow(/may or may not/);
    expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('unknown');
    expect(deps.store.listInteractions({ personId: person.id, type: 'invite_sent' })[0]?.outcome).toBe('error');
    expect(readActionLog(actionLogPath(deps.config))[0]).toMatchObject({ tool: 'send_connection_request', outcome: 'error', code: 'AMBIGUOUS_WRITE' });
  });

  it('records an unconfirmed attempt when the adapter throws after the approval is consumed', async () => {
    const { campaign, person } = seedPerson();
    const prepared = await prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id, note: 'Hi' });
    (deps.browser as unknown as { sendInvite: () => Promise<never> }).sendInvite = async () => { throw new Error('target closed'); };
    await expect(sendConnectionRequest(deps, { approvalId: prepared.approvalId })).rejects.toThrow(/could not be confirmed/);
    expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('unknown');
    expect(deps.store.listInteractions({ personId: person.id, type: 'invite_sent' })[0]).toMatchObject({ approvalId: prepared.approvalId, outcome: 'error' });
    expect(readActionLog(actionLogPath(deps.config))[0]).toMatchObject({ tool: 'send_connection_request', outcome: 'error' });
    await expect(sendConnectionRequest(deps, { approvalId: prepared.approvalId })).rejects.toThrow(/already used/i);
  });

  it('refuses to prepare or send during quiet hours', async () => {
    const { campaign, person } = seedPerson();
    const hour = deps.now().getHours();
    deps.store.updateSettings({ quietHoursEnabled: true, quietHoursStartHour: hour, quietHoursEndHour: (hour + 1) % 24 });
    await expect(prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id })).rejects.toMatchObject({ code: 'QUIET_HOURS' });
    deps.store.updateSettings({ quietHoursEnabled: false });
    const prepared = await prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id });
    deps.store.updateSettings({ quietHoursEnabled: true, quietHoursStartHour: hour, quietHoursEndHour: (hour + 1) % 24 });
    await expect(sendConnectionRequest(deps, { approvalId: prepared.approvalId })).rejects.toMatchObject({ code: 'QUIET_HOURS' });
    expect(sent).toEqual([]);
  });

  it('reports a dead session as SESSION_EXPIRED instead of wedging the target', async () => {
    const { campaign, person } = seedPerson();
    const prepared = await prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id, note: 'Hi' });
    (deps.browser as unknown as { sendInvite: () => Promise<never> }).sendInvite = async () => {
      throw new AppError('SESSION_EXPIRED', 'LinkedIn redirected to the login wall.', 'Run `npm run login`, then retry.');
    };
    await expect(sendConnectionRequest(deps, { approvalId: prepared.approvalId })).rejects.toThrow(/login wall/i);
    expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('new');
    expect(deps.store.listInteractions({ personId: person.id, type: 'invite_sent' })).toHaveLength(0);
    expect(readActionLog(actionLogPath(deps.config))).toEqual([]);
  });
});

describe('message tools', () => {
  it('refuses to prepare before the person is connected', async () => {
    const { campaign, person } = seedPerson();
    await expect(prepareMessage(deps, { personId: person.id, campaignId: campaign.id, text: 'Hello' })).rejects.toThrow(/not connected/i);
  });

  it('sends an approved message and records it', async () => {
    const { campaign, person } = seedPerson('connected');
    const prepared = await prepareMessage(deps, { personId: person.id, campaignId: campaign.id, text: 'Hi Dana, would you be open to a short chat?' });
    const result = await sendMessage(deps, { approvalId: prepared.approvalId });
    expect(result.status).toBe('sent');
    expect(sent[0]).toContain('message:dana:');
    expect(deps.store.messagesTo(person.id)).toHaveLength(1);
    expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('messaged');
    expect(readActionLog(actionLogPath(deps.config))[0]).toMatchObject({ tool: 'send_message', outcome: 'ok', personId: person.id });
  });

  it('accepts a variant code and stores the real id on the prepared interaction', async () => {
    const { campaign, person } = seedPerson('connected');
    deps.store.saveVariant({ name: 'one', stage: 'first_message', template: '' });
    const second = deps.store.saveVariant({ name: 'two', stage: 'first_message', template: '' });
    const prepared = await prepareMessage(deps, { personId: person.id, campaignId: campaign.id, text: 'Hi Dana, would you be open to a short chat?', variantId: 'M2' });
    expect(prepared.variantId).toBe(second.id);
    expect(deps.store.listInteractions({ personId: person.id }).find((i) => i.type === 'message_prepared')?.variant).toBe(second.id);
  });

  it('refuses an unknown variant reference with a hint to list variants', async () => {
    const { campaign, person } = seedPerson('connected');
    await expect(prepareMessage(deps, { personId: person.id, campaignId: campaign.id, text: 'Hello there', variantId: 'M7' }))
      .rejects.toMatchObject({ code: 'NOT_FOUND', remedy: 'Call list_variants for valid codes.' });
  });

  it('rejects an approval id that was never issued', async () => {
    await expect(sendMessage(deps, { approvalId: 'apr_nope' })).rejects.toThrow(/No approval/);
  });

  it('treats a wrong-recipient guard as known not sent', async () => {
    const { campaign, person } = seedPerson('connected');
    const prepared = await prepareMessage(deps, { personId: person.id, campaignId: campaign.id, text: 'Hello there' });
    (deps.browser as unknown as { sendMessage: () => Promise<never> }).sendMessage = async () => {
      throw new AppError('WRONG_RECIPIENT', 'the open conversation is with someone else', 'Nothing was sent.');
    };
    await expect(sendMessage(deps, { approvalId: prepared.approvalId })).rejects.toMatchObject({ code: 'WRONG_RECIPIENT' });
    expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('new');
    expect(deps.store.listInteractions({ personId: person.id, type: 'message_sent' })).toHaveLength(0);
    expect(readActionLog(actionLogPath(deps.config))).toEqual([]);
  });

  it('records an unconfirmed attempt when the adapter throws after the approval is consumed', async () => {
    const { campaign, person } = seedPerson('connected');
    const prepared = await prepareMessage(deps, { personId: person.id, campaignId: campaign.id, text: 'Hello there' });
    (deps.browser as unknown as { sendMessage: () => Promise<never> }).sendMessage = async () => { throw new Error('target closed'); };
    await expect(sendMessage(deps, { approvalId: prepared.approvalId })).rejects.toThrow(/could not be confirmed/);
    expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('unknown');
    expect(deps.store.listInteractions({ personId: person.id, type: 'message_sent' })[0]).toMatchObject({ approvalId: prepared.approvalId, outcome: 'error' });
    expect(readActionLog(actionLogPath(deps.config))).toEqual([
      expect.objectContaining({ tool: 'send_message', outcome: 'error' }),
    ]);
    await expect(sendMessage(deps, { approvalId: prepared.approvalId })).rejects.toThrow(/already used/i);
  });
});
