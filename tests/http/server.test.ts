import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { buildStandbyDeps, type MutableDeps } from '../../src/deps.js';
import { loadConfig } from '../../src/config.js';
import { startMcpHttpServer } from '../../src/http/server.js';
import { loadOrCreateClientTokens, revokeClient, clientsPath, type ClientName } from '../../src/http/clients.js';
import { resetRuntimeForTests } from '../../src/runtime/runtime.js';

let dir: string;
let deps: MutableDeps;
let server: Awaited<ReturnType<typeof startMcpHttpServer>>;
let tokens: Record<ClientName, string | null>;

async function start(extra: { allowedHosts?: string[]; allowedTailscaleLogins?: string[] } = {}): Promise<void> {
  server = await startMcpHttpServer({ deps, port: 0, allowedHosts: extra.allowedHosts ?? [], allowedTailscaleLogins: extra.allowedTailscaleLogins });
}

beforeEach(async () => {
  resetRuntimeForTests();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-http-'));
  deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }));
  tokens = loadOrCreateClientTokens(dir);
  await start();
});
afterEach(async () => {
  await server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function connect(headers: Record<string, string>): Promise<Client> {
  const client = new Client({ name: 't', version: '0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers } }));
  return client;
}
const bearer = (name: ClientName): Record<string, string> => ({ Authorization: `Bearer ${tokens[name]}` });

const initBody = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
async function post(headers: Record<string, string>, url = server.url, body = initBody): Promise<number> {
  const res = await fetch(url, {
    method: 'POST', body,
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
  });
  await res.text();
  return res.status;
}

/** fetch refuses to override Host, so use node:http for that. */
function rawPost(headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: server.port, path: '/mcp', method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode ?? 0));
    });
    req.on('error', reject);
    req.end(initBody);
  });
}

