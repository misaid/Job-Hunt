import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { runtime, resetRuntimeForTests, STANDBY_REMEDY } from '../../src/runtime/runtime.js';
import { acquireInstanceLock, type LockHolder } from '../../src/runtime/instance-lock.js';
import { AppError } from '../../src/errors.js';
import { registerTool } from '../../src/mcp/register.js';
import type { Deps } from '../../src/deps.js';

const holder: LockHolder = {
  pid: 4242, startedAt: '2026-10-27T08:00:00.000Z', lastActivityAt: '2026-10-27T09:30:00.000Z',
  busy: false, dashboardUrl: 'http://127.0.0.1:9000',
};

async function connect(register: (server: McpServer) => void) {
  const server = new McpServer({ name: 's', version: '0' });
  register(server);
  const client = new Client({ name: 'c', version: '0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  const call = async (name: string) => {
    const r = await client.callTool({ name, arguments: {} });
    return { isError: r.isError, body: JSON.parse((r.content as Array<{ text: string }>)[0]!.text) };
  };
  return { call, close: async () => { await client.close(); await server.close(); } };
}

const deps = { } as Deps;

beforeEach(() => resetRuntimeForTests());
afterEach(() => resetRuntimeForTests());

describe('runtime guard', () => {
  it('is active by default and guard is a no-op', () => {
    expect(runtime.mode()).toBe('active');
    expect(() => runtime.guard('anything')).not.toThrow();
  });

  it('blocks every tool but mcp_status in standby, naming pid and times', () => {
    runtime.setStandby(holder);
    expect(runtime.mode()).toBe('standby');
    expect(runtime.holder()).toEqual(holder);
    expect(() => runtime.guard('mcp_status')).not.toThrow();
    expect(() => runtime.guard('take_over')).toThrow(expect.objectContaining({ code: 'MCP_STANDBY' }));
    let err: unknown;
    try { runtime.guard('search_people'); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(AppError);
    const e = err as AppError;
    expect(e.code).toBe('MCP_STANDBY');
    expect(e.message).toContain('4242');
    expect(e.message).toContain('2026-10-27T08:00:00.000Z');
    expect(e.message).toContain('2026-10-27T09:30:00.000Z');
    expect(e.remedy).toBe(STANDBY_REMEDY);
    expect(e.remedy).not.toContain('take_over');
  });

  it('does not call the handler in standby and reports MCP_STANDBY over the wire', async () => {
    runtime.setStandby(holder);
    const handler = vi.fn(async () => ({ x: 1 }));
    const { call, close } = await connect((s) => registerTool(s, deps, 'work', 'd', z.object({}), handler));
    const r = await call('work');
    expect(handler).not.toHaveBeenCalled();
    expect(r.isError).toBe(true);
    expect(r.body.error.code).toBe('MCP_STANDBY');
    expect(r.body.error.message).toContain('4242');
    await close();
  });

  it('runs handlers when active and touch updates lastActivityAt', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-'));
    let t = Date.parse('2026-10-27T10:00:00Z');
    const res = acquireInstanceLock(dir, () => new Date(t));
    if (res.status !== 'acquired') throw new Error('lock');
    runtime.setActive(res.lock);
    t += 60_000;
    const handler = vi.fn(async () => ({ x: 1 }));
    const { call, close } = await connect((s) => registerTool(s, deps, 'work', 'd', z.object({}), handler));
    const r = await call('work');
    expect(r.body.ok).toBe(true);
    expect(handler).toHaveBeenCalledTimes(1);
    const onDisk = JSON.parse(fs.readFileSync(path.join(dir, 'mcp.lock'), 'utf8'));
    expect(onDisk.lastActivityAt).toBe('2026-10-27T10:01:00.000Z');
    await close();
    runtime.releaseLock();
    expect(fs.existsSync(path.join(dir, 'mcp.lock'))).toBe(false);
  });

  it('setActive flips standby to active and clears the holder', () => {
    runtime.setStandby(holder);
    runtime.setActive({ touch() {}, setBusy() {}, setDashboardUrl() {}, release() {} });
    expect(runtime.mode()).toBe('active');
    expect(runtime.holder()).toBeNull();
  });
});

describe('runtime guard while shutting down', () => {
  it('refuses every tool but mcp_status with SHUTTING_DOWN, active or standby', async () => {
    runtime.beginShutdown();
    runtime.beginShutdown();
    expect(runtime.isShuttingDown()).toBe(true);
    expect(() => runtime.guard('mcp_status')).not.toThrow();
    for (const tool of ['send_message', 'prepare_message', 'check_replies']) {
      expect(() => runtime.guard(tool)).toThrow(expect.objectContaining({ code: 'SHUTTING_DOWN' }));
    }
    runtime.setStandby(holder);
    expect(() => runtime.guard('send_message')).toThrow(expect.objectContaining({ code: 'SHUTTING_DOWN' }));
    const handler = vi.fn(async () => ({ x: 1 }));
    const { call, close } = await connect((s) => registerTool(s, deps, 'send_message', 'd', z.object({}), handler));
    const r = await call('send_message');
    expect(handler).not.toHaveBeenCalled();
    expect(r.body.error.code).toBe('SHUTTING_DOWN');
    await close();
  });
});

describe('mcp_status on standby', () => {
  it('never triggers reactivation', async () => {
    runtime.setStandby(holder);
    const reactivator = vi.fn(async () => undefined);
    runtime.setReactivator(reactivator);
    const deps = {} as Deps;
    const { call, close } = await connect((s) => registerTool(s, deps, 'mcp_status', 'd', z.object({}), async () => ({ ok: 1 })));
    await call('mcp_status');
    expect(reactivator).not.toHaveBeenCalled();
    await close();
  });
});

describe('standby error after a failed reactivation', () => {
  it('includes the last reactivation error', async () => {
    runtime.setStandby(holder);
    runtime.setReactivator(async () => { throw new Error('browser profile is locked'); });
    await runtime.ensureActive();
    expect(runtime.standbyError().message).toContain('browser profile is locked');
  });
});

describe('standby error for a lock whose owner is still starting', () => {
  it('says another MCP is starting instead of naming pid 0', () => {
    runtime.setStandby({ pid: 0, startedAt: '', lastActivityAt: '', busy: false, dashboardUrl: null });
    const e = runtime.standbyError();
    expect(e.code).toBe('MCP_STANDBY');
    expect(e.message).toContain('another LinkedIn outreach MCP is starting; try again in a moment');
    expect(e.message).not.toContain('pid 0');
    expect(e.message).not.toContain('unknown time');
  });
});
