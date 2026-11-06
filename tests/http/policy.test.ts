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

describe('client tool policy', () => {
  it('muse tool list excludes denied tools', async () => {
    const names = await listTools('muse');
    for (const denied of deniedTools('muse')) expect(names).not.toContain(denied);
    expect(names).toContain('list_campaigns');
  });
  it('muse sees the scheduled-task and notification tools', async () => {
    const names = await listTools('muse');
    for (const tool of ['create_scheduled_task', 'list_scheduled_tasks', 'cancel_scheduled_task', 'list_notifications', 'mark_notification']) {
      expect(names).toContain(tool);
    }
  });
  it('claude and codex lists include send_message', async () => {
    expect(await listTools('claude')).toContain('send_message');
    expect(await listTools('codex')).toContain('send_message');
  });
  it('no HTTP client sees take_over', async () => {
    for (const c of ['claude', 'codex', 'muse'] as const) expect(await listTools(c)).not.toContain('take_over');
  });
  it('stdio build (no client) lists all tools', async () => {
    const names = await listTools();
    for (const n of ['take_over', 'send_message', 'auth_status', 'export_data']) expect(names).toContain(n);
  });
  it('denied sets match the policy', () => {
    expect([...deniedTools('claude')]).toEqual(['take_over']);
    expect(deniedTools('muse').size).toBe(8);
  });
});
