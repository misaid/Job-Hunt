import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import { consumeApproval } from '../../src/domain/approvals.js';
import { prepareConnectionRequest, prepareMessage, sendMessage } from '../../src/tools/actions.js';
import { reconcileInterruptedSends } from '../../src/runtime/reconcile.js';
import { actionLogPath, readActionLog } from '../../src/tools/log.js';
import { AppError } from '../../src/errors.js';

let dir: string;
let statePath: string;
let clock: Date;
let notSent: AppError | null;

function open(): Deps {
  const store = new Store({ stateFile: new StateFile(statePath), now: () => clock });
  return {
    store,
    browser: {
      sendInvite: async () => { if (notSent) throw notSent; return { status: 'sent' }; },
      sendMessage: async () => { if (notSent) throw notSent; return { status: 'sent' }; },
    } as never,
    config: { dataDir: dir, requireHumanizer: false } as never,
    now: () => clock,
    sleep: async () => undefined,
    random: () => 0.5,
  } as Deps;
}

const breakdown = { functionRelevance: 1, persona: 1, personaKind: 'peer' as const, degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 2 };

function seed(deps: Deps, connected: boolean) {
  const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'x' });
  const person = deps.store.upsertPerson({ profileSlug: 'dana', name: 'Dana', headline: 'Eng', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/dana/', degree: connected ? 1 : 2 });
  if (connected) deps.store.setPersonRelationship(person.id, 'connected', 1);
  deps.store.upsertTarget(campaign.id, person.id, 5, breakdown);
  return { campaign, person };
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  statePath = path.join(dir, 'state.json');
  clock = new Date('2026-10-19T12:00:00Z');
  notSent = null;
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('consuming an approval is a durable send start', () => {
  it('writes sendStartedAt in the same update as usedAt, before the browser runs', async () => {
    const deps = open();
    const { campaign, person } = seed(deps, false);
    const prepared = await prepareConnectionRequest(deps, { personId: person.id, campaignId: campaign.id });
    const consumed = consumeApproval(deps.store, prepared.approvalId, clock);
    expect(consumed.sendStartedAt).toBe(consumed.usedAt);
    // Re-read from disk: it is persisted, not only cached.
    expect(open().store.getApproval(prepared.approvalId)).toMatchObject({ sendStartedAt: clock.toISOString() });
  });

  it('settles every normal outcome, so nothing is left for startup to flag', async () => {
    const deps = open();
    const { campaign, person } = seed(deps, true);
    const sentMsg = await prepareMessage(deps, { personId: person.id, campaignId: campaign.id, text: 'Hello there Dana, a note.' });
    await sendMessage(deps, { approvalId: sentMsg.approvalId });
    notSent = new AppError('WRONG_RECIPIENT', 'not Dana', 'retry');
    const refused = await prepareMessage(deps, { personId: person.id, campaignId: campaign.id, text: 'Another message for Dana.' });
    await expect(sendMessage(deps, { approvalId: refused.approvalId })).rejects.toMatchObject({ code: 'WRONG_RECIPIENT' });
    expect(deps.store.getApproval(sentMsg.approvalId)).toMatchObject({ settledAs: 'sent' });
    expect(deps.store.getApproval(refused.approvalId)).toMatchObject({ settledAs: 'not_sent' });
    expect(reconcileInterruptedSends(deps)).toEqual([]);
  });
});

describe('crash recovery', () => {
  it('turns an invite whose process died mid-send into an unconfirmed write', async () => {
    const first = open();
    const { campaign, person } = seed(first, false);
    const prepared = await prepareConnectionRequest(first, { personId: person.id, campaignId: campaign.id, note: 'Hi Dana' });
    // The crash: consumed, the browser may have clicked, nothing was recorded.
    consumeApproval(first.store, prepared.approvalId, clock);

    // A new process opens the same state file.
    clock = new Date('2026-10-19T12:05:00Z');
    const restarted = open();
    expect(restarted.store.listInteractions({ type: 'invite_sent' })).toHaveLength(0);
    const interrupted = reconcileInterruptedSends(restarted);

    expect(interrupted).toEqual([expect.objectContaining({ approvalId: prepared.approvalId, kind: 'invite', personId: person.id, campaignId: campaign.id })]);
    expect(restarted.store.listInteractions({ personId: person.id, type: 'invite_sent' })).toMatchObject([{ outcome: 'error', error: 'unconfirmed', approvalId: prepared.approvalId }]);
    expect(restarted.store.getTarget(campaign.id, person.id)?.status).toBe('unknown');
    expect(restarted.store.getApproval(prepared.approvalId)).toMatchObject({ settledAs: 'unconfirmed' });
    expect(readActionLog(actionLogPath(restarted.config))).toEqual([expect.objectContaining({ code: 'AMBIGUOUS_WRITE', detail: expect.stringContaining('interrupted') })]);
    // It cannot be prepared again (the person reads as pending) and it counts toward the cap.
    await expect(prepareConnectionRequest(restarted, { personId: person.id })).rejects.toMatchObject({ code: 'ALREADY_PENDING' });
    expect(restarted.store.countInteractions('invite_sent', new Date(clock.getTime() - 86_400_000))).toBe(1);
  });

  it('records an interrupted message with its text, so the same text is refused as a duplicate', async () => {
    const first = open();
    const { campaign, person } = seed(first, true);
    const prepared = await prepareMessage(first, { personId: person.id, campaignId: campaign.id, text: 'Hello there Dana, a note.' });
    consumeApproval(first.store, prepared.approvalId, clock);

    const restarted = open();
    reconcileInterruptedSends(restarted);
    expect(restarted.store.messagesTo(person.id)).toMatchObject([{ outcome: 'error', error: 'unconfirmed', text: 'Hello there Dana, a note.' }]);
    await expect(prepareMessage(restarted, { personId: person.id, campaignId: campaign.id, text: 'Hello there Dana, a note.' })).rejects.toMatchObject({ code: 'DUPLICATE_MESSAGE' });
  });

  it('is idempotent and does not flag approvals from before sendStartedAt existed', async () => {
    const first = open();
    const { campaign, person } = seed(first, false);
    const prepared = await prepareConnectionRequest(first, { personId: person.id, campaignId: campaign.id });
    consumeApproval(first.store, prepared.approvalId, clock);
    first.store.update((doc) => {
      doc.approvals.push({ id: 'apr_legacy', kind: 'invite', payload: { personId: person.id, profileSlug: 'dana' }, preview: 'x', createdAt: clock.toISOString(), expiresAt: clock.toISOString(), usedAt: clock.toISOString() });
    });
    const restarted = open();
    expect(reconcileInterruptedSends(restarted)).toHaveLength(1);
    expect(reconcileInterruptedSends(restarted)).toEqual([]);
    expect(restarted.store.listInteractions({ type: 'invite_sent' })).toHaveLength(1);
  });

  it('just closes an approval whose outcome was recorded before the process ended', async () => {
    const first = open();
    const { campaign, person } = seed(first, false);
    const prepared = await prepareConnectionRequest(first, { personId: person.id, campaignId: campaign.id });
    consumeApproval(first.store, prepared.approvalId, clock);
    first.store.appendInteraction({ type: 'invite_sent', personId: person.id, approvalId: prepared.approvalId, campaignId: campaign.id });
    const restarted = open();
    expect(reconcileInterruptedSends(restarted)).toEqual([]);
    expect(restarted.store.getApproval(prepared.approvalId)).toMatchObject({ settledAs: 'sent' });
    expect(restarted.store.listInteractions({ type: 'invite_sent' })).toHaveLength(1);
  });
});
