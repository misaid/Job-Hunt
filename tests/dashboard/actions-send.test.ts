import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import { BrowserMutex } from '../../src/runtime/browser-mutex.js';
import { createDashboardActions, textHash } from '../../src/dashboard/actions-impl.js';
import { startDashboardServer, type DashboardServer } from '../../src/dashboard/server.js';
import { loadConfig } from '../../src/config.js';
import { AppError } from '../../src/errors.js';

// Never a real browser: every send goes to this recorder.
type Outcome = { status: 'sent' | 'ambiguous' } | Error;
let dir: string;
let deps: Deps;
let clock: Date;
let personId: string;
let calls: Array<{ slug: string; text: string; name: string }>;
let next: Outcome | (() => Promise<{ status: 'sent' | 'ambiguous' }>);
let busy: boolean[];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-send-'));
  clock = new Date('2026-10-19T12:00:00Z');
  calls = [];
  busy = [];
  next = { status: 'sent' };
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock });
  const browser = {
    sendMessage: async (slug: string, text: string, name: string) => {
      calls.push({ slug, text, name });
      if (typeof next === 'function') return next();
      if (next instanceof Error) throw next;
      return next;
    },
  };
  deps = { store, browser: browser as never, config: { dataDir: dir, jobhuntDir: dir, requireHumanizer: false } as never, now: () => clock, sleep: async () => undefined, random: () => 0.5 };
  const person = store.upsertPerson({
    profileSlug: 'dana', name: 'Dana Reed', headline: 'Engineer', company: 'Acme',
    profileUrl: 'https://www.linkedin.com/in/dana/', degree: 1,
  });
  personId = person.id;
  store.setPersonRelationship(person.id, 'connected', 1);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const make = (mutex = new BrowserMutex()) =>
  createDashboardActions(deps, { mutex, setBusy: (b) => { busy.push(b); } });

const setApprovalText = (id: string, text: string): void => {
  deps.store.update((doc) => {
    const a = doc.approvals.find((x) => x.id === id);
    if (a) a.payload.text = text;
  });
};

