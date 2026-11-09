import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { runtime, resetRuntimeForTests } from '../../src/runtime/runtime.js';
import { markTakeOverHandedOver, readTakeOverRequest, writeTakeOverRequest, type LockHolder } from '../../src/runtime/instance-lock.js';
import { registerRuntimeTools } from '../../src/tools/runtime.js';
import { registerTool } from '../../src/mcp/register.js';
import { buildStandbyDeps, type Deps } from '../../src/deps.js';
import { loadConfig } from '../../src/config.js';

const holder: LockHolder = {
  pid: 4242, startedAt: '2026-10-27T08:00:00.000Z', lastActivityAt: '2026-10-27T09:30:00.000Z',
  busy: false, dashboardUrl: 'http://127.0.0.1:9000',
};
const fakeLock = { touch() {}, setBusy() {}, setDashboardUrl() {}, release() {} };

async function setup(opts: Parameters<typeof registerRuntimeTools>[2], deps: Deps, extra?: (s: McpServer) => void) {
  const server = new McpServer({ name: 's', version: '0' });
  registerRuntimeTools(server, deps, { readHolder: () => holder, ...opts });
  extra?.(server);
  const client = new Client({ name: 'c', version: '0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  const call = async (name: string) => {
    const r = await client.callTool({ name, arguments: {} });
    return { isError: r.isError, body: JSON.parse((r.content as Array<{ text: string }>)[0]!.text) };
  };
  return { call, close: async () => { await client.close(); await server.close(); } };
}

const dataDeps = (): Deps => buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: '/tmp/never-used-rt' }));

beforeEach(() => { resetRuntimeForTests(); runtime.setStandby(holder); });
afterEach(() => resetRuntimeForTests());

describe('mcp_status', () => {
  it('runs in standby and reports mode, holder and dashboard url', async () => {
    const { call, close } = await setup({}, dataDeps());
    const r = await call('mcp_status');
    expect(r.body.ok).toBe(true);
    expect(r.body.data.mode).toBe('standby');
    expect(r.body.data.holder.pid).toBe(4242);
    expect(r.body.data.dashboardUrl).toBe('http://127.0.0.1:9000');
    await close();
  });

  it('reports the browser queue: idle by default, then the holder and how many are waiting', async () => {
    const { call, close } = await setup({}, dataDeps());
    expect((await call('mcp_status')).body.data.browserQueue).toEqual({ holding: null, waiting: 0 });
    runtime.setBrowserQueue(() => ({ holding: 'send_message', waiting: [{ label: 'a', priority: 'interactive' }, { label: 'b', priority: 'routine' }] }));
    expect((await call('mcp_status')).body.data.browserQueue).toEqual({ holding: 'send_message', waiting: 2 });
    await close();
  });

  it('stdio (no client) keeps the token-bearing url for the local owner', async () => {
    runtime.setStandby({ ...holder, dashboardUrl: 'http://127.0.0.1:9000/?t=secret-token#x' });
    const { call, close } = await setup({}, dataDeps());
    const r = await call('mcp_status');
    expect(r.body.data.dashboardUrl).toBe('http://127.0.0.1:9000/?t=secret-token#x');
    expect(r.body.data.holder.dashboardUrl).toBe('http://127.0.0.1:9000/?t=secret-token#x');
    await close();
  });

  it('an HTTP client never gets the dashboard token, neither top-level nor in holder', async () => {
    runtime.setStandby({ ...holder, dashboardUrl: 'http://127.0.0.1:9000/?t=secret-token#x' });
    const { call, close } = await setup({ client: 'claude' }, dataDeps());
    const r = await call('mcp_status');
    expect(r.body.data.dashboardUrl).toBe('http://127.0.0.1:9000/');
    expect(r.body.data.holder.dashboardUrl).toBe('http://127.0.0.1:9000/');
    expect(JSON.stringify(r.body)).not.toContain('secret-token');
    await close();
  });

  it('an HTTP client on the active process gets the url without its query string', async () => {
    resetRuntimeForTests();
    runtime.setActive(fakeLock);
    runtime.setDashboardUrl('http://127.0.0.1:8787/?t=active-secret');
    const { call, close } = await setup({ client: 'muse' }, dataDeps());
    const r = await call('mcp_status');
    expect(r.body.data.dashboardUrl).toBe('http://127.0.0.1:8787/');
    expect(JSON.stringify(r.body)).not.toMatch(/t=|active-secret/);
    await close();
  });
});

