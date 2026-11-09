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
let inviteStatus: string;
let messageStatus: string;
let throwOnWrite: AppError | Error | null;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  inviteStatus = 'sent';
  messageStatus = 'sent';
  throwOnWrite = null;
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => new Date('2026-10-19T12:00:00Z') });
  deps = {
    store,
    browser: {
      sendInvite: async () => { if (throwOnWrite) throw throwOnWrite; return { status: inviteStatus }; },
      sendMessage: async () => { if (throwOnWrite) throw throwOnWrite; return { status: messageStatus }; },
    } as never,
    config: { dataDir: dir, requireHumanizer: false } as never,
    now: () => new Date('2026-10-19T12:00:00Z'),
    sleep: async () => undefined,
    random: () => 0.5,
  };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const breakdown = { functionRelevance: 1, persona: 1, personaKind: 'peer' as const, degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 2 };

function seed(connected = false) {
  const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'x' });
  const other = deps.store.createCampaign({ company: 'Other', roleTitle: 'SWE', jobDescription: 'x' });
  const person = deps.store.upsertPerson({
    profileSlug: 'dana', name: 'Dana', headline: 'Engineer', company: 'Acme',
    profileUrl: 'https://www.linkedin.com/in/dana/', degree: connected ? 1 : 2,
  });
  if (connected) deps.store.setPersonRelationship(person.id, 'connected', 1);
  deps.store.upsertTarget(campaign.id, person.id, 5, breakdown);
  return { campaign, other, person };
}

/** The person stops being a target after the approval was prepared (campaign edited, state restored). */
function dropTargets() {
  deps.store.update((doc) => { doc.targets = []; });
}

describe('campaignId validation at prepare time', () => {
  it('rejects an unknown campaign and a campaign the person is not a target of', async () => {
    const { person, other } = seed();
    await expect(prepareConnectionRequest(deps, { personId: person.id, campaignId: 'cmp_nope' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(prepareConnectionRequest(deps, { personId: person.id, campaignId: other.id }))
      .rejects.toMatchObject({ code: 'INVALID_INPUT', message: expect.stringContaining('not a target of campaign') });
    expect(deps.store.listApprovals()).toHaveLength(0);
  });

  it('applies to messages too', async () => {
    const { person, other } = seed(true);
    await expect(prepareMessage(deps, { personId: person.id, campaignId: other.id, text: 'Hello there Dana' }))
      .rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(deps.store.listApprovals()).toHaveLength(0);
  });
});

describe('a missing target after the send is a warning, not a failure', () => {
  it('records a sent invite, logs it, and reports a warning', async () => {
    const { campaign, person } = seed();
    const prepared = await prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id });
    dropTargets();
    const result = await sendConnectionRequest(deps, { approvalId: prepared.approvalId });
    expect(result.status).toBe('sent');
    expect(result.warnings?.[0]).toMatch(/not a target of campaign/);
    expect(deps.store.listInteractions({ personId: person.id, type: 'invite_sent' })).toHaveLength(1);
    expect(deps.store.getPerson(person.id).relationship).toBe('pending');
    expect(readActionLog(actionLogPath(deps.config))).toEqual([expect.objectContaining({ outcome: 'ok', tool: 'send_connection_request' })]);
  });

  it('still writes the invite_sent interaction for an ambiguous invite, so a duplicate cannot be prepared', async () => {
    const { campaign, person } = seed();
    const prepared = await prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id });
    dropTargets();
    inviteStatus = 'ambiguous';
    await expect(sendConnectionRequest(deps, { approvalId: prepared.approvalId })).rejects.toMatchObject({ code: 'AMBIGUOUS_WRITE' });
    const [interaction] = deps.store.listInteractions({ personId: person.id, type: 'invite_sent' });
    expect(interaction).toMatchObject({ outcome: 'error', error: 'ambiguous' });
    expect(readActionLog(actionLogPath(deps.config))).toEqual([expect.objectContaining({ code: 'AMBIGUOUS_WRITE' })]);
    await expect(prepareConnectionRequest(deps, { personId: person.id })).rejects.toMatchObject({ code: 'ALREADY_PENDING' });
  });

  it('records an unconfirmed invite (adapter threw) with AMBIGUOUS_WRITE', async () => {
    const { campaign, person } = seed();
    const prepared = await prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id });
    dropTargets();
    throwOnWrite = new Error('page crashed');
    await expect(sendConnectionRequest(deps, { approvalId: prepared.approvalId })).rejects.toMatchObject({ code: 'AMBIGUOUS_WRITE' });
    expect(deps.store.listInteractions({ personId: person.id, type: 'invite_sent' })).toMatchObject([{ error: 'unconfirmed' }]);
  });

  it('marks the target unknown (and records the interaction) when the target still exists', async () => {
    const { campaign, person } = seed();
    const prepared = await prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id });
    throwOnWrite = new Error('page crashed');
    await expect(sendConnectionRequest(deps, { approvalId: prepared.approvalId })).rejects.toMatchObject({ code: 'AMBIGUOUS_WRITE' });
    expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('unknown');
  });

  it('records a sent message and does not report NOT_FOUND', async () => {
    const { campaign, person } = seed(true);
    const prepared = await prepareMessage(deps, { personId: person.id, campaignId: campaign.id, text: 'Hello there Dana, a note.' });
    dropTargets();
    const result = await sendMessage(deps, { approvalId: prepared.approvalId });
    expect(result.status).toBe('sent');
    expect(result.warnings).toHaveLength(1);
    expect(deps.store.messagesTo(person.id)).toHaveLength(1);
    expect(readActionLog(actionLogPath(deps.config))).toEqual([expect.objectContaining({ outcome: 'ok', tool: 'send_message' })]);
  });

  it('records an ambiguous message', async () => {
    const { campaign, person } = seed(true);
    const prepared = await prepareMessage(deps, { personId: person.id, campaignId: campaign.id, text: 'Hello there Dana, a note.' });
    dropTargets();
    messageStatus = 'ambiguous';
    await expect(sendMessage(deps, { approvalId: prepared.approvalId })).rejects.toMatchObject({ code: 'AMBIGUOUS_WRITE' });
    expect(deps.store.messagesTo(person.id)).toMatchObject([{ outcome: 'error', error: 'ambiguous' }]);
  });
});

