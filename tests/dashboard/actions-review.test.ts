import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import { BrowserMutex } from '../../src/runtime/browser-mutex.js';
import { createDashboardActions, textHash } from '../../src/dashboard/actions-impl.js';
import { prepareMessage } from '../../src/tools/actions.js';

let dir: string;
let deps: Deps;
let clock: Date;
let personId: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  clock = new Date('2026-10-19T12:00:00Z');
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock });
  deps = { store, browser: {} as never, config: { dataDir: dir, requireHumanizer: false } as never, now: () => clock, sleep: async () => undefined, random: () => 0.5 };
  const person = store.upsertPerson({
    profileSlug: 'dana', name: 'Dana Reed', headline: 'Engineer', company: 'Acme',
    profileUrl: 'https://www.linkedin.com/in/dana/', degree: 1,
  });
  personId = person.id;
  store.setPersonRelationship(person.id, 'connected', 1);
  store.appendInteraction({ type: 'message_sent', personId, text: 'Hi Dana, earlier note' });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const make = () => createDashboardActions(deps, { mutex: new BrowserMutex() });
const codes = (t: string) => make().checkDraft(personId, t).problems.map((p) => p.code);

describe('checkDraft', () => {
  it('collects every problem for Hi [name]', () => {
    const res = make().checkDraft(personId, 'Hi [name]');
    expect(res.ok).toBe(false);
    expect(codes('Hi [name]')).toEqual(expect.arrayContaining(['FORBIDDEN_CHARACTERS', 'UNRESOLVED_PLACEHOLDER']));
    expect(res.problems.find((p) => p.code === 'FORBIDDEN_CHARACTERS')?.message).toContain('Remove [ ] from the message');
  });
  it('flags too long with count and limit', () => {
    const res = make().checkDraft(personId, 'a'.repeat(2000));
    expect(res.problems.map((p) => p.code)).toContain('TOO_LONG');
    expect(res.charCount).toBe(2000);
    expect(res.limit).toBe(deps.store.getSettings().messageMaxChars);
  });
  it('flags a duplicate of a sent message', () => {
    expect(codes('Hi Dana, earlier note')).toEqual(['DUPLICATE']);
  });
  it('flags empty text only', () => {
    expect(codes('   ')).toEqual(['EMPTY']);
  });
  it('flags quiet hours and rate limit', () => {
    deps.store.updateSettings({ quietHoursEnabled: true, quietHoursStartHour: 0, quietHoursEndHour: 0, timezone: 'UTC' });
    expect(codes('Hello there')).toContain('QUIET_HOURS');
    deps.store.updateSettings({ quietHoursEnabled: false, messagesPerDay: 1 });
    expect(codes('Hello there')).toContain('RATE_LIMITED');
  });
  it('passes clean text and writes nothing', () => {
    const before = JSON.stringify(deps.store.raw());
    const res = make().checkDraft(personId, 'Thanks Dana, happy to talk.');
    expect(res).toMatchObject({ ok: true, problems: [] });
    expect(JSON.stringify(deps.store.raw())).toBe(before);
  });
});

describe('review', () => {
  it('does not apply the humanizer gate to text the owner typed', async () => {
    deps.config = { dataDir: dir, jobhuntDir: path.join(dir, 'jh'), requireHumanizer: true } as never;
    const res = await make().review(personId, 'Thanks Dana, happy to talk.');
    expect(res.approvalId).toBeTruthy();
  });

  it('stores the exact text and returns the recipient block', async () => {
    const text = '  Thanks Dana,\n happy to talk. é ';
    const res = await make().review(personId, text);
    expect(deps.store.getApproval(res.approvalId).payload.text).toBe(text);
    expect(res.text).toBe(text);
    expect(res.textHash).toBe(textHash(text));
    expect(res.recipient).toEqual({ personId, name: 'Dana Reed', profileUrl: 'https://www.linkedin.com/in/dana/', mediaKey: null });
    expect(res.checks.length).toBeGreaterThan(2);
    expect(res.expiresAt).toBe(deps.store.getApproval(res.approvalId).expiresAt);
  });
  it('carries the media key when a photo exists', async () => {
    deps.store.upsertMedia({ kind: 'person', key: 'dana', file: 'people/dana.jpg', source: 'search' });
    const res = await make().review(personId, 'Hello Dana');
    expect(res.recipient.mediaKey).toBe('dana');
  });
  it('cancels the earlier dashboard approval on a second review', async () => {
    const a = make();
    const first = await a.review(personId, 'First version');
    const second = await a.review(personId, 'Second version');
    expect(deps.store.getApproval(first.approvalId).canceledAt).toBeTruthy();
    expect(deps.store.getApproval(second.approvalId).canceledAt).toBeUndefined();
  });
  it('never cancels an approval an AI client made', async () => {
    const ai = await prepareMessage(deps, { personId, text: 'From the AI client' });
    await make().review(personId, 'Dashboard text');
    expect(deps.store.getApproval(ai.approvalId).canceledAt).toBeUndefined();
  });
  it('bad text throws and leaves the earlier approval and store alone', async () => {
    const a = make();
    const good = await a.review(personId, 'Good text');
    const before = JSON.stringify(deps.store.raw());
    await expect(a.review(personId, 'Hi [name]')).rejects.toMatchObject({ code: 'FORBIDDEN_CHARACTERS' });
    expect(JSON.stringify(deps.store.raw())).toBe(before);
    expect(deps.store.getApproval(good.approvalId).canceledAt).toBeUndefined();
  });
});

