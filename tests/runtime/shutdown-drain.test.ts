import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import { BrowserMutex } from '../../src/runtime/browser-mutex.js';
import { withBrowserMutex } from '../../src/browser/guarded.js';
import { createDashboardActions } from '../../src/dashboard/actions-impl.js';
import { createShutdown, drainBrowserWork } from '../../src/runtime/shutdown.js';
import { runtime, resetRuntimeForTests } from '../../src/runtime/runtime.js';
import { prepareMessage, sendMessage } from '../../src/tools/actions.js';

// A fake browser whose sendMessage blocks until the test lets it go. Nothing here reaches LinkedIn.
let dir: string;
let deps: Deps;
let personId: string;
let sent: string[];
let gate: Promise<void>;
let openGate: () => void;
let entered: Promise<void>;
let markEntered: () => void;
let mutex: BrowserMutex;
let sends: number;

beforeEach(() => {
  resetRuntimeForTests();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-drain-'));
  sent = [];
  sends = 0;
  gate = new Promise<void>((r) => { openGate = r; });
  entered = new Promise<void>((r) => { markEntered = r; });
  const now = () => new Date('2026-10-19T12:00:00Z');
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now });
  mutex = new BrowserMutex();
  const raw = {
    sendMessage: async (slug: string, text: string) => { markEntered(); await gate; sent.push(`${slug}:${text}`); return { status: 'sent' }; },
  };
  deps = {
    store, browser: withBrowserMutex(raw as never, mutex), config: { dataDir: dir, requireHumanizer: false } as never,
    now, sleep: async () => undefined, random: () => 0.5,
  };
  const person = store.upsertPerson({
    profileSlug: 'dana', name: 'Dana Reed', headline: 'Engineer', company: 'Acme',
    profileUrl: 'https://www.linkedin.com/in/dana/', degree: 1,
  });
  personId = person.id;
  store.setPersonRelationship(person.id, 'connected', 1);
});
afterEach(() => { resetRuntimeForTests(); fs.rmSync(dir, { recursive: true, force: true }); });

const actions = () => createDashboardActions(deps, { mutex, setBusy: (b) => { sends = Math.max(0, sends + (b ? 1 : -1)); } });

function makeShutdown(order: string[], drainOpts: Parameters<typeof drainBrowserWork>[1] = {}) {
  return createShutdown({
    beginDrain: () => { order.push('beginDrain'); runtime.beginShutdown(); },
    drain: async () => { await drainBrowserWork({ mutex, sends: () => sends }, { pollMs: 5, log: (m) => { order.push(`log:${m}`); }, ...drainOpts }); order.push('drained'); },
    stopDashboard: async () => { order.push('dashboard'); },
    closeSession: async () => {
      const recorded = deps.store.listInteractions({ personId, type: 'message_sent' }).length;
      order.push(`closeSession(recorded=${recorded})`);
    },
    releaseLock: () => { order.push('lock'); },
    exit: (code) => { order.push(`exit${code}`); },
    log: (m) => { order.push(`log:${m}`); },
  });
}

