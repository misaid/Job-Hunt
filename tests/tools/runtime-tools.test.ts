import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { runtime, resetRuntimeForTests, STANDBY_REMEDY } from '../../src/runtime/runtime.js';
import type { LockHolder } from '../../src/runtime/instance-lock.js';
import { registerRuntimeTools } from '../../src/tools/runtime.js';
import { registerTool } from '../../src/mcp/register.js';
import { buildStandbyDeps, type Deps } from '../../src/deps.js';
import { loadConfig } from '../../src/config.js';
import { actionLogPath, appendActionLog } from '../../src/tools/log.js';
import { recordUsage } from '../../src/usage/log.js';

const holder: LockHolder = {
  pid: 4242, startedAt: '2026-10-27T08:00:00.000Z', lastActivityAt: '2026-10-27T09:30:00.000Z',
  busy: false, dashboardUrl: 'http://127.0.0.1:9000',
};
const fakeLock = { touch() {}, setBusy() {}, setDashboardUrl() {}, release() {} };

async function setup(opts: Parameters<typeof registerRuntimeTools>[2], deps: Deps, extra?: (s: McpServer) => void) {
  const server = new McpServer({ name: 's', version: '0' });
  registerRuntimeTools(server, deps, opts);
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

describe('mcp_status health', () => {
  it('is null on standby (the owner reports its own data)', async () => {
    const { call, close } = await setup({}, dataDeps());
    expect((await call('mcp_status')).body.data.health).toBeNull();
    await close();
  });

  it('reports data version, drafts, caps, scheduler and action errors from stored data on an active process', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-health-'));
    try {
      const deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }));
      const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'jd' });
      const person = deps.store.upsertPerson({ profileSlug: 'dana', name: 'Dana Reed', headline: 'Engineer', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/dana', degree: 2 });
      deps.store.appendInteraction({ type: 'message_prepared', personId: person.id, campaignId: campaign.id });
      deps.store.createApproval({ kind: 'message', payload: { personId: person.id, profileSlug: 'dana', text: 'Hi' }, preview: 'Hi' });
      appendActionLog(actionLogPath(deps.config), { at: '2026-10-27T09:00:00.000Z', tool: 'send_message', outcome: 'error', code: 'RATE_LIMITED', detail: 'secret text' });
      appendActionLog(actionLogPath(deps.config), { at: '2026-10-27T09:01:00.000Z', tool: 'list_jobs', outcome: 'ok' });
      resetRuntimeForTests();
      runtime.setActive(fakeLock);
      const { call, close } = await setup({ client: 'muse' }, deps);
      const { health } = (await call('mcp_status')).body.data;
      expect(health).toMatchObject({
        stateVersion: 4, dataDirWritable: true, pendingApprovals: 1, pendingDrafts: 1,
        session: { lastCheckedAt: null, lastValid: null },
        scheduler: { enabledTasks: 0, lastRunErrors: [] },
        recentActionErrors: [{ at: '2026-10-27T09:00:00.000Z', tool: 'send_message', code: 'RATE_LIMITED' }],
      });
      expect(health.capsLeft.invitesToday).toBeGreaterThan(0);
      expect(JSON.stringify(health)).not.toContain(dir);
      expect(JSON.stringify(health)).not.toContain('secret text');
      await close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('mcp_status usage', () => {
  it('gives zero and null when there is no usage log, on standby', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-usage-empty-'));
    try {
      const { call, close } = await setup({}, buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir })));
      expect((await call('mcp_status')).body.data.usage).toEqual({ todayTokensEst: 0, definitionsTokensEst: null });
      await close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reports today's token estimate and the latest definitions size, without opening the browser", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-usage-'));
    try {
      const deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }));
      const now = deps.now().toISOString();
      recordUsage(dir, { at: now, kind: 'session', outcome: 'ok', toolCount: 30, definitionsTokensEst: 7000 });
      recordUsage(dir, { at: now, kind: 'mcp_tool', outcome: 'ok', tool: 'list_jobs', argBytes: 1, resultBytes: 1, sentTokensEst: 5, returnedTokensEst: 95, durationMs: 1 });
      recordUsage(dir, { at: now, kind: 'claude_cli', outcome: 'ok', purpose: 'personalize', model: 'm', inputTokens: 10, outputTokens: 20, cacheCreationTokens: 3, cacheReadTokens: 2, costUsd: 0.01, durationMs: 1, apiDurationMs: 1, attempt: 1 });
      runtime.setActive(fakeLock);
      const isReady = vi.fn();
      deps.browser = { isReady } as never;
      const { call, close } = await setup({}, deps);
      expect((await call('mcp_status')).body.data.usage).toEqual({ todayTokensEst: 135, definitionsTokensEst: 7000 });
      expect(isReady).not.toHaveBeenCalled();
      await close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('on standby never touches the store: no state.db is created and store.raw is not called', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-usage-standby-'));
    try {
      const deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }));
      const raw = vi.spyOn(deps.store, 'raw');
      const before = fs.readdirSync(dir).sort();
      const { call, close } = await setup({}, deps);
      const r = await call('mcp_status');
      expect(r.body.data.mode).toBe('standby');
      expect(r.body.data.usage).toEqual({ todayTokensEst: 0, definitionsTokensEst: null });
      expect(raw).not.toHaveBeenCalled();
      expect(fs.existsSync(path.join(dir, 'state.db'))).toBe(false);
      expect(fs.existsSync(path.join(dir, 'state.db-wal'))).toBe(false);
      expect(fs.readdirSync(dir).filter((f) => f.startsWith('state')).sort()).toEqual(before.filter((f) => f.startsWith('state')));
      await close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('never throws when the log cannot be read', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-usage-bad-'));
    try {
      fs.mkdirSync(path.join(dir, 'usage.log'));
      const deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }));
      const { call, close } = await setup({}, deps);
      const r = await call('mcp_status');
      expect(r.isError).not.toBe(true);
      expect(r.body.data.usage).toEqual({ todayTokensEst: 0, definitionsTokensEst: null });
      await close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('lazy re-acquire', () => {
  const setupReactivating = (reactivate: () => Promise<void>) => {
    runtime.setReactivator(reactivate);
    const deps = dataDeps();
    return setup({}, deps, (s) => registerTool(s, deps, 'peek', 'd', z.object({}), async () => ({ saw: runtime.mode() })));
  };

  it('a standby whose owner is gone becomes active on the next tool call', async () => {
    const reactivate = vi.fn(async () => { runtime.setActive(fakeLock); });
    const { call, close } = await setupReactivating(reactivate);
    expect((await call('peek')).body.data).toEqual({ saw: 'active' });
    expect(reactivate).toHaveBeenCalledTimes(1);
    await close();
  });

  it('while a live owner holds the lock the call is refused with MCP_STANDBY and the owner is untouched', async () => {
    const reactivate = vi.fn(async () => undefined); // the lock is still held: nothing to take
    const { call, close } = await setupReactivating(reactivate);
    const r = await call('peek');
    expect(r.isError).toBe(true);
    expect(r.body.error.code).toBe('MCP_STANDBY');
    expect(r.body.error.remedy).toBe(STANDBY_REMEDY);
    expect(runtime.mode()).toBe('standby');
    await close();
  });

  it('a failing re-acquire is swallowed: the call still gets MCP_STANDBY', async () => {
    const { call, close } = await setupReactivating(async () => { throw new Error('launch failed'); });
    expect((await call('peek')).body.error.code).toBe('MCP_STANDBY');
    await close();
  });

  it('concurrent calls re-acquire exactly once', async () => {
    const reactivate = vi.fn(async () => { await new Promise((r) => setTimeout(r, 20)); runtime.setActive(fakeLock); });
    const { call, close } = await setupReactivating(reactivate);
    const results = await Promise.all([call('peek'), call('peek'), call('peek')]);
    expect(reactivate).toHaveBeenCalledTimes(1);
    expect(results.every((r) => r.body.data.saw === 'active')).toBe(true);
    await close();
  });

  it('does not re-acquire once shutdown has begun', async () => {
    const reactivate = vi.fn(async () => { runtime.setActive(fakeLock); });
    runtime.beginShutdown();
    const { call, close } = await setupReactivating(reactivate);
    await call('peek');
    expect(reactivate).not.toHaveBeenCalled();
    await close();
  });

  it('there is no take_over tool any more', async () => {
    const { call, close } = await setup({}, dataDeps());
    const r = await call('take_over').catch((e: unknown) => ({ isError: true, body: String(e) }));
    expect(r.isError).toBe(true);
    await close();
  });
});

describe('standby deps are a mutable holder', () => {
  it('standby browser throws MCP_STANDBY; a tool registered in standby sees the real browser once the MCP is active', async () => {
    const deps = dataDeps();
    await expect(deps.browser.isReady()).rejects.toMatchObject({ code: 'MCP_STANDBY' });
    const fake = { isReady: async () => ({ ready: 'fake' }) } as never;
    let free = false;
    runtime.setReactivator(async () => { if (free) { deps.browser = fake; runtime.setActive(fakeLock); } });
    const { call, close } = await setup(
      {},
      deps,
      (s) => registerTool(s, deps, 'peek', 'd', z.object({}), async (d) => d.browser.isReady()),
    );
    expect((await call('peek')).body.error.code).toBe('MCP_STANDBY');
    free = true;
    expect((await call('peek')).body.data).toEqual({ ready: 'fake' });
    await close();
  });
});
