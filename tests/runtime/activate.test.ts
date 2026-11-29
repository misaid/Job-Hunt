import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runtime, resetRuntimeForTests } from '../../src/runtime/runtime.js';
import { activate, drainBrowser, releasePendingLock, stopDashboard } from '../../src/runtime/activate.js';
import { buildStandbyDeps } from '../../src/deps.js';
import { loadConfig } from '../../src/config.js';
import { acquireInstanceLock } from '../../src/runtime/instance-lock.js';
import { getRunState, saveRunState } from '../../src/agent/chat/store.js';

let dir: string;
beforeEach(() => { resetRuntimeForTests(); dir = fs.mkdtempSync(path.join(os.tmpdir(), 'act-')); });
afterEach(async () => { await stopDashboard(); runtime.releaseLock(); resetRuntimeForTests(); });

const fakeSession = () => ({ close: vi.fn(async () => undefined), page: {}, context: {} }) as never;

/** A write the way the SPA makes it: the token in a header (not the URL) and the Origin a browser adds. */
const writeUrl = (dashboardUrl: string, route: string): string => dashboardUrl.replace(/\/\?t=.*$/, route);
const writeInit = (dashboardUrl: string): RequestInit => ({
  method: 'POST',
  headers: { origin: new URL(dashboardUrl).origin, 'x-dashboard-token': new URL(dashboardUrl).searchParams.get('t') ?? '' },
});

describe('activate', () => {
  it('acquires the lock, swaps the real browser into the same deps object and goes active', async () => {
    const deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }));
    const before = deps.browser;
    runtime.setStandby({ pid: 1234, startedAt: '', lastActivityAt: '', busy: false, dashboardUrl: null });
    const session = fakeSession();
    const launch = vi.fn(async () => session);
    await activate(deps, { launch });
    expect(launch).toHaveBeenCalledTimes(1);
    expect(deps.browser).not.toBe(before);
    expect((deps as { session?: unknown }).session).toBe(session);
    expect(runtime.mode()).toBe('active');
    expect(fs.existsSync(path.join(dir, 'mcp.lock'))).toBe(true);
  });

  it('releases a lock it acquired itself when shutdown arrives during launch', async () => {
    const deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }));
    let finish!: () => void;
    const launch = () => new Promise<never>((resolve) => { finish = () => resolve(fakeSession()); });
    const pending = activate(deps, { launch });
    await vi.waitFor(() => expect(fs.existsSync(path.join(dir, 'mcp.lock'))).toBe(true));
    runtime.beginShutdown();
    releasePendingLock();
    expect(fs.existsSync(path.join(dir, 'mcp.lock'))).toBe(false);
    finish();
    await expect(pending).rejects.toMatchObject({ code: 'SHUTTING_DOWN' });
    expect(fs.existsSync(path.join(dir, 'mcp.lock'))).toBe(false);
  });

  it('accepts an already-acquired lock instead of acquiring again', async () => {
    const deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }));
    const res = acquireInstanceLock(dir);
    if (res.status !== 'acquired') throw new Error('lock');
    await activate(deps, { lock: res.lock, launch: async () => fakeSession() });
    expect(runtime.mode()).toBe('active');
  });

  it('throws and stays standby when the lock is still held', async () => {
    const other = acquireInstanceLock(dir);
    expect(other.status).toBe('acquired');
    // a second acquire in this same process sees a live holder (our own pid)
    const deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }));
    runtime.setStandby({ pid: 1234, startedAt: '', lastActivityAt: '', busy: false, dashboardUrl: null });
    const launch = vi.fn(async () => fakeSession());
    await expect(activate(deps, { launch })).rejects.toMatchObject({ code: 'MCP_RUNNING' });
    expect(launch).not.toHaveBeenCalled();
    expect(runtime.mode()).toBe('standby');
    if (other.status === 'acquired') other.lock.release();
  });

  it('releases the lock it took if the browser fails to launch', async () => {
    const deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }));
    runtime.setStandby({ pid: 1234, startedAt: '', lastActivityAt: '', busy: false, dashboardUrl: null });
    await expect(activate(deps, { launch: async () => { throw new Error('no browser'); } })).rejects.toThrow('no browser');
    expect(fs.existsSync(path.join(dir, 'mcp.lock'))).toBe(false);
    expect(runtime.mode()).toBe('standby');
  });

  it('starts the embedded dashboard, records its url in the lock and runtime, and stopDashboard ends it', async () => {
    const deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }));
    const createActions = vi.fn(() => ({ readAndDraft: async () => ({ draft: 'from-actions' }) }) as never);
    await activate(deps, { launch: async () => fakeSession(), createActions, dashboardPort: 0 });
    expect(createActions).toHaveBeenCalledTimes(1);
    const [calledDeps, ctx] = createActions.mock.calls[0] as unknown as [unknown, { mutex: unknown }];
    expect(calledDeps).toBe(deps);
    expect(ctx.mutex).toBeDefined();
    const url = runtime.dashboardUrl();
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?t=/);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'mcp.lock'), 'utf8')).dashboardUrl).toBe(url);
    const res = await fetch(writeUrl(url!, '/api/person/p1/read-and-draft'), writeInit(url!));
    expect((await res.json()).draft).toBe('from-actions');
    await stopDashboard();
    await expect(fetch(url!)).rejects.toThrow();
  });

  it('passes a setBusy that marks the lock busy and is not cleared by the mutex releasing', async () => {
    const deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }));
    const createActions = vi.fn(() => ({}) as never);
    await activate(deps, { launch: async () => fakeSession(), createActions, dashboardPort: 0 });
    const ctx = (createActions.mock.calls[0] as unknown as [unknown, { mutex: { run: (l: string, f: () => Promise<void>) => Promise<void> }; setBusy: (b: boolean) => void }])[1];
    const lockBusy = () => JSON.parse(fs.readFileSync(path.join(dir, 'mcp.lock'), 'utf8')).busy;
    expect(lockBusy()).toBe(false);
    ctx.setBusy(true);
    expect(lockBusy()).toBe(true);
    await ctx.mutex.run('readThread', async () => { expect(lockBusy()).toBe(true); });
    expect(lockBusy()).toBe(true);
    ctx.setBusy(false);
    expect(lockBusy()).toBe(false);
  });

  it('builds the browser mutex with the configured wait and exposes its queue to mcp_status', async () => {
    const deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir, LINKEDIN_MCP_BROWSER_WAIT_MS: '40' }));
    const createActions = vi.fn(() => ({}) as never);
    await activate(deps, { launch: async () => fakeSession(), createActions, dashboardPort: 0 });
    const ctx = (createActions.mock.calls[0] as unknown as [unknown, { mutex: { run: (l: string, f: () => Promise<unknown>) => Promise<unknown> } }])[1];
    expect(runtime.browserQueue()).toEqual({ holding: null, waiting: [] });
    let open!: () => void;
    const holder = ctx.mutex.run('send_message', () => new Promise<void>((r) => { open = r; }));
    const waiter = ctx.mutex.run('read_thread', async () => 'never');
    expect(runtime.browserQueue()).toEqual({ holding: 'send_message', waiting: [{ label: 'read_thread', priority: 'interactive' }] });
    await expect(waiter).rejects.toMatchObject({ code: 'BROWSER_BUSY', message: expect.stringContaining('queued behind "send_message" (position 1)') });
    open();
    await holder;
  });

  it('without createActions the embedded dashboard is read-only', async () => {
    const deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }));
    await activate(deps, { launch: async () => fakeSession(), dashboardPort: 0 });
    const url = runtime.dashboardUrl()!;
    const res = await fetch(writeUrl(url, '/api/person/p1/review'), writeInit(url));
    expect(res.status).toBe(503);
  });

  it('stays active without a dashboard if it cannot start', async () => {
    const deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }));
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await activate(deps, { launch: async () => fakeSession(), startDashboard: async () => { throw new Error('ports gone'); } });
    expect(runtime.mode()).toBe('active');
    expect(runtime.dashboardUrl()).toBeNull();
    err.mockRestore();
  });

  it('marks chat runs interrupted when activation finds stale run states', async () => {
    const deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }));
    const chatId = 'c_0000000000000001';
    const runId = 'r_0000000000000001';
    saveRunState(dir, {
      chatId, runId, status: 'running', startedAt: new Date().toISOString(), endedAt: null,
      pendingText: 'hi', events: [],
    });
    await activate(deps, { launch: async () => fakeSession(), dashboardPort: 0 });
    expect(getRunState(dir, chatId, runId)?.status).toBe('interrupted');
  });
});