describe('take_over', () => {
  it('refused_busy returns a message and stays standby', async () => {
    const activate = vi.fn(async () => undefined);
    const requestTakeOver = vi.fn(async () => 'refused_busy' as const);
    const { call, close } = await setup({ requestTakeOver, activate }, dataDeps());
    const r = await call('take_over');
    expect(r.body.data.status).toBe('refused_busy');
    expect(r.body.data.message).toMatch(/busy/i);
    expect(activate).not.toHaveBeenCalled();
    expect(runtime.mode()).toBe('standby');
    await close();
  });

  it('timed_out returns a message and stays standby', async () => {
    const activate = vi.fn(async () => undefined);
    const requestTakeOver = vi.fn(async () => 'timed_out' as const);
    const { call, close } = await setup({ requestTakeOver, activate }, dataDeps());
    const r = await call('take_over');
    expect(r.body.data.status).toBe('timed_out');
    expect(activate).not.toHaveBeenCalled();
    expect(runtime.mode()).toBe('standby');
    await close();
  });

  it('timed_out does not claim the owner chose Keep (take_over signals it directly)', async () => {
    const requestTakeOver = vi.fn(async () => 'timed_out' as const);
    const { call, close } = await setup({ requestTakeOver, activate: vi.fn() }, dataDeps());
    const r = await call('take_over');
    expect(r.body.data.message).toContain('still running');
    expect(r.body.data.message).toContain('does not apply');
    expect(r.body.data.message).not.toContain('may have chosen');
    await close();
  });

  it('writes the request before signaling and clears it afterwards', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-tool-'));
    try {
      let seen: unknown = 'unset';
      const requestTakeOver = vi.fn(async () => { seen = readTakeOverRequest(dir); return 'timed_out' as const; });
      const { call, close } = await setup({ requestTakeOver, activate: vi.fn() }, buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir })));
      await call('take_over');
      expect(seen).toMatchObject({ requesterPid: process.pid });
      expect(readTakeOverRequest(dir)).toBeNull();
      expect(fs.existsSync(path.join(dir, 'takeover-request.json'))).toBe(false);
      await close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the standby watch and take_over racing activate exactly once', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-race-'));
    try {
      writeTakeOverRequest(dir, { requesterPid: process.pid });
      markTakeOverHandedOver(dir);
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      const activate = vi.fn(async () => { await gate; runtime.setActive(fakeLock); });
      let held: LockHolder | null = null; // the old owner is gone: lock free
      const { call, close } = await setup(
        { requestTakeOver: vi.fn(async () => 'taken_over' as const), activate, readHolder: () => held, watchStandby: true, watchIntervalMs: 10 },
        buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir })),
      );
      await vi.waitFor(() => expect(activate).toHaveBeenCalledTimes(1)); // the watch got in first
      const racing = call('take_over'); // queues behind it, then sees active
      await new Promise((r) => setTimeout(r, 50));
      release();
      expect((await racing).body.data.status).toBe('already_active');
      expect(activate).toHaveBeenCalledTimes(1);
      expect(readTakeOverRequest(dir)).toBeNull();
      held = null;
      await close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  for (const outcome of ['refused_busy', 'timed_out'] as const) {
    it(`after ${outcome} the standby re-announces and the watch still activates on Hand over`, async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-resume-'));
      try {
        let held: LockHolder | null = holder;
        const activate = vi.fn(async () => { runtime.setActive(fakeLock); });
        const { call, close } = await setup(
          { requestTakeOver: vi.fn(async () => outcome), activate, readHolder: () => held, watchStandby: true, watchIntervalMs: 10 },
          buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir })),
        );
        expect((await call('take_over')).body.data.status).toBe(outcome);
        expect(runtime.mode()).toBe('standby');
        // Waiting again: the banner has a request to show, and it is ours.
        expect(readTakeOverRequest(dir)).toMatchObject({ requesterPid: process.pid });
        await new Promise((r) => setTimeout(r, 40));
        expect(runtime.ownerKept()).toBe(false);
        expect(activate).not.toHaveBeenCalled();
        // The owner clicks Hand over on the running dashboard and it goes away.
        markTakeOverHandedOver(dir);
        held = null;
        await vi.waitFor(() => expect(activate).toHaveBeenCalledTimes(1));
        expect(runtime.mode()).toBe('active');
        await close();
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  }

  it('the standby watch does not activate once shutdown has begun', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-sd-'));
    try {
      writeTakeOverRequest(dir, { requesterPid: process.pid });
      markTakeOverHandedOver(dir);
      runtime.beginShutdown();
      const activate = vi.fn(async () => { runtime.setActive(fakeLock); });
      const { close } = await setup({ activate, readHolder: () => null, watchStandby: true, watchIntervalMs: 10 }, buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir })));
      await new Promise((r) => setTimeout(r, 60));
      expect(activate).not.toHaveBeenCalled();
      await close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the standby watch notes when the owner chose to keep, and the status says so', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-kept-'));
    try {
      writeTakeOverRequest(dir, { requesterPid: process.pid });
      const { call, close } = await setup({ activate: vi.fn(), watchStandby: true, watchIntervalMs: 10 }, buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir })));
      fs.rmSync(path.join(dir, 'takeover-request.json'));
      await vi.waitFor(() => expect(runtime.ownerKept()).toBe(true));
      expect(runtime.standbyError().message).toContain('chose to keep');
      expect((await call('mcp_status')).body.data.note).toMatch(/keep/);
      await close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('taken_over calls activate once and the mode becomes active', async () => {
    const activate = vi.fn(async () => { runtime.setActive(fakeLock); });
    const requestTakeOver = vi.fn(async () => 'taken_over' as const);
    const { call, close } = await setup({ requestTakeOver, activate }, dataDeps());
    const r = await call('take_over');
    expect(r.body.data.status).toBe('active');
    expect(activate).toHaveBeenCalledTimes(1);
    expect(runtime.mode()).toBe('active');
    await close();
  });

  it('a failing activate surfaces the error and stays standby', async () => {
    const activate = vi.fn(async () => { throw new Error('launch failed'); });
    const requestTakeOver = vi.fn(async () => 'taken_over' as const);
    const { call, close } = await setup({ requestTakeOver, activate }, dataDeps());
    const r = await call('take_over');
    expect(r.isError).toBe(true);
    expect(r.body.error.message).toContain('launch failed');
    expect(runtime.mode()).toBe('standby');
    await close();
  });

  it('when already active it does nothing', async () => {
    runtime.setActive(fakeLock);
    const requestTakeOver = vi.fn(async () => 'taken_over' as const);
    const activate = vi.fn(async () => undefined);
    const { call, close } = await setup({ requestTakeOver, activate }, dataDeps());
    const r = await call('take_over');
    expect(r.body.data.status).toBe('already_active');
    expect(requestTakeOver).not.toHaveBeenCalled();
    await close();
  });
});