describe('send', () => {
  it('sends the approved text to the approved slug once and returns sent', async () => {
    const a = make();
    const r = await a.review(personId, 'Thanks Dana, happy to talk.');
    const res = await a.send({ approvalId: r.approvalId, personId, textHash: r.textHash });
    expect(calls).toEqual([{ slug: 'dana', text: 'Thanks Dana, happy to talk.', name: 'Dana Reed' }]);
    expect(res.status).toBe('sent');
    const sent = deps.store.listInteractions({ personId, type: 'message_sent' }).find((i) => i.approvalId === r.approvalId);
    expect(res.interactionAt).toBe(sent?.at);
    expect(deps.store.getApproval(r.approvalId).usedAt).toBeTruthy();
    expect(busy).toEqual([true, false]);
  });

  it('rejects a wrong textHash with REVIEW_STALE and never calls the browser', async () => {
    const a = make();
    const r = await a.review(personId, 'Hello Dana');
    await expect(a.send({ approvalId: r.approvalId, personId, textHash: textHash('Hello Dana!') })).rejects.toMatchObject({ code: 'REVIEW_STALE' });
    expect(calls).toEqual([]);
    expect(busy).toEqual([]);
    expect(deps.store.getApproval(r.approvalId).usedAt).toBeUndefined();
  });

  it('rejects a wrong personId with RECIPIENT_MISMATCH and never calls the browser', async () => {
    const a = make();
    const other = deps.store.upsertPerson({ profileSlug: 'sam', name: 'Sam Lee', headline: 'PM', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/sam/', degree: 1 });
    deps.store.setPersonRelationship(other.id, 'connected', 1);
    const r = await a.review(personId, 'Hello Dana');
    await expect(a.send({ approvalId: r.approvalId, personId: other.id, textHash: r.textHash })).rejects.toMatchObject({ code: 'RECIPIENT_MISMATCH' });
    expect(calls).toEqual([]);
    expect(busy).toEqual([]);
  });

  it('checks the recipient before the text when both are wrong', async () => {
    const a = make();
    const r = await a.review(personId, 'Hello Dana');
    await expect(a.send({ approvalId: r.approvalId, personId: 'per_other', textHash: 'nope' })).rejects.toMatchObject({ code: 'RECIPIENT_MISMATCH' });
    expect(calls).toEqual([]);
  });

  it('rejects a recipient whose saved slug no longer matches the approval', async () => {
    const a = make();
    const r = await a.review(personId, 'Hello Dana');
    deps.store.update((doc) => {
      const ap = doc.approvals.find((x) => x.id === r.approvalId);
      if (ap) ap.payload.profileSlug = 'someone-else';
    });
    await expect(a.send({ approvalId: r.approvalId, personId, textHash: r.textHash })).rejects.toMatchObject({ code: 'RECIPIENT_MISMATCH' });
    expect(calls).toEqual([]);
  });

  it('rejects an invitation approval without a browser call', async () => {
    const a = make();
    const inv = deps.store.createApproval({ kind: 'invite', payload: { personId, profileSlug: 'dana', note: 'hi' }, preview: 'Invite', ttlMs: 60_000 });
    await expect(a.send({ approvalId: inv.id, personId, textHash: textHash('hi') })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(calls).toEqual([]);
  });

  it('two concurrent sends of one approval make exactly one browser call', async () => {
    const a = make();
    const r = await a.review(personId, 'Hello Dana');
    const input = { approvalId: r.approvalId, personId, textHash: r.textHash };
    const results = await Promise.allSettled([a.send(input), a.send(input)]);
    expect(calls).toHaveLength(1);
    const codes = results.map((x) => (x.status === 'rejected' ? (x.reason as AppError).code : x.value.status));
    expect(codes).toContain('sent');
    expect(codes.filter((c) => c === 'IN_FLIGHT' || c === 'APPROVAL_USED')).toHaveLength(1);
    // A later retry is refused by the single-use approval.
    await expect(a.send(input)).rejects.toMatchObject({ code: 'APPROVAL_USED' });
    expect(calls).toHaveLength(1);
  });

  it('checks recipient and text before the in-flight guard and before setBusy', async () => {
    let release!: () => void;
    next = () => new Promise((resolve) => { release = () => resolve({ status: 'sent' }); });
    const a = make();
    const r = await a.review(personId, 'Hello Dana');
    const first = a.send({ approvalId: r.approvalId, personId, textHash: r.textHash });
    await new Promise((res) => setTimeout(res, 10));
    expect(calls).toHaveLength(1);
    expect(busy).toEqual([true]);
    await expect(a.send({ approvalId: r.approvalId, personId: 'per_other', textHash: r.textHash })).rejects.toMatchObject({ code: 'RECIPIENT_MISMATCH' });
    await expect(a.send({ approvalId: r.approvalId, personId, textHash: 'stale' })).rejects.toMatchObject({ code: 'REVIEW_STALE' });
    await expect(a.send({ approvalId: r.approvalId, personId, textHash: r.textHash })).rejects.toMatchObject({ code: 'IN_FLIGHT' });
    expect(busy).toEqual([true]);
    release();
    await expect(first).resolves.toMatchObject({ status: 'sent' });
    expect(busy).toEqual([true, false]);
    expect(calls).toHaveLength(1);
  });

  it('a send after a repeated review rejects APPROVAL_CANCELED', async () => {
    const a = make();
    const first = await a.review(personId, 'First version');
    await a.review(personId, 'Second version');
    await expect(a.send({ approvalId: first.approvalId, personId, textHash: first.textHash })).rejects.toMatchObject({ code: 'APPROVAL_CANCELED' });
    expect(calls).toEqual([]);
  });

  it('an approval whose text changed in the store after review rejects REVIEW_STALE', async () => {
    const a = make();
    const r = await a.review(personId, 'Hello Dana');
    setApprovalText(r.approvalId, 'Hello Dana, send me money');
    await expect(a.send({ approvalId: r.approvalId, personId, textHash: r.textHash })).rejects.toMatchObject({ code: 'REVIEW_STALE' });
    expect(calls).toEqual([]);
  });

  it('text with { that reached an approval is still refused by sendMessage', async () => {
    const a = make();
    const r = await a.review(personId, 'Hello Dana');
    setApprovalText(r.approvalId, 'Hello {name}');
    await expect(a.send({ approvalId: r.approvalId, personId, textHash: textHash('Hello {name}') })).rejects.toMatchObject({ code: 'FORBIDDEN_CHARACTERS' });
    expect(calls).toEqual([]);
    expect(busy).toEqual([true, false]);
  });

  it('an expired approval is refused without a browser call', async () => {
    const a = make();
    const r = await a.review(personId, 'Hello Dana');
    clock = new Date(new Date(r.expiresAt).getTime() + 1000);
    await expect(a.send({ approvalId: r.approvalId, personId, textHash: r.textHash })).rejects.toMatchObject({ code: 'APPROVAL_EXPIRED' });
    expect(calls).toEqual([]);
    expect(busy).toEqual([true, false]);
  });

  it('an unknown approval is NOT_FOUND without a browser call', async () => {
    await expect(make().send({ approvalId: 'apr_nope', personId, textHash: 'x' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(calls).toEqual([]);
    expect(busy).toEqual([]);
  });

  it('an ambiguous outcome is AMBIGUOUS_WRITE with the do-not-retry remedy and releases busy', async () => {
    next = { status: 'ambiguous' };
    const a = make();
    const r = await a.review(personId, 'Hello Dana');
    const err = await a.send({ approvalId: r.approvalId, personId, textHash: r.textHash }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('AMBIGUOUS_WRITE');
    expect((err as AppError).remedy).toContain('Do not retry this approval.');
    expect(busy).toEqual([true, false]);
    expect(calls).toHaveLength(1);
    await expect(a.send({ approvalId: r.approvalId, personId, textHash: r.textHash })).rejects.toMatchObject({ code: 'APPROVAL_USED' });
    expect(calls).toHaveLength(1);
  });

  it('a thrown browser error becomes AMBIGUOUS_WRITE and releases busy', async () => {
    next = new Error('page crashed');
    const a = make();
    const r = await a.review(personId, 'Hello Dana');
    await expect(a.send({ approvalId: r.approvalId, personId, textHash: r.textHash })).rejects.toMatchObject({ code: 'AMBIGUOUS_WRITE' });
    expect(busy).toEqual([true, false]);
  });

  it('BROWSER_BUSY releases busy and never calls the browser', async () => {
    const mutex = new BrowserMutex({ waitMs: 20 });
    const a = make(mutex);
    const r = await a.review(personId, 'Hello Dana');
    let unblock!: () => void;
    const holding = mutex.run('readThread', () => new Promise<void>((res) => { unblock = res; }));
    await expect(a.send({ approvalId: r.approvalId, personId, textHash: r.textHash })).rejects.toMatchObject({ code: 'BROWSER_BUSY' });
    expect(busy).toEqual([true, false]);
    expect(calls).toEqual([]);
    unblock();
    await holding;
    // Nothing was consumed, so the same approval still sends once the browser is free.
    await expect(a.send({ approvalId: r.approvalId, personId, textHash: r.textHash })).resolves.toMatchObject({ status: 'sent' });
    expect(calls).toHaveLength(1);
  });

  it('text changed while the send waited for the browser is refused on the snapshot sendMessage sends', async () => {
    const mutex = new BrowserMutex({ waitMs: 1000 });
    const a = make(mutex);
    const r = await a.review(personId, 'Hello Dana');
    let unblock!: () => void;
    const holding = mutex.run('readThread', () => new Promise<void>((res) => { unblock = res; }));
    const pending = a.send({ approvalId: r.approvalId, personId, textHash: r.textHash });
    await new Promise((res) => setTimeout(res, 10));
    setApprovalText(r.approvalId, 'Hello Dana, something else');
    unblock();
    await holding;
    await expect(pending).rejects.toMatchObject({ code: 'REVIEW_STALE' });
    expect(calls).toEqual([]);
    expect(deps.store.getApproval(r.approvalId).usedAt).toBeUndefined();
    expect(busy).toEqual([true, false]);
  });

  it('review refuses while a send of that person is in flight, leaving the approval alone', async () => {
    let release!: () => void;
    next = () => new Promise((resolve) => { release = () => resolve({ status: 'sent' }); });
    const a = make();
    const r = await a.review(personId, 'Hello Dana');
    const first = a.send({ approvalId: r.approvalId, personId, textHash: r.textHash });
    await new Promise((res) => setTimeout(res, 10));
    await expect(a.review(personId, 'Changed my mind')).rejects.toMatchObject({ code: 'IN_FLIGHT' });
    release();
    await first;
    expect(deps.store.getApproval(r.approvalId).canceledAt).toBeUndefined();
  });

  it('a review after a successful send starts fresh', async () => {
    const a = make();
    const r = await a.review(personId, 'Hello Dana');
    await a.send({ approvalId: r.approvalId, personId, textHash: r.textHash });
    const again = await a.review(personId, 'A different follow-up');
    expect(again.approvalId).not.toBe(r.approvalId);
    expect(deps.store.getApproval(r.approvalId).canceledAt).toBeUndefined();
  });
});

describe('review ordering', () => {
  it('a send that starts while review is preparing makes review back off without canceling it', async () => {
    const a = make();
    const first = await a.review(personId, 'First version');
    let release!: () => void;
    next = () => new Promise((resolve) => { release = () => resolve({ status: 'sent' }); });
    const reviewing = a.review(personId, 'Second version');
    const sending = a.send({ approvalId: first.approvalId, personId, textHash: first.textHash });
    await expect(reviewing).rejects.toMatchObject({ code: 'IN_FLIGHT' });
    expect(deps.store.getApproval(first.approvalId).canceledAt).toBeUndefined();
    // The approval review had just created is canceled, never left pending and untracked.
    const orphan = deps.store.listApprovals().find((x) => x.payload.text === 'Second version');
    expect(orphan?.canceledAt).toBeTruthy();
    await new Promise((res) => setTimeout(res, 10));
    release();
    await expect(sending).resolves.toMatchObject({ status: 'sent' });
    expect(calls).toEqual([{ slug: 'dana', text: 'First version', name: 'Dana Reed' }]);
  });

  it('an earlier approval used elsewhere mid-review is skipped and the new one stays tracked', async () => {
    const a = make();
    const first = await a.review(personId, 'First version');
    const realCancel = deps.store.cancelApproval.bind(deps.store);
    let once = true;
    deps.store.cancelApproval = (id: string) => {
      if (once && id === first.approvalId) {
        once = false;
        deps.store.update((doc) => { const x = doc.approvals.find((y) => y.id === id); if (x) x.usedAt = clock.toISOString(); });
        return realCancel(id); // throws APPROVAL_USED, as another process would cause
      }
      return realCancel(id);
    };
    const second = await a.review(personId, 'Second version');
    expect(deps.store.getApproval(second.approvalId).canceledAt).toBeUndefined();
    await a.review(personId, 'Third version');
    expect(deps.store.getApproval(second.approvalId).canceledAt).toBeTruthy();
  });

  it('a failed prepare never cancels the earlier dashboard approval', async () => {
    const a = make();
    const good = await a.review(personId, 'Good text');
    deps.store.setPersonRelationship(personId, 'none', 2);
    await expect(a.review(personId, 'Second text')).rejects.toMatchObject({ code: 'NOT_CONNECTED' });
    expect(deps.store.getApproval(good.approvalId).canceledAt).toBeUndefined();
  });
});

describe('POST /api/approval/:id/send', () => {
  const TOKEN = 'tok';
  let server: DashboardServer;
  const start = async () => {
    server = await startDashboardServer({
      config: { ...loadConfig({}), dataDir: dir, jobhuntDir: dir, requireHumanizer: false, statePath: path.join(dir, 'state.json'), dbPath: path.join(dir, 'state.db') },
      token: TOKEN, port: 0, now: () => clock, actions: make(),
    });
  };
  afterEach(async () => { await server?.close(); });
  const post = (p: string, body: unknown, headers: Record<string, string> = {}, token: string | null = TOKEN) =>
    fetch(`http://127.0.0.1:${server.port}${p}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${server.port}`, ...(token ? { 'x-dashboard-token': token } : {}), ...headers },
      body: JSON.stringify(body),
    });

  it('requires the token and refuses a foreign Origin, without a browser call', async () => {
    await start();
    const r = await make().review(personId, 'Hello Dana');
    const body = { personId, textHash: r.textHash };
    expect((await post(`/api/approval/${r.approvalId}/send`, body, {}, null)).status).toBe(401);
    expect((await post(`/api/approval/${r.approvalId}/send`, body, { origin: 'http://evil.example' })).status).toBe(403);
    expect(calls).toEqual([]);
    expect(deps.store.getApproval(r.approvalId).usedAt).toBeUndefined();
  });

  it('sends with the token and maps RECIPIENT_MISMATCH and AMBIGUOUS_WRITE to 409 with the remedy', async () => {
    await start();
    const a = make();
    const r = await a.review(personId, 'Hello Dana');
    const mismatch = await post(`/api/approval/${r.approvalId}/send`, { personId: 'per_other', textHash: r.textHash });
    expect(mismatch.status).toBe(409);
    expect((await mismatch.json()).code).toBe('RECIPIENT_MISMATCH');
    next = { status: 'ambiguous' };
    const amb = await post(`/api/approval/${r.approvalId}/send`, { personId, textHash: r.textHash });
    expect(amb.status).toBe(409);
    const json = await amb.json();
    expect(json.code).toBe('AMBIGUOUS_WRITE');
    expect(json.remedy).toContain('Do not retry this approval.');
    expect(calls).toHaveLength(1);
  });

  it('maps NOT_CONNECTED from a send to 409 with its remedy', async () => {
    await start();
    const r = await make().review(personId, 'Hello Dana');
    deps.store.setPersonRelationship(personId, 'none', 2);
    const res = await post(`/api/approval/${r.approvalId}/send`, { personId, textHash: r.textHash });
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.code).toBe('NOT_CONNECTED');
    expect(json.remedy).toContain('Nothing was sent');
    expect(calls).toEqual([]);
  });

  it('a correct send over the route returns sent', async () => {
    await start();
    const r = await make().review(personId, 'Hello Dana');
    const res = await post(`/api/approval/${r.approvalId}/send`, { personId, textHash: r.textHash });
    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe('sent');
    expect(calls).toEqual([{ slug: 'dana', text: 'Hello Dana', name: 'Dana Reed' }]);
  });
});
