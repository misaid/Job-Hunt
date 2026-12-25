import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteStateStore } from '../../src/store/sqlite-state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import { prepareConnectionRequest, prepareMessage, sendConnectionRequest, sendMessage } from '../../src/tools/actions.js';
import { BrowserMutex } from '../../src/runtime/browser-mutex.js';
import { createDashboardActions } from '../../src/dashboard/actions-impl.js';
import { testDeps } from '../helpers/deps.js';

// A recording fake browser; nothing here can reach LinkedIn.
let dir: string;
let deps: Deps;
let sent: string[];
let onSleep: () => void;
let hold: Promise<void> | null;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-guards-'));
  sent = [];
  onSleep = () => undefined;
  hold = null;
  const now = () => new Date('2026-10-19T12:00:00Z');
  const store = new Store({ stateFile: new SqliteStateStore(path.join(dir, 'state.db')), now });
  deps = testDeps({
    store,
    browser: {
      sendInvite: async (slug: string) => { sent.push(`invite:${slug}`); return { status: 'sent' }; },
      sendMessage: async (slug: string, text: string) => { if (hold) await hold; sent.push(`message:${slug}:${text}`); return { status: 'sent' }; },
    },
    config: { dataDir: dir, requireHumanizer: false },
    now,
    sleep: async () => { onSleep(); },
  });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function seed(relationship: 'none' | 'connected') {
  const person = deps.store.upsertPerson({
    profileSlug: 'dana', name: 'Dana', headline: 'Engineer', company: 'Acme',
    profileUrl: 'https://www.linkedin.com/in/dana/', degree: relationship === 'connected' ? 1 : 2,
  });
  if (relationship === 'connected') deps.store.setPersonRelationship(person.id, 'connected', 1);
  return person;
}

describe('a cancel that lands during the pacing delay', () => {
  it('stops a plain sendMessage: APPROVAL_CANCELED, no browser call, not used', async () => {
    const person = seed('connected');
    const prepared = await prepareMessage(deps, { personId: person.id, text: 'Hello Dana' });
    onSleep = () => { deps.store.cancelApproval(prepared.approvalId); };
    await expect(sendMessage(deps, { approvalId: prepared.approvalId })).rejects.toMatchObject({ code: 'APPROVAL_CANCELED' });
    expect(sent).toEqual([]);
    expect(deps.store.getApproval(prepared.approvalId).usedAt).toBeUndefined();
  });

  it('stops a connection request the same way', async () => {
    const person = seed('none');
    const prepared = await prepareConnectionRequest(deps, { personId: person.id, note: 'Hi Dana' });
    onSleep = () => { deps.store.cancelApproval(prepared.approvalId); };
    await expect(sendConnectionRequest(deps, { approvalId: prepared.approvalId })).rejects.toMatchObject({ code: 'APPROVAL_CANCELED' });
    expect(sent).toEqual([]);
    expect(deps.store.getApproval(prepared.approvalId).usedAt).toBeUndefined();
  });

  it('stops a dashboard send: APPROVAL_CANCELED, no browser call, not used, busy released', async () => {
    const person = seed('connected');
    const busy: boolean[] = [];
    const a = createDashboardActions(deps, { mutex: new BrowserMutex(), setBusy: (b) => { busy.push(b); } });
    const r = await a.review(person.id, 'Hello Dana');
    onSleep = () => { deps.store.cancelApproval(r.approvalId); };
    await expect(a.send({ approvalId: r.approvalId, personId: person.id, textHash: r.textHash })).rejects.toMatchObject({ code: 'APPROVAL_CANCELED' });
    expect(sent).toEqual([]);
    expect(deps.store.getApproval(r.approvalId).usedAt).toBeUndefined();
    expect(busy).toEqual([true, false]);
  });
});

describe('the same text to the same person from two clients', () => {
  it('only the first consume sends; the other is DUPLICATE_MESSAGE and stays unused', async () => {
    const person = seed('connected');
    const mutex = new BrowserMutex();
    const dash = createDashboardActions(deps, { mutex });
    const r = await dash.review(person.id, 'Hello Dana');
    const ai = await prepareMessage(deps, { personId: person.id, text: 'Hello  Dana' });
    let release!: () => void;
    hold = new Promise((res) => { release = res; });
    const first = dash.send({ approvalId: r.approvalId, personId: person.id, textHash: r.textHash });
    await new Promise((res) => setTimeout(res, 10));
    // The dashboard's approval is consumed and its browser call is in flight; nothing is recorded yet.
    expect(deps.store.getApproval(r.approvalId).usedAt).toBeTruthy();
    expect(deps.store.messagesTo(person.id)).toEqual([]);
    // Sends are serialized: the second queues behind the first instead of racing it, and by the time
    // it runs the first's message_sent is recorded, so it is refused as a duplicate and stays unused.
    const second = sendMessage(deps, { approvalId: ai.approvalId });
    const secondOutcome = expect(second).rejects.toMatchObject({ code: 'DUPLICATE_MESSAGE' });
    await new Promise((res) => setTimeout(res, 10));
    expect(deps.store.getApproval(ai.approvalId).usedAt).toBeUndefined();
    release();
    await expect(first).resolves.toMatchObject({ status: 'sent' });
    await secondOutcome;
    expect(deps.store.getApproval(ai.approvalId).usedAt).toBeUndefined();
    expect(sent).toEqual(['message:dana:Hello Dana']);
  });

  it('a known-not-sent failure frees the text for a new approval', async () => {
    const person = seed('connected');
    const first = await prepareMessage(deps, { personId: person.id, text: 'Hello Dana' });
    const original = deps.browser.sendMessage;
    (deps.browser as { sendMessage: unknown }).sendMessage = async () => {
      const { AppError } = await import('../../src/errors.js');
      throw new AppError('WRONG_RECIPIENT', 'not Dana', 'retry');
    };
    await expect(sendMessage(deps, { approvalId: first.approvalId })).rejects.toMatchObject({ code: 'WRONG_RECIPIENT' });
    (deps.browser as { sendMessage: unknown }).sendMessage = original;
    const again = await prepareMessage(deps, { personId: person.id, text: 'Hello Dana' });
    await expect(sendMessage(deps, { approvalId: again.approvalId })).resolves.toMatchObject({ status: 'sent' });
    expect(sent).toEqual(['message:dana:Hello Dana']);
  });
});

describe('look-alike brackets on every send path', () => {
  it('prepare_message, dashboard checkDraft and dashboard review all refuse ⟨ ⟩ and ‹', async () => {
    const person = seed('connected');
    for (const text of ['Hi ⟨Dana⟩', 'Hi ‹Dana', 'Hi 【Dana】']) {
      await expect(prepareMessage(deps, { personId: person.id, text })).rejects.toMatchObject({ code: 'FORBIDDEN_CHARACTERS' });
      const actions = createDashboardActions(deps, { mutex: new BrowserMutex() });
      expect(actions.checkDraft(person.id, text).problems.map((p) => p.code)).toContain('FORBIDDEN_CHARACTERS');
      await expect(actions.review(person.id, text)).rejects.toMatchObject({ code: 'FORBIDDEN_CHARACTERS' });
    }
    expect(deps.store.listApprovals()).toEqual([]);
    expect(sent).toEqual([]);
  });
});