describe('standby deps are a mutable holder', () => {
  it('standby browser throws MCP_STANDBY; a tool registered in standby sees the real browser after take_over', async () => {
    const deps = dataDeps();
    await expect(deps.browser.isReady()).rejects.toMatchObject({ code: 'MCP_STANDBY' });
    const fake = { isReady: async () => ({ ready: 'fake' }) } as never;
    const activate = vi.fn(async () => { deps.browser = fake; runtime.setActive(fakeLock); });
    const { call, close } = await setup(
      { requestTakeOver: async () => 'taken_over', activate },
      deps,
      (s) => registerTool(s, deps, 'peek', 'd', z.object({}), async (d) => d.browser.isReady()),
    );
    expect((await call('peek')).body.error.code).toBe('MCP_STANDBY');
    await call('take_over');
    const after = await call('peek');
    expect(after.body.data).toEqual({ ready: 'fake' });
    await close();
  });
});

describe('take_over re-reads the holder', () => {
  it('a free lock goes straight to activate without asking anyone', async () => {
    const requestTakeOver = vi.fn(async () => 'taken_over' as const);
    const activate = vi.fn(async () => { runtime.setActive(fakeLock); });
    const { call, close } = await setup({ requestTakeOver, activate, readHolder: () => null }, dataDeps());
    expect((await call('take_over')).body.data.status).toBe('active');
    expect(requestTakeOver).not.toHaveBeenCalled();
    expect(activate).toHaveBeenCalledTimes(1);
    await close();
  });

  it('uses the fresh holder for the request and the standby record', async () => {
    const fresh = { ...holder, pid: 9999 };
    const requestTakeOver = vi.fn(async () => 'timed_out' as const);
    const { call, close } = await setup({ requestTakeOver, activate: async () => undefined, readHolder: () => fresh }, dataDeps());
    await call('take_over');
    expect(requestTakeOver).toHaveBeenCalledWith(expect.anything(), fresh);
    expect(runtime.holder()?.pid).toBe(9999);
    await close();
  });

  it('three concurrent calls activate exactly once', async () => {
    const activate = vi.fn(async () => { await new Promise((r) => setTimeout(r, 20)); runtime.setActive(fakeLock); });
    const { call, close } = await setup({ requestTakeOver: async () => 'taken_over', activate }, dataDeps());
    const results = await Promise.all([call('take_over'), call('take_over'), call('take_over')]);
    expect(activate).toHaveBeenCalledTimes(1);
    expect(results.map((r) => r.body.data.status).sort()).toEqual(['active', 'already_active', 'already_active']);
    await close();
  });
});