describe('shutdown drains an in-flight send', () => {
  it('a dashboard send that is mid-browser.sendMessage completes and records before closeSession', async () => {
    const a = actions();
    const r = await a.review(personId, 'Thanks Dana, happy to talk.');
    const sending = a.send({ approvalId: r.approvalId, personId, textHash: r.textHash });
    await entered;
    const order: string[] = [];
    const sd = makeShutdown(order);
    const first = sd();
    const second = sd(); // a second signal joins the same drain
    expect(second).toBe(first);
    await new Promise((res) => setTimeout(res, 40));
    expect(order).toEqual(['beginDrain']);
    // New work during the drain is refused before anything is consumed.
    const r2 = { approvalId: 'none', personId, textHash: 'x' };
    await expect(deps.browser.sendMessage('dana', 'other', 'Dana Reed')).rejects.toMatchObject({ code: 'SHUTTING_DOWN' });
    await expect(a.send(r2)).rejects.toBeTruthy();
    openGate();
    await expect(sending).resolves.toMatchObject({ status: 'sent' });
    await first;
    expect(sent).toEqual(['dana:Thanks Dana, happy to talk.']);
    expect(order).toEqual(['beginDrain', 'drained', 'dashboard', 'closeSession(recorded=1)', 'lock', 'exit0']);
    expect(deps.store.listInteractions({ personId, type: 'message_sent' })).toMatchObject([{ approvalId: r.approvalId, outcome: 'ok' }]);
  });

  it('an AI-client send_message mid-click also finishes and records before closeSession', async () => {
    const p = await prepareMessage(deps, { personId, text: 'Hello from the client' });
    const sending = sendMessage(deps, { approvalId: p.approvalId });
    await entered;
    const order: string[] = [];
    const done = makeShutdown(order)();
    await new Promise((res) => setTimeout(res, 30));
    expect(order).toEqual(['beginDrain']);
    openGate();
    await sending;
    await done;
    expect(order).toEqual(['beginDrain', 'drained', 'dashboard', 'closeSession(recorded=1)', 'lock', 'exit0']);
  });

  it('a send approval consumed before the browser call is refused as known-not-sent once draining', async () => {
    // The client's pacing delay runs outside the mutex; shutdown begins during it.
    const order: string[] = [];
    const sd = makeShutdown(order);
    deps = { ...deps, sleep: async () => { await sd(); } };
    const p = await prepareMessage(deps, { personId, text: 'Late message' });
    await expect(sendMessage(deps, { approvalId: p.approvalId })).rejects.toMatchObject({ code: 'SHUTTING_DOWN' });
    expect(sent).toEqual([]);
    // Not recorded as an ambiguous write: nothing reached the browser.
    expect(deps.store.listInteractions({ personId, type: 'message_sent' })).toEqual([]);
  });

  it('the drain is bounded: it logs to stderr and carries on when the send never finishes', async () => {
    const a = actions();
    const r = await a.review(personId, 'Thanks Dana, happy to talk.');
    void a.send({ approvalId: r.approvalId, personId, textHash: r.textHash }).catch(() => undefined);
    await entered;
    const order: string[] = [];
    await makeShutdown(order, { timeoutMs: 40 })();
    expect(order[0]).toBe('beginDrain');
    expect(order[1]).toMatch(/^log:Shutdown: a browser action was still running/);
    expect(order.slice(2)).toEqual(['drained', 'dashboard', 'closeSession(recorded=0)', 'lock', 'exit0']);
    openGate();
  });

  it('waits for the dashboard send count, not just the mutex', async () => {
    const order: string[] = [];
    sends = 1; // a send between its busy mark and the mutex, or in its bookkeeping after
    const done = makeShutdown(order)();
    await new Promise((res) => setTimeout(res, 30));
    expect(order).toEqual(['beginDrain']);
    sends = 0;
    await done;
    expect(order.at(-1)).toBe('exit0');
  });

  it('waits for an active chat run to release its slot', async () => {
    let runs = 1;
    const target = {
      mutex: { close: () => undefined, isIdle: () => true },
      sends: () => 0,
      chatRuns: () => runs,
    };
    const drain = drainBrowserWork(target, { pollMs: 5, timeoutMs: 100, log: () => undefined });
    let done = false;
    void drain.then(() => { done = true; });
    await new Promise((r) => setTimeout(r, 25));
    expect(done).toBe(false);
    runs = 0;
    expect(await drain).toBe(true);
  });

  it('names a stuck chat run in the timeout log', async () => {
    const logs: string[] = [];
    const ok = await drainBrowserWork({
      mutex: { close: () => undefined, isIdle: () => true },
      sends: () => 0,
      chatRuns: () => 1,
    }, { pollMs: 5, timeoutMs: 20, log: (m) => { logs.push(m); } });
    expect(ok).toBe(false);
    expect(logs.join('\n')).toMatch(/a chat run was still running/);
  });
});

describe('createShutdown ordering with a drain', () => {
  it('a failing drain still stops, closes, releases and exits', async () => {
    const log = vi.fn();
    const order: string[] = [];
    await createShutdown({
      beginDrain: () => { order.push('begin'); },
      drain: async () => { throw new Error('x'); },
      stopDashboard: async () => { order.push('dash'); },
      closeSession: async () => { order.push('session'); },
      releaseLock: () => { order.push('lock'); },
      exit: () => { order.push('exit'); },
      log,
    })();
    expect(order).toEqual(['begin', 'dash', 'session', 'lock', 'exit']);
    expect(log).toHaveBeenCalledTimes(1);
  });
});