describe('streamable HTTP MCP server', () => {
  it('each client token lists tools', async () => {
    for (const name of ['claude', 'codex', 'muse'] as const) {
      const client = await connect(bearer(name));
      const { tools } = await client.listTools();
      expect(tools.length).toBeGreaterThan(5);
      await client.close();
    }
  });

  it('unauthenticated request is 401', async () => {
    const res = await fetch(server.url, { method: 'POST', body: initBody, headers: { 'content-type': 'application/json' } });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toMatch(/^Bearer/);
  });

  it('revoked token is 401', async () => {
    const old = tokens.codex;
    revokeClient(dir, 'codex');
    expect(await post({ Authorization: `Bearer ${old}` })).toBe(401);
    expect(await post(bearer('claude'))).toBe(200);
  });

  it('lowercase bearer, double space, empty token and ?token= query are 401', async () => {
    const t = tokens.claude as string;
    expect(await post({ Authorization: `bearer ${t}` })).toBe(401);
    expect(await post({ Authorization: `Bearer  ${t}` })).toBe(401);
    expect(await post({ Authorization: 'Bearer ' })).toBe(401);
    expect(await post({}, `${server.url}?token=${t}`)).toBe(401);
    expect(await post({ Authorization: `Bearer ${t}` })).toBe(200);
  });

  it('foreign Host header is 403 even with a valid token', async () => {
    expect(await rawPost({ ...bearer('claude'), Host: 'evil.example.com' })).toBe(403);
    expect(await rawPost({ ...bearer('claude'), Host: 'LOCALHOST:9999' })).toBe(200);
  });

  it('bracketed IPv6 and look-alike hosts', async () => {
    expect(await rawPost({ ...bearer('claude'), Host: `[::1]:${server.port}` })).toBe(200);
    expect(await rawPost({ ...bearer('claude'), Host: '[::1]' })).toBe(200);
    expect(await rawPost({ ...bearer('claude'), Host: '[::1]evil.com' })).toBe(403);
    expect(await rawPost({ ...bearer('claude'), Host: '[::1]:80evil' })).toBe(403);
    expect(await rawPost({ ...bearer('claude'), Host: '127.0.0.1.evil.com' })).toBe(403);
    expect(await rawPost({ ...bearer('claude'), Host: 'localhost.evil.com' })).toBe(403);
  });

  it('allowedHosts entries are accepted case-insensitively', async () => {
    await server.close();
    await start({ allowedHosts: ['Box.tail1234.ts.net'] });
    expect(await rawPost({ ...bearer('claude'), Host: 'box.TAIL1234.ts.net' })).toBe(200);
  });

  it('tailscale login not on the allowlist is 403 when an allowlist is set', async () => {
    await server.close();
    await start({ allowedTailscaleLogins: ['me@example.com'] });
    expect(await post({ ...bearer('claude'), 'Tailscale-User-Login': 'other@example.com' })).toBe(403);
    expect(await post(bearer('claude'))).toBe(403);
    expect(await post({ ...bearer('claude'), 'Tailscale-User-Login': 'ME@example.com' })).toBe(200);
  });

  it('only POST /mcp is served', async () => {
    expect((await fetch(server.url, { method: 'GET', headers: bearer('claude') })).status).toBe(405);
    expect((await fetch(`http://127.0.0.1:${server.port}/other`, { method: 'POST', headers: bearer('claude') })).status).toBe(404);
  });

  it('oversized body is 413', async () => {
    const big = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'x', params: { pad: 'a'.repeat(1_100_000) } });
    expect(await post(bearer('claude'), server.url, big)).toBe(413);
  });

  it('oversized body is still audited as an error', async () => {
    const big = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'x', params: { pad: 'a'.repeat(1_100_000) } });
    expect(await post(bearer('codex'), server.url, big)).toBe(413);
    await new Promise((r) => setTimeout(r, 50));
    const lines = fs.readFileSync(path.join(dir, 'audit.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, string>);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ client: 'codex', method: 'invalid', outcome: 'error' });
  });

  it('every element of a batch is audited', async () => {
    const batch = JSON.stringify([
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'mcp_status', arguments: {} } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'auth_status', arguments: {} } },
    ]);
    await post(bearer('claude'), server.url, batch);
    await new Promise((r) => setTimeout(r, 50));
    const lines = fs.readFileSync(path.join(dir, 'audit.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, string>);
    expect(lines.map((l) => `${l.method}:${l.tool ?? ''}`)).toEqual(['tools/list:', 'tools/call:mcp_status', 'tools/call:auth_status']);
  });

  it('muse direct tools/call of send_message is rejected', async () => {
    const client = await connect(bearer('muse'));
    let rejected = false;
    try {
      const result = await client.callTool({ name: 'send_message', arguments: { approvalId: 'x' } });
      rejected = result.isError === true;
    } catch {
      rejected = true;
    }
    expect(rejected).toBe(true);
    await client.close();
    const lines = fs.readFileSync(path.join(dir, 'audit.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, string>);
    expect(lines.find((l) => l.tool === 'send_message')?.outcome).toBe('error');
  });

  it('muse cannot call send_message (tool absent)', async () => {
    const client = await connect(bearer('muse'));
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).not.toContain('send_message');
    const claude = await connect(bearer('claude'));
    expect((await claude.listTools()).tools.map((t) => t.name)).toContain('send_message');
    await client.close();
    await claude.close();
  });

  it('audit.log records client and tool name for a tools/call', async () => {
    const client = await connect(bearer('codex'));
    await client.callTool({ name: 'mcp_status', arguments: {} });
    await client.close();
    const lines = fs.readFileSync(path.join(dir, 'audit.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, string>);
    const call = lines.find((l) => l.method === 'tools/call');
    expect(call).toMatchObject({ client: 'codex', tool: 'mcp_status', outcome: 'ok' });
    expect(typeof call?.at).toBe('string');
    expect(fs.statSync(path.join(dir, 'audit.log')).mode & 0o777).toBe(0o600);
  });

  it('audit.log marks a failing tool result as error and never logs unauthenticated requests', async () => {
    await post({});
    const client = await connect(bearer('claude'));
    await client.callTool({ name: 'set_person_note', arguments: { personId: 'nope', note: 'x' } });
    await client.close();
    const lines = fs.readFileSync(path.join(dir, 'audit.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, string>);
    expect(lines.every((l) => l.client === 'claude')).toBe(true);
    expect(lines.find((l) => l.tool === 'set_person_note')?.outcome).toBe('error');
  });

  it('a record saved by one client is returned to another', async () => {
    const person = deps.store.upsertPerson({ profileSlug: 'dana', name: 'Dana', headline: 'Eng at Acme', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/dana/', degree: 2 });
    const claude = await connect(bearer('claude'));
    const saved = await claude.callTool({ name: 'set_person_note', arguments: { personId: person.id, note: 'met at KubeCon' } });
    expect(saved.isError).not.toBe(true);
    const codex = await connect(bearer('codex'));
    const ctx = await codex.callTool({ name: 'get_outreach_context', arguments: { personId: person.id } });
    expect(JSON.stringify(ctx.content)).toContain('met at KubeCon');
    await claude.close();
    await codex.close();
  });

  it('a corrupt clients.json is 401 and logs once to stderr', async () => {
    const t = tokens.claude as string;
    fs.writeFileSync(clientsPath(dir), '{not json');
    const seen: string[] = [];
    const orig = console.error;
    console.error = (...a: unknown[]) => { seen.push(a.join(' ')); };
    try {
      expect(await post({ Authorization: `Bearer ${t}` })).toBe(401);
      expect(await post({ Authorization: `Bearer ${t}` })).toBe(401);
    } finally { console.error = orig; }
    expect(seen.filter((s) => s.includes('clients.json'))).toHaveLength(1);
  });
});
