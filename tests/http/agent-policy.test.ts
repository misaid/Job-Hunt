import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../../src/mcp/build-server.js';
import { buildStandbyDeps } from '../../src/deps.js';
import { loadConfig } from '../../src/config.js';
import { CLIENT_NAMES } from '../../src/http/clients.js';
import { deniedTools, type PolicyClient } from '../../src/http/policy.js';
import { AGENT_TOOL_KINDS, toolKind } from '../../src/http/agent-policy.js';

const dirs: string[] = [];
const prev = process.env.LINKEDIN_MCP_DATA_DIR;
afterEach(() => {
  if (prev === undefined) delete process.env.LINKEDIN_MCP_DATA_DIR;
  else process.env.LINKEDIN_MCP_DATA_DIR = prev;
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

async function listTools(client?: PolicyClient): Promise<string[]> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-policy-'));
  dirs.push(dir);
  process.env.LINKEDIN_MCP_DATA_DIR = dir;
  const server = buildServer(buildStandbyDeps(loadConfig()), client ? { client } : {});
  const mcp = new Client({ name: 'test-client', version: '0.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([mcp.connect(a), server.connect(b)]);
  const { tools } = await mcp.listTools();
  await mcp.close();
  await server.close();
  return tools.map((t) => t.name);
}

describe('agent permission profile', () => {
  it('classifies every registered tool, and names no tool that does not exist', async () => {
    const all = await listTools();
    expect(Object.keys(AGENT_TOOL_KINDS).sort()).toEqual([...all].sort());
  });

  it('offers exactly the non-denied tools, with no sends and no record_humanized', async () => {
    const all = await listTools();
    const names = await listTools('agent');
    const expected = all.filter((n) => toolKind(n) !== 'denied');
    expect([...names].sort()).toEqual([...expected].sort());
    expect(names.filter((n) => n.includes('send'))).toEqual([]);
    expect(names).not.toContain('record_humanized');
    expect(names).toContain('prepare_message');
  });

  it('deniedTools(agent) is exactly the denied kinds', () => {
    const denied = Object.entries(AGENT_TOOL_KINDS).filter(([, k]) => k === 'denied').map(([n]) => n);
    expect([...deniedTools('agent')].sort()).toEqual(denied.sort());
  });

  it('toolKind returns undefined for an unknown name', () => {
    expect(toolKind('nope')).toBeUndefined();
    expect(toolKind('send_message')).toBe('denied');
  });

  it('agent is not a client name, so no bearer token can be minted for it', () => {
    expect(CLIENT_NAMES as readonly string[]).not.toContain('agent');
  });
});