describe('already_pending', () => {
  it('moves the campaign target to requested', async () => {
    const { campaign, person } = seed();
    const prepared = await prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id });
    inviteStatus = 'already_pending';
    const result = await sendConnectionRequest(deps, { approvalId: prepared.approvalId });
    expect(result.status).toBe('already_pending');
    expect(deps.store.getTarget(campaign.id, person.id)?.status).toBe('requested');
    expect(deps.store.getPerson(person.id).relationship).toBe('pending');
  });
});

describe('the action log is not part of the send', () => {
  it('a log write that fails after a recorded send does not turn it into an error', async () => {
    const { campaign, person } = seed();
    // `logs` is a file, so every log append throws.
    fs.writeFileSync(path.join(dir, 'logs'), 'blocked');
    const prepared = await prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id });
    const result = await sendConnectionRequest(deps, { approvalId: prepared.approvalId });
    expect(result.status).toBe('sent');
    expect(deps.store.listInteractions({ personId: person.id, type: 'invite_sent' })).toHaveLength(1);
    expect(deps.store.getApproval(prepared.approvalId).settledAs).toBe('sent');
  });

  it('an ambiguous message still reports AMBIGUOUS_WRITE (not a log error) when the log cannot be written', async () => {
    const { campaign, person } = seed(true);
    fs.writeFileSync(path.join(dir, 'logs'), 'blocked');
    const prepared = await prepareMessage(deps, { personId: person.id, campaignId: campaign.id, text: 'Hello there Dana, a note.' });
    messageStatus = 'ambiguous';
    await expect(sendMessage(deps, { approvalId: prepared.approvalId })).rejects.toMatchObject({ code: 'AMBIGUOUS_WRITE' });
    expect(deps.store.messagesTo(person.id)).toHaveLength(1);
  });
});