describe('activate and the shutdown drain', () => {
  it('drainBrowser waits for a running dashboard send, then the browser refuses new work', async () => {
    const deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }));
    let ctx: { setBusy: (busy: boolean) => void } | null = null;
    const startDashboard = vi.fn(async (o: { runtime?: { isShuttingDown?: () => boolean } }) => {
      expect(o.runtime?.isShuttingDown?.()).toBe(false);
      runtime.beginShutdown();
      expect(o.runtime?.isShuttingDown?.()).toBe(true);
      resetRuntimeForTests();
      return { server: {} as never, port: 0, url: 'http://127.0.0.1:0/?t=x', close: async () => undefined };
    });
    await activate(deps, {
      launch: async () => fakeSession(),
      shutdown: vi.fn(),
      startDashboard: startDashboard as never,
      createActions: (_d, c) => { ctx = c; return {} as never; },
    });
    runtime.setActive({ touch() {}, setBusy() {}, setDashboardUrl() {}, release() {} } as never);
    expect(startDashboard).toHaveBeenCalledTimes(1);
    ctx!.setBusy(true);
    let drained = false;
    const draining = drainBrowser({ timeoutMs: 5_000 }).then(() => { drained = true; });
    await new Promise((r) => setTimeout(r, 60));
    expect(drained).toBe(false);
    ctx!.setBusy(false);
    await draining;
    expect(drained).toBe(true);
    await expect(deps.browser.isReady()).rejects.toMatchObject({ code: 'SHUTTING_DOWN' });
  });

  it('refuses to activate once shutdown began', async () => {
    const deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }));
    runtime.setStandby({ pid: 1234, startedAt: '', lastActivityAt: '', busy: false, dashboardUrl: null });
    runtime.beginShutdown();
    const launch = vi.fn(async () => fakeSession());
    await expect(activate(deps, { launch })).rejects.toMatchObject({ code: 'SHUTTING_DOWN' });
    expect(launch).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(dir, 'mcp.lock'))).toBe(false);
  });
});
