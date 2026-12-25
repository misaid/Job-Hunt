import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteStateStore } from '../../src/store/sqlite-state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { clearMessageDraft, prepareConnectionRequest, prepareConnectionRequests, prepareFollowUp, prepareMessage, registerActionTools, sendConnectionRequest, sendMessage, setMessageDraft } from '../../src/tools/actions.js';
import { registerStatsTools } from '../../src/tools/stats.js';
import { recordHumanized } from '../../src/humanize/ledger.js';
import { actionLogPath, readActionLog } from '../../src/tools/log.js';
import { AppError } from '../../src/errors.js';
import { testDeps } from '../helpers/deps.js';

let dir: string;
let deps: Deps;
let sent: string[];
let draftCalls: string[];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  sent = [];
  draftCalls = [];
  const store = new Store({ stateFile: new SqliteStateStore(path.join(dir, 'state.db')), now: () => new Date('2026-10-19T12:00:00Z') });
  deps = testDeps({
    store,
    browser: {
      ensure: async () => ({ valid: true }),
      sendInvite: async (slug: string, note?: string) => { sent.push(`invite:${slug}:${note ?? ''}`); return { status: 'sent' }; },
      sendMessage: async (slug: string, text: string, recipientName: string) => { sent.push(`message:${slug}:${recipientName}:${text}`); return { status: 'sent' }; },
      clearDraft: async (slug: string, recipientName: string) => { draftCalls.push(`clear:${slug}:${recipientName}`); return { cleared: true, text: 'old draft' }; },
      setDraft: async (slug: string, recipientName: string, text: string) => { draftCalls.push(`set:${slug}:${recipientName}:${text}`); return { ok: true, text }; },
    },
    config: { dataDir: dir, requireHumanizer: false },
    now: () => new Date('2026-10-19T12:00:00Z'),
  });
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