describe('review with a variant', () => {
  const campaignTarget = (): string => {
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
    deps.store.upsertTarget(campaign.id, personId, 70, {
      functionRelevance: 40, persona: 18, personaKind: 'peer', degreeBonus: 8, mutualBonus: 4, unknownTitlePenalty: 0, total: 70,
    });
    deps.store.appendInteraction({ type: 'invite_sent', personId, campaignId: campaign.id });
    return campaign.id;
  };

  it('review with a variantId stores it on the message_prepared interaction', async () => {
    const v = deps.store.saveVariant({ name: 'v', stage: 'first_message', template: 'Hi [first name]' });
    const res = await make().review(personId, 'Thanks Dana, happy to talk.', v.id);
    const prepared = deps.store.listInteractions({ personId, type: 'message_prepared' }).find((i) => i.approvalId === res.approvalId);
    expect(prepared?.variant).toBe(v.id);
  });

  it('accepts a variant code as well as an id', async () => {
    const v = deps.store.saveVariant({ name: 'v', stage: 'first_message', template: 'Hi [first name]' });
    const res = await make().review(personId, 'Thanks Dana, happy to talk.', v.code);
    const prepared = deps.store.listInteractions({ personId, type: 'message_prepared' }).find((i) => i.approvalId === res.approvalId);
    expect(prepared?.variant).toBe(v.id);
  });

  it('without a variantId no variant is recorded', async () => {
    const res = await make().review(personId, 'Thanks Dana, happy to talk.');
    const prepared = deps.store.listInteractions({ personId, type: 'message_prepared' }).find((i) => i.approvalId === res.approvalId);
    expect(prepared?.variant).toBeUndefined();
  });

  it('after the send the target\'s variant is that id', async () => {
    const campaignId = campaignTarget();
    const v = deps.store.saveVariant({ name: 'v', stage: 'first_message', template: 'Hi [first name]' });
    deps.browser = { sendMessage: async () => ({ status: 'sent' }) } as never;
    const a = make();
    const res = await a.review(personId, 'Thanks Dana, happy to talk.', v.id);
    await a.send({ approvalId: res.approvalId, personId, textHash: res.textHash });
    expect(deps.store.getTarget(campaignId, personId)?.variant).toBe(v.id);
    expect(deps.store.listInteractions({ personId, type: 'message_sent' }).find((i) => i.approvalId === res.approvalId)?.variant).toBe(v.id);
  });

  it('review with an unknown variantId is NOT_FOUND and creates no approval', async () => {
    const before = JSON.stringify(deps.store.raw());
    await expect(make().review(personId, 'Thanks Dana, happy to talk.', 'nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(JSON.stringify(deps.store.raw())).toBe(before);
  });

  it('an unknown variantId cancels no earlier approval', async () => {
    const a = make();
    const good = await a.review(personId, 'Good text');
    const before = JSON.stringify(deps.store.raw());
    await expect(a.review(personId, 'Better text', 'nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(JSON.stringify(deps.store.raw())).toBe(before);
    expect(deps.store.getApproval(good.approvalId).canceledAt).toBeUndefined();
  });
});
