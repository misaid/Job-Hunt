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