function seedSecondPerson(campaignId: string) {
  const person = deps.store.upsertPerson({
    profileSlug: 'sam', name: 'Sam', headline: 'Engineer at Acme', company: 'Acme',
    profileUrl: 'https://www.linkedin.com/in/sam/', degree: 2,
  });
  deps.store.upsertTarget(campaignId, person.id, 60, {
    functionRelevance: 40, persona: 10, personaKind: 'peer', degreeBonus: 6, mutualBonus: 4, unknownTitlePenalty: 0, total: 60,
  });
  return person;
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

describe('an offline extension', () => {
  it('is known not sent when it fails in the precheck, so the target is not wedged', async () => {
    const { campaign, person } = seedPerson();
    const prepared = await prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id, note: 'Hi' });
    (deps.browser as unknown as { sendInvite: () => Promise<never> }).sendInvite = async () => {
      throw new AppError('EXTENSION_OFFLINE', 'The jobhunt Chrome extension is not connected.', 'Open Chrome.', { step: 'invite-precheck' });
    };
    await expect(sendConnectionRequest(deps, { approvalId: prepared.approvalId })).rejects.toMatchObject({ code: 'EXTENSION_OFFLINE' });
    expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('new');
    expect(deps.store.listInteractions({ personId: person.id, type: 'invite_sent' })).toHaveLength(0);
  });

  it('stays unconfirmed when the extension drops after the flow began', async () => {
    const { campaign, person } = seedPerson();
    const prepared = await prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id, note: 'Hi' });
    (deps.browser as unknown as { sendInvite: () => Promise<never> }).sendInvite = async () => {
      throw new AppError('EXTENSION_OFFLINE', 'The jobhunt Chrome extension is not connected.', 'Open Chrome.');
    };
    await expect(sendConnectionRequest(deps, { approvalId: prepared.approvalId })).rejects.toMatchObject({ code: 'AMBIGUOUS_WRITE' });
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

describe('humanizer gate on outreach messages', () => {
  let jobhuntDir: string;
  const TEXT = 'Hi Dana, I saw the platform talk and would love a short chat.';

  beforeEach(() => {
    jobhuntDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-jh-'));
    deps.config = { dataDir: dir, jobhuntDir, requireHumanizer: true } as never;
  });
  afterEach(() => fs.rmSync(jobhuntDir, { recursive: true, force: true }));

  function counts() {
    return {
      approvals: deps.store.listApprovals().length,
      interactions: deps.store.listInteractions({}).length,
      snapshots: deps.store.raw().draftContexts.length,
    };
  }

  it('prepare_message with unrecorded text throws HUMANIZER_REQUIRED and writes nothing', async () => {
    const { campaign, person } = seedPerson('connected');
    const before = counts();
    await expect(prepareMessage(deps, { personId: person.id, campaignId: campaign.id, text: TEXT }))
      .rejects.toMatchObject({
        code: 'HUMANIZER_REQUIRED',
        remedy: 'Run the full humanizer skill on this text, then call record_humanized with the final text.',
      });
    expect(counts()).toEqual(before);
    expect(fs.existsSync(path.join(jobhuntDir, 'humanized.json'))).toBe(false);
  });

  it('prepare_follow_up with unrecorded text throws HUMANIZER_REQUIRED and writes nothing', async () => {
    const { campaign, person } = seedPerson('connected');
    deps.store.appendInteraction({ type: 'message_sent', personId: person.id, campaignId: campaign.id, text: 'Earlier hello there' });
    deps.now = () => new Date('2026-11-19T12:00:00Z');
    const before = counts();
    await expect(prepareFollowUp(deps, { personId: person.id, campaignId: campaign.id, text: TEXT }))
      .rejects.toMatchObject({ code: 'HUMANIZER_REQUIRED' });
    expect(counts()).toEqual(before);
    recordHumanized(jobhuntDir, [TEXT]);
    const prepared = await prepareFollowUp(deps, { personId: person.id, campaignId: campaign.id, text: TEXT });
    expect(prepared.approvalId).toBeTruthy();
  });

  it('passes after the exact final text is recorded, ignoring whitespace and quote style', async () => {
    const { campaign, person } = seedPerson('connected');
    recordHumanized(jobhuntDir, [`${TEXT} It's "quick".`]);
    const prepared = await prepareMessage(deps, { personId: person.id, campaignId: campaign.id, text: `${TEXT}  It’s “quick”.` });
    expect(prepared.approvalId).toBeTruthy();
  });

  it('checks the final composed text, so an edited template still needs a pass', async () => {
    const { campaign, person } = seedPerson('connected');
    deps.store.saveVariant({ name: 'tpl', stage: 'first_message', template: 'Hi [first_name], loved [topic].' });
    recordHumanized(jobhuntDir, ['Hi [first_name], loved [topic].']);
    await expect(prepareMessage(deps, { personId: person.id, campaignId: campaign.id, text: 'Hi Dana, loved the platform talk.', variantId: 'M1' }))
      .rejects.toMatchObject({ code: 'HUMANIZER_REQUIRED' });
  });

  it('accepts a user-skipped text', async () => {
    const { campaign, person } = seedPerson('connected');
    recordHumanized(jobhuntDir, [TEXT], { skippedByUser: { reason: 'owner wrote this one' } });
    await expect(prepareMessage(deps, { personId: person.id, campaignId: campaign.id, text: TEXT })).resolves.toBeTruthy();
  });

  it('is bypassed when requireHumanizer is false', async () => {
    const { campaign, person } = seedPerson('connected');
    deps.config = { dataDir: dir, jobhuntDir, requireHumanizer: false } as never;
    await expect(prepareMessage(deps, { personId: person.id, campaignId: campaign.id, text: TEXT })).resolves.toBeTruthy();
  });

  it('is skipped for dashboard and scheduler callers that pass skipHumanizerGate', async () => {
    const { campaign, person } = seedPerson('connected');
    await expect(prepareMessage(deps, { personId: person.id, campaignId: campaign.id, text: TEXT }, { skipHumanizerGate: true })).resolves.toBeTruthy();
  });

  it('prepare_connection_request with an unrecorded note throws HUMANIZER_REQUIRED and writes nothing', async () => {
    const { campaign, person } = seedPerson();
    const before = counts();
    await expect(prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id, note: 'Hi Dana, saw the platform team.' }))
      .rejects.toMatchObject({ code: 'HUMANIZER_REQUIRED' });
    expect(counts()).toEqual(before);
  });

  it('prepares a connection note once it is recorded, and needs no check without a note', async () => {
    const { campaign, person } = seedPerson();
    recordHumanized(jobhuntDir, ['Hi Dana, saw the platform team.']);
    await expect(prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id, note: 'Hi Dana, saw the platform team.' })).resolves.toBeTruthy();
    const other = seedSecondPerson(campaign.id);
    await expect(prepareConnectionRequest(deps, { personId: other.id, campaignId: campaign.id })).resolves.toBeTruthy();
  });

  it('a batch fails only the request whose note is unrecorded', async () => {
    const { campaign, person } = seedPerson();
    const other = seedSecondPerson(campaign.id);
    recordHumanized(jobhuntDir, ['Hi Dana, saw the platform team.']);
    const out = await prepareConnectionRequests(deps, { requests: [
      { personId: person.id, campaignId: campaign.id, note: 'Hi Dana, saw the platform team.' },
      { personId: other.id, campaignId: campaign.id, note: 'Hi Sam, an unchecked note.' },
    ] });
    expect(out.prepared.map((p) => p.personId)).toEqual([person.id]);
    expect(out.failed).toEqual([expect.objectContaining({ personId: other.id, code: 'HUMANIZER_REQUIRED' })]);
  });

  it('works end to end over MCP: blocked, record_humanized, then prepared', async () => {
    const { campaign, person } = seedPerson('connected');
    const server = new McpServer({ name: 't', version: '0.0.0' });
    registerActionTools(server, deps);
    registerStatsTools(server, deps);
    const client = new Client({ name: 'c', version: '0.0.0' });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(ct), server.connect(st)]);
    const call = async (name: string, args: Record<string, unknown>) => {
      const res = await client.callTool({ name, arguments: args });
      return JSON.parse((res.content as Array<{ text: string }>)[0]?.text ?? '{}');
    };
    const prep = { personId: person.id, campaignId: campaign.id, text: TEXT };
    expect(await call('prepare_message', prep)).toMatchObject({ ok: false, error: { code: 'HUMANIZER_REQUIRED' } });
    expect(await call('record_humanized', { texts: [TEXT] })).toEqual({ ok: true, data: { recorded: 1, skippedByUser: false } });
    expect((await call('prepare_message', prep)).ok).toBe(true);
    expect(await call('record_humanized', { texts: [' '], skippedByUser: { reason: '  ' } })).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    await client.close();
    await server.close();
  });
});

describe('draft recovery tools', () => {
  it('clears an unsent draft through the browser without sending a message', async () => {
    const { person } = seedPerson('connected');
    await expect(clearMessageDraft(deps, { personId: person.id })).resolves.toEqual({
      ok: true, personId: person.id, cleared: true, text: 'old draft',
    });
    expect(draftCalls).toEqual(['clear:dana:Dana']);
    expect(sent).toEqual([]);
  });

  it('sets an exact draft through the browser without sending a message', async () => {
    const { person } = seedPerson('connected');
    await expect(setMessageDraft(deps, { personId: person.id, text: 'Hello Dana' })).resolves.toEqual({
      ok: true, personId: person.id, text: 'Hello Dana',
    });
    expect(draftCalls).toEqual(['set:dana:Dana:Hello Dana']);
    expect(sent).toEqual([]);
  });
});
