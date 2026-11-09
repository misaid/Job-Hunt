import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRegisterCommand, parseMcpList, probeMcpPort, registerWithClaudeCode } from '../../src/cli/register.js';
import { clientsPath, loadOrCreateClientTokens } from '../../src/http/clients.js';
import { fakeIo, type FakeIo } from './helpers.js';

let dataDir: string;
beforeEach(() => { dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-reg-')); });
afterEach(() => { fs.rmSync(dataDir, { recursive: true, force: true }); });

const ok = { code: 0, stdout: '', stderr: '' };
const down = async () => false;
const up = async () => true;

function claudeIo(list: string, extra: Partial<Parameters<typeof fakeIo>[0]> = {}): FakeIo {
  return fakeIo({
    run: (_cmd, args) => (args[1] === 'list' ? { code: 0, stdout: list, stderr: '' } : ok),
    ...extra,
  });
}
const allOutput = (io: FakeIo) => [...io.outLines, ...io.errLines].join('\n');

describe('registerWithClaudeCode', () => {
  it('adds the server with the exact claude mcp add argv and the stored claude token', async () => {
    const io = claudeIo('No MCP servers configured.\n');
    const result = await registerWithClaudeCode(io, { dataDir }, { probe: down });
    const token = loadOrCreateClientTokens(dataDir).claude;
    expect(token).toMatch(/^[a-f0-9]{48}$/);
    expect(result).toMatchObject({ added: true, reusedExisting: false });
    expect(io.calls).toEqual([
      { cmd: 'claude', args: ['mcp', 'list'] },
      {
        cmd: 'claude',
        args: ['mcp', 'add', '--transport', 'http', '--scope', 'user', 'jobhunt', 'http://127.0.0.1:8788/mcp', '--header', `Authorization: Bearer ${token}`],
      },
    ]);
  });

  it('creates the token file with the existing helper when it is missing', async () => {
    expect(fs.existsSync(clientsPath(dataDir))).toBe(false);
    await registerWithClaudeCode(claudeIo(''), { dataDir }, { probe: down });
    expect(fs.existsSync(clientsPath(dataDir))).toBe(true);
  });

  it('uses a custom port in the URL and probes that port', async () => {
    const probed: number[] = [];
    const io = claudeIo('');
    await registerWithClaudeCode(io, { dataDir, port: 9001 }, { probe: async (p) => { probed.push(p); return false; } });
    expect(probed).toEqual([9001]);
    expect(io.calls[1]?.args).toContain('http://127.0.0.1:9001/mcp');
  });

  it('never prints the token on out or err, on success or failure', async () => {
    const token = (): string => loadOrCreateClientTokens(dataDir).claude as string;
    const okIo = claudeIo('');
    await registerWithClaudeCode(okIo, { dataDir }, { probe: down });
    expect(allOutput(okIo)).not.toContain(token());

    const failIo = fakeIo({
      run: (_cmd, args) => (args[1] === 'list'
        ? ok
        : { code: 1, stdout: '', stderr: `error: could not add header Authorization: Bearer ${token()}` }),
    });
    const failed = await registerWithClaudeCode(failIo, { dataDir }, { probe: down });
    expect(failed.added).toBe(false);
    expect(allOutput(failIo)).not.toContain(token());
    expect(allOutput(failIo)).toContain('Bearer ****');

    const missingIo = fakeIo({ run: () => { throw new Error('spawn claude ENOENT'); } });
    await registerWithClaudeCode(missingIo, { dataDir }, { probe: down });
    expect(allOutput(missingIo)).not.toContain(token());
  });

  it('does not re-add when claude mcp list already shows a jobhunt entry for the local port', async () => {
    const list = [
      'Checking MCP server health...',
      '',
      'jobhunt: http://127.0.0.1:8788/mcp (HTTP) - ✓ Connected',
    ].join('\n');
    const io = claudeIo(list);
    const result = await registerWithClaudeCode(io, { dataDir }, { probe: up });
    expect(result).toMatchObject({ added: false, reusedExisting: true });
    expect(io.calls.map((c) => c.args.slice(0, 2).join(' '))).toEqual(['mcp list']);
  });

  it('treats a legacy linkedin-outreach entry on localhost as existing, even when the port is down', async () => {
    const io = claudeIo('linkedin-outreach: http://localhost:8788/mcp (HTTP) - ✗ Failed to connect\n');
    const result = await registerWithClaudeCode(io, { dataDir }, { probe: down });
    expect(result).toMatchObject({ added: false, reusedExisting: true });
    expect(io.calls).toHaveLength(1);
  });

  it('adds the entry when a jobhunt entry points at a different port', async () => {
    const io = claudeIo('jobhunt: http://127.0.0.1:9999/mcp (HTTP) - ✓ Connected\n');
    const result = await registerWithClaudeCode(io, { dataDir }, { probe: down });
    expect(result.added).toBe(true);
  });

  it('does not match a port that merely starts with the same digits', async () => {
    const io = claudeIo('jobhunt: http://127.0.0.1:87880/mcp (HTTP)\n');
    expect((await registerWithClaudeCode(io, { dataDir }, { probe: down })).added).toBe(true);
  });

  it('reports a port that already answers as reusedExisting, still adds the entry, and installs no service', async () => {
    const io = claudeIo('');
    const result = await registerWithClaudeCode(io, { dataDir }, { probe: up });
    expect(result).toMatchObject({ added: true, reusedExisting: true });
    expect(io.calls.every((c) => c.cmd === 'claude')).toBe(true);
    expect(allOutput(io)).toContain('already answering');
  });

  it('prints the exact command with a masked token and returns added:false when claude is not on PATH', async () => {
    const io = fakeIo({ run: () => { throw new Error('spawn claude ENOENT'); } });
    const result = await registerWithClaudeCode(io, { dataDir }, { probe: down });
    expect(result).toMatchObject({ added: false, reusedExisting: false, registered: false });
    const text = allOutput(io);
    expect(text).toContain('claude mcp add --transport http --scope user jobhunt http://127.0.0.1:8788/mcp --header "Authorization: Bearer ****"');
    expect(text).toContain(clientsPath(dataDir));
  });

  it('reports a failing claude mcp add on err without throwing', async () => {
    const io = fakeIo({ run: (_c, args) => (args[1] === 'list' ? ok : { code: 1, stdout: '', stderr: 'MCP server jobhunt already exists' }) });
    const result = await registerWithClaudeCode(io, { dataDir }, { probe: down });
    expect(result).toMatchObject({ added: false, registered: false });
    expect(io.errLines.join('\n')).toContain('already exists');
  });

  it('refuses a revoked claude token with a rotate hint', async () => {
    fs.writeFileSync(clientsPath(dataDir), JSON.stringify({ claude: null, codex: 'a'.repeat(48), muse: 'b'.repeat(48) }));
    await expect(registerWithClaudeCode(claudeIo(''), { dataDir }, { probe: down })).rejects.toThrow(/revoked.*rotate claude/s);
  });
});

describe('parseMcpList', () => {
  it('finds entries across output formats and ignores unrelated lines', () => {
    const text = [
      'Checking MCP server health...',
      'jobhunt - http://[::1]:8788/mcp (http): connected',
      'other: http://127.0.0.1:8788/mcp (HTTP)',
    ].join('\n');
    expect(parseMcpList(text, 8788)).toBe(true);
    expect(parseMcpList('other: http://127.0.0.1:8788/mcp', 8788)).toBe(false);
    expect(parseMcpList('', 8788)).toBe(false);
  });
});

describe('jobhunt register', () => {
  it('uses the configured data dir and port and exits 0 on success', async () => {
    const io = claudeIo('', { env: { LINKEDIN_MCP_DATA_DIR: dataDir, LINKEDIN_MCP_HTTP_PORT: '9002' } });
    expect(await createRegisterCommand({ probe: down })([], io)).toBe(0);
    expect(fs.existsSync(clientsPath(dataDir))).toBe(true);
    expect(io.calls[1]?.args).toContain('http://127.0.0.1:9002/mcp');
    expect(io.outLines.join('\n')).toContain('Added');
  });

  it('exits 0 when an entry already exists and 1 when nothing could be registered', async () => {
    const existing = claudeIo('jobhunt: http://127.0.0.1:8788/mcp (HTTP)\n', { env: { LINKEDIN_MCP_DATA_DIR: dataDir } });
    expect(await createRegisterCommand({ probe: up })([], existing)).toBe(0);
    const missing = fakeIo({ env: { LINKEDIN_MCP_DATA_DIR: dataDir }, run: () => { throw new Error('ENOENT'); } });
    expect(await createRegisterCommand({ probe: down })([], missing)).toBe(1);
  });
});

describe('probeMcpPort', () => {
  async function serve(status: number, headers: Record<string, string>) {
    const server = http.createServer((_req, res) => { res.writeHead(status, headers); res.end('{}'); });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    return { port: (server.address() as AddressInfo).port, close: () => new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); }) };
  }

  it('recognises our server by its 401 Bearer challenge', async () => {
    const s = await serve(401, { 'www-authenticate': 'Bearer realm="linkedin-outreach"' });
    try { expect(await probeMcpPort(s.port)).toBe(true); } finally { await s.close(); }
  });

  it('does not treat some other server as ours', async () => {
    const s = await serve(200, {});
    try { expect(await probeMcpPort(s.port)).toBe(false); } finally { await s.close(); }
  });

  it('is false when nothing listens', async () => {
    const s = await serve(200, {});
    await s.close();
    expect(await probeMcpPort(s.port)).toBe(false);
  });
});
