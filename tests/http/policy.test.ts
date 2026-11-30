import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../../src/mcp/build-server.js';
import { deniedTools } from '../../src/http/policy.js';
import { buildStandbyDeps } from '../../src/deps.js';
import { loadConfig } from '../../src/config.js';
import type { ClientName } from '../../src/http/clients.js';
import { loadOrCreateDashboardToken } from '../../src/dashboard/token.js';
import { runtime, resetRuntimeForTests } from '../../src/runtime/runtime.js';

const dirs: string[] = [];
const prev = process.env.LINKEDIN_MCP_DATA_DIR;
afterEach(() => {
  if (prev === undefined) delete process.env.LINKEDIN_MCP_DATA_DIR;
  else process.env.LINKEDIN_MCP_DATA_DIR = prev;
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

async function listTools(client?: ClientName): Promise<string[]> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'policy-'));
  dirs.push(dir);
  process.env.LINKEDIN_MCP_DATA_DIR = dir;
  const server = buildServer(buildStandbyDeps(loadConfig()), { client });
  const mcp = new Client({ name: 'test-client', version: '0.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([mcp.connect(a), server.connect(b)]);
  const { tools } = await mcp.listTools();
  const prompts = await mcp.listPrompts();
  expect(prompts.prompts.map((p) => p.name)).toContain('draft_outreach');
  await mcp.close();
  await server.close();
  return tools.map((t) => t.name);
}

async function statusText(client?: ClientName): Promise<{ text: string; token: string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'policy-status-'));
  dirs.push(dir);
  process.env.LINKEDIN_MCP_DATA_DIR = dir;
  const token = loadOrCreateDashboardToken(dir);
  expect(fs.readFileSync(path.join(dir, 'dashboard-token'), 'utf8').trim()).toBe(token);
  resetRuntimeForTests();
  runtime.setActive({ touch() {}, setBusy() {}, setDashboardUrl() {}, release() {} });
  runtime.setDashboardUrl(`http://127.0.0.1:8787/?t=${token}`);
  try {
    const server = buildServer(buildStandbyDeps(loadConfig()), { client });
    const mcp = new Client({ name: 'test-client', version: '0.0.0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([mcp.connect(a), server.connect(b)]);
    const r = await mcp.callTool({ name: 'mcp_status', arguments: {} });
    await mcp.close();
    await server.close();
    return { text: (r.content as Array<{ text: string }>)[0]!.text, token };
  } finally {
    resetRuntimeForTests();
  }
}

describe('mcp_status never hands the dashboard token to HTTP clients', () => {
  for (const c of ['muse', 'claude', 'codex'] as const) {
    it(`${c} sees no token`, async () => {
      const { text, token } = await statusText(c);
      expect(text).not.toContain('t=');
      expect(text).not.toContain(token);
      expect(JSON.parse(text).data.dashboardUrl).toBe('http://127.0.0.1:8787/');
    });
  }
  it('stdio build keeps the token-bearing url', async () => {
    const { text, token } = await statusText();
    expect(JSON.parse(text).data.dashboardUrl).toBe(`http://127.0.0.1:8787/?t=${token}`);
  });
});

describe('client tool policy', () => {
  it('muse tool list excludes denied tools', async () => {
    const names = await listTools('muse');
    for (const denied of deniedTools('muse')) expect(names).not.toContain(denied);
    expect(names).toContain('list_campaigns');
  });
  it('muse sees the scheduled-task and notification tools', async () => {
    const names = await listTools('muse');
    for (const tool of ['create_scheduled_task', 'list_scheduled_tasks', 'cancel_scheduled_task', 'delete_scheduled_task', 'list_notifications', 'mark_notification']) {
      expect(names).toContain(tool);
    }
  });
  it('claude and codex lists include send_message', async () => {
    expect(await listTools('claude')).toContain('send_message');
    expect(await listTools('codex')).toContain('send_message');
  });
  it('no client sees take_over: the tool is gone', async () => {
    for (const c of ['claude', 'codex', 'muse', undefined] as const) expect(await listTools(c)).not.toContain('take_over');
  });
  it('stdio build (no client) lists all tools', async () => {
    const names = await listTools();
    for (const n of ['send_message', 'auth_status', 'export_data']) expect(names).toContain(n);
  });
  it('denied sets match the policy', () => {
    expect([...deniedTools('claude')]).toEqual([]);
    expect(deniedTools('muse').size).toBe(10);
  });
  it('muse cannot change settings but can still read them', async () => {
    const names = await listTools('muse');
    expect(names).not.toContain('update_settings');
    expect(names).toContain('get_settings');
  });
  it('every denied name exists in the unfiltered tool list, so a rename cannot open a hole', async () => {
    const all = await listTools();
    for (const c of ['muse', 'claude', 'codex'] as const) {
      for (const name of deniedTools(c)) expect(all, `${c} denies unknown tool ${name}`).toContain(name);
    }
  });
  it('codex and claude still see send_message; muse does not', async () => {
    expect(await listTools('codex')).toContain('send_message');
    expect(await listTools('claude')).toContain('send_message');
    expect(await listTools('muse')).not.toContain('send_message');
  });
  it('muse cannot clear or set LinkedIn drafts', async () => {
    const muse = await listTools('muse');
    for (const tool of ['clear_message_draft', 'set_message_draft']) expect(muse).not.toContain(tool);
    for (const client of ['claude', 'codex'] as const) {
      const names = await listTools(client);
      for (const tool of ['clear_message_draft', 'set_message_draft']) expect(names).toContain(tool);
    }
  });
});
