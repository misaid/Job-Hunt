import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Approval } from '../../src/types.js';

let dir: string;
let store: Store;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => new Date('2026-11-24T15:00:00Z') });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const TEXT = 'Hi Dana, I saw your post on platform teams and would love to compare notes.';

function seed(opts: { settle?: Approval['settledAs'] | 'none'; error?: string; outcome?: 'ok' | 'error'; stage?: 'follow_up'; variant?: string } = {}) {
  const person = store.upsertPerson({ profileSlug: 'dana', name: 'Dana Reed', headline: '', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/dana/', degree: 1 });
  const campaign = store.createCampaign({ company: 'Acme', roleTitle: 'Engineer' });
  const approval = store.createApproval({
    kind: 'message',
    payload: { personId: person.id, profileSlug: 'dana', text: TEXT, campaignId: campaign.id, ...(opts.stage ? { stage: opts.stage } : {}) },
    preview: TEXT,
  });
  store.appendInteraction({ type: 'message_prepared', personId: person.id, approvalId: approval.id, campaignId: campaign.id, ...(opts.variant ? { variant: opts.variant } : {}) });
  const sent = store.appendInteraction({
    type: 'message_sent', personId: person.id, approvalId: approval.id, campaignId: campaign.id, text: TEXT,
    outcome: opts.outcome ?? 'error', ...((opts.outcome ?? 'error') === 'error' ? { error: opts.error ?? 'ambiguous' } : {}),
  });
  const settle = opts.settle ?? 'unconfirmed';
  if (settle !== 'none') store.settleApproval(approval.id, settle);
  return { person, campaign, approval, sent };
}

describe('confirmUnconfirmedMessage', () => {
  it('repairs the error row in place, settles the approval sent and leaves a note', () => {
    const { person, campaign, approval, sent } = seed();
    const settledAt = store.getApproval(approval.id).settledAt;
    const repaired = store.confirmUnconfirmedMessage(sent.id);
    expect(repaired.id).toBe(sent.id);
    expect(repaired.at).toBe(sent.at);
    expect(repaired.text).toBe(TEXT);
    expect(repaired.approvalId).toBe(approval.id);
    expect(repaired.outcome).toBe('ok');
    expect('error' in repaired).toBe(false);
    const stored = store.raw().interactions.find((i) => i.id === sent.id)!;
    expect(stored.outcome).toBe('ok');
    expect('error' in stored).toBe(false);
    expect(store.getApproval(approval.id).settledAs).toBe('sent');
    expect(store.getApproval(approval.id).settledAt).toBe(settledAt);
    expect(store.listInteractions({ personId: person.id, type: 'message_sent' })).toHaveLength(1);
    const notes = store.listInteractions({ personId: person.id, type: 'note' });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ text: 'Confirmed from the inbox: the message is in the conversation.', campaignId: campaign.id, outcome: 'ok' });
  });

  it('accepts an unconfirmed error as well as an ambiguous one', () => {
    const { sent } = seed({ error: 'unconfirmed' });
    expect(store.confirmUnconfirmedMessage(sent.id).outcome).toBe('ok');
  });

  it('copies the variant from the prepared message and the stage from the approval', () => {
    const { sent } = seed({ variant: 'var_m1', stage: 'follow_up' });
    const repaired = store.confirmUnconfirmedMessage(sent.id);
    expect(repaired.variant).toBe('var_m1');
    expect(repaired.stage).toBe('follow_up');
  });

  it('leaves variant and stage off when the send had neither', () => {
    const { sent } = seed();
    const repaired = store.confirmUnconfirmedMessage(sent.id);
    expect('variant' in repaired).toBe(false);
    expect('stage' in repaired).toBe(false);
  });

  const refuses = (id: string) => {
    const before = structuredClone(store.raw());
    expect(() => store.confirmUnconfirmedMessage(id)).toThrowError(expect.objectContaining({ code: 'INVALID_INPUT' }));
    expect(store.raw()).toEqual(before);
  };

  it('refuses an already-OK send', () => {
    const { sent } = seed({ outcome: 'ok', settle: 'sent' });
    refuses(sent.id);
  });

  it('refuses when the approval was settled sent or not_sent', () => {
    refuses(seed({ settle: 'sent' }).sent.id);
  });

  it('refuses when the approval was settled not_sent', () => {
    refuses(seed({ settle: 'not_sent' }).sent.id);
  });

  it('refuses when the approval was never settled', () => {
    refuses(seed({ settle: 'none' }).sent.id);
  });

  it('refuses an error row that is neither ambiguous nor unconfirmed', () => {
    refuses(seed({ error: 'boom' }).sent.id);
  });

  it('refuses an unknown id', () => {
    seed();
    refuses('int_missing');
  });

  it('refuses an interaction that is not a message_sent', () => {
    const { person, approval } = seed();
    const other = store.appendInteraction({ type: 'invite_sent', personId: person.id, approvalId: approval.id, outcome: 'error', error: 'ambiguous' });
    refuses(other.id);
  });

  it('refuses a second confirmation of the same send', () => {
    const { sent } = seed();
    store.confirmUnconfirmedMessage(sent.id);
    refuses(sent.id);
    expect(store.raw().interactions.filter((i) => i.type === 'note')).toHaveLength(1);
  });
});
