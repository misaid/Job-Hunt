import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocketServer, type WebSocket } from 'ws';
import { nativeHostManifestPath, runBootstrap } from '../../src/cli/bootstrap.js';
import { fakeIo } from './helpers.js';

const bridgeScript = fileURLToPath(new URL('../../bin/jobhunt-bridge.mjs', import.meta.url));
const extensionId = 'abcdefghijklmnopabcdefghijklmnop';
const origin = `chrome-extension://${extensionId}/`;
const nativeHostToken = 'b'.repeat(48);
let root: string;
let child: ChildProcess | null = null;
let wss: WebSocketServer | null = null;
let dashboard: http.Server | null = null;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-native-host-'));
  fs.mkdirSync(path.join(root, 'node_modules'));
  fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(root, 'dist', 'serve.js'), '');
  fs.mkdirSync(path.dirname(tokenFile()), { recursive: true });
});

afterEach(async () => {
  child?.kill();
  child = null;
  if (wss !== null) {
    for (const socket of wss.clients) socket.terminate();
    await new Promise<void>((resolve) => wss!.close(() => resolve()));
    wss = null;
  }
  if (dashboard !== null) {
    await new Promise<void>((resolve) => dashboard!.close(() => resolve()));
    dashboard = null;
  }
  fs.rmSync(root, { recursive: true, force: true });
});

function frame(message: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  return Buffer.concat([head, body]);
}

interface Chunk {
  id: string;
  seq: number;
  total: number;
  data: string;
}

function chunkOf(message: unknown): Chunk | undefined {
  const value = message as { __jobhuntChunk?: Chunk } | null;
  return value?.__jobhuntChunk;
}

function nextFrame(proc: ChildProcess, accept: (message: any) => boolean = () => true): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    const onData = (chunk: Buffer | string): void => {
      buffer = Buffer.concat([buffer, typeof chunk === 'string' ? Buffer.from(chunk) : chunk]);
      while (buffer.length >= 4) {
        const length = buffer.readUInt32LE(0);
        if (buffer.length < length + 4) return;
        const body = buffer.subarray(4, length + 4);
        buffer = buffer.subarray(length + 4);
        let message: unknown;
        try { message = JSON.parse(body.toString('utf8')); } catch { continue; }
        if (!accept(message)) continue;
        proc.stdout!.off('data', onData);
        resolve(message);
        return;
      }
    };
    proc.stdout!.on('data', onData);
    proc.once('error', reject);
  });
}

function readChunks(proc: ChildProcess): Promise<Chunk[]> {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    const chunks: Chunk[] = [];
    const timer = setTimeout(() => { cleanup(); reject(new Error('timed out waiting for chunks')); }, 5_000);
    const cleanup = (): void => {
      clearTimeout(timer);
      proc.stdout!.off('data', onData);
    };
    const onData = (part: Buffer | string): void => {
      buffer = Buffer.concat([buffer, typeof part === 'string' ? Buffer.from(part) : part]);
      while (buffer.length >= 4) {
        const length = buffer.readUInt32LE(0);
        if (buffer.length < length + 4) break;
        const body = buffer.subarray(4, length + 4);
        buffer = buffer.subarray(length + 4);
        let message: unknown;
        try { message = JSON.parse(body.toString('utf8')); } catch { continue; }
        const chunk = chunkOf(message);
        if (chunk === undefined) continue;
        chunks.push(chunk);
        if (chunks.length === chunk.total) { cleanup(); resolve(chunks); return; }
      }
    };
    proc.stdout!.on('data', onData);
    proc.once('error', (err) => { cleanup(); reject(err); });
  });
}

async function waitFor(predicate: () => boolean, label = 'condition'): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`${label} never became true`);
}

function tokenFile(): string {
  return path.join(root, '.config/google-chrome/NativeMessagingHosts/com.jobhunt.bridge.token');
}

describe('nativeHostManifestPath', () => {
  it('uses the Chrome NativeMessagingHosts directory for linux', () => {
    expect(nativeHostManifestPath('linux', '/home/alice')).toBe(
      '/home/alice/.config/google-chrome/NativeMessagingHosts/com.jobhunt.bridge.json',
    );
  });

  it('uses the Chrome NativeMessagingHosts directory for macOS', () => {
    expect(nativeHostManifestPath('darwin', '/Users/alice')).toBe(
      '/Users/alice/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.jobhunt.bridge.json',
    );
  });
});

describe('runBootstrap native host registration', () => {
  it('writes an exact-origin manifest and a private token file', async () => {
    const token = 'a'.repeat(48);
    const io = fakeIo({ env: { JOBHUNT_BRIDGE_TOKEN: token }, home: root, platform: 'linux' });
    expect(await runBootstrap(io, root, ['--extension-id', extensionId])).toBe(0);
    const manifestPath = path.join(root, '.config/google-chrome/NativeMessagingHosts/com.jobhunt.bridge.json');
    const raw = fs.readFileSync(manifestPath, 'utf8');
    const manifest = JSON.parse(raw) as Record<string, unknown>;
    expect(manifest).toEqual({
      name: 'com.jobhunt.bridge',
      description: 'jobhunt CDP bridge',
      path: path.join(root, 'bin', 'jobhunt-bridge.mjs'),
      type: 'stdio',
      allowed_origins: [origin],
    });
    expect(manifest).not.toHaveProperty('arguments');
    expect(raw).not.toContain(token);
    expect(fs.statSync(manifestPath).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(tokenFile(), 'utf8')).toBe(token);
    expect(fs.statSync(tokenFile()).mode & 0o777).toBe(0o600);
    expect(io.outLines).toContain(`bootstrap: native host installed at ${manifestPath}`);
    expect(io.outLines.some((line) => line.includes(path.join(root, 'extension')))).toBe(true);
  });

  it('accepts --extension-id=<id>', async () => {
    const io = fakeIo({ env: { JOBHUNT_BRIDGE_TOKEN: 'a'.repeat(48) }, home: root, platform: 'linux' });
    expect(await runBootstrap(io, root, [`--extension-id=${extensionId}`])).toBe(0);
    const manifestPath = path.join(root, '.config/google-chrome/NativeMessagingHosts/com.jobhunt.bridge.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
    expect(manifest.allowed_origins).toEqual([origin]);
  });

  it('leaves the native host untouched for a bare headless bootstrap', async () => {
    const io = fakeIo({ env: {}, home: root, platform: 'linux' });
    expect(await runBootstrap(io, root)).toBe(0);
    expect(fs.existsSync(path.join(root, '.config/google-chrome/NativeMessagingHosts/com.jobhunt.bridge.json'))).toBe(false);
    expect(io.errLines).toEqual([]);
  });

  it('refuses a malformed extension id before running any install step', async () => {
    const io = fakeIo({ env: { JOBHUNT_BRIDGE_TOKEN: 'a'.repeat(48) }, home: root, platform: 'linux' });
    expect(await runBootstrap(io, root, ['--extension-id', 'not-an-id'])).toBe(1);
    expect(io.calls).toEqual([]);
    expect(io.errLines.join('\n')).toContain('--extension-id');
  });

  it('refuses a malformed token before running any install step', async () => {
    const io = fakeIo({ env: { JOBHUNT_BRIDGE_TOKEN: 'short' }, home: root, platform: 'linux' });
    expect(await runBootstrap(io, root, ['--extension-id', extensionId])).toBe(1);
    expect(io.calls).toEqual([]);
    expect(io.errLines.join('\n')).toContain('JOBHUNT_BRIDGE_TOKEN');
  });

  it('stops with a clear error when the bridge token is missing', async () => {
    const io = fakeIo({ env: {}, home: root, platform: 'linux' });
    expect(await runBootstrap(io, root, ['--extension-id', extensionId])).toBe(1);
    expect(io.errLines.join('\n')).toContain('JOBHUNT_BRIDGE_TOKEN');
    expect(io.outLines.join('\n')).not.toContain('done');
  });
});

describe('jobhunt-bridge', () => {
  it('forwards framed messages using the token beside the manifest when Chrome passes only the origin', async () => {
    wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await once(wss, 'listening');
    const port = (wss.address() as AddressInfo).port;
    const connected = once(wss, 'connection');
    fs.writeFileSync(tokenFile(), nativeHostToken);
    child = spawn(process.execPath, [bridgeScript, origin], {
      env: { ...process.env, HOME: root, JOBHUNT_MCP_WS_URL: `ws://127.0.0.1:${port}/extension` },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const [ws, req] = await connected as [WebSocket, { headers: Record<string, string | string[] | undefined> }];
    expect(req.headers['sec-websocket-protocol']).toBe(`bearer,${nativeHostToken}`);

    const seen: unknown[] = [];
    ws.on('message', (raw) => { seen.push(JSON.parse(String(raw))); });
    const a = { id: 'a', method: 'Runtime.evaluate', params: { expression: '1' } };
    const b = { id: 'b', method: 'Page.navigate', params: { url: 'https://example.test' } };
    child.stdin!.write(Buffer.concat([frame(a), frame(b)]));
    await waitFor(() => seen.length === 2, 'two forwarded messages');
    expect(seen).toEqual([a, b]);

    const incoming = nextFrame(child, (message) => message?.id === 'c');
    ws.send(JSON.stringify({ id: 'c', result: { ok: true } }));
    await expect(incoming).resolves.toEqual({ id: 'c', result: { ok: true } });
  });

  it('exits when Chrome closes the native messaging pipe', async () => {
    wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await once(wss, 'listening');
    const port = (wss.address() as AddressInfo).port;
    const connected = once(wss, 'connection');
    fs.writeFileSync(tokenFile(), nativeHostToken);
    child = spawn(process.execPath, [bridgeScript, origin], {
      env: {
        ...process.env, HOME: root, JOBHUNT_MCP_WS_URL: `ws://127.0.0.1:${port}/extension`,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    await connected;
    child.stdin!.end();
    const [code] = await once(child, 'exit');
    expect(code).toBe(0);
  });

  it('reassembles a response larger than Chrome\'s 1 MiB host message limit', async () => {
    wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await once(wss, 'listening');
    const port = (wss.address() as AddressInfo).port;
    const connected = once(wss, 'connection');
    fs.writeFileSync(tokenFile(), nativeHostToken);
    child = spawn(process.execPath, [bridgeScript, origin], {
      env: { ...process.env, HOME: root, JOBHUNT_MCP_WS_URL: `ws://127.0.0.1:${port}/extension` },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const [ws] = await connected as [WebSocket];
    const big = { id: 'big', result: { data: 'x'.repeat(1_500_000) } };
    const raw = JSON.stringify(big);
    ws.send(raw);
    const chunks = await readChunks(child);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.map((chunk) => chunk.seq)).toEqual(chunks.map((_, index) => index));
    expect(chunks.every((chunk) => chunk.id === 'big' && chunk.total === chunks.length)).toBe(true);
    expect(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk.data, 'base64'))).toString('utf8')).toBe(raw);
    expect(chunks.every((chunk) => chunk.data.length < 700_000)).toBe(true);
  });

  it('pings the MCP socket on an interval', async () => {
    wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await once(wss, 'listening');
    const port = (wss.address() as AddressInfo).port;
    const connected = once(wss, 'connection');
    fs.writeFileSync(tokenFile(), nativeHostToken);
    let pings = 0;
    child = spawn(process.execPath, [bridgeScript, origin], {
      env: {
        ...process.env, HOME: root,
        JOBHUNT_MCP_WS_URL: `ws://127.0.0.1:${port}/extension`,
        JOBHUNT_BRIDGE_PING_MS: '20',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const [ws] = await connected as [WebSocket];
    ws.on('ping', () => { pings += 1; });
    await waitFor(() => pings > 0, 'websocket ping');
  });

  it('reconnects with capped backoff after the socket closes', async () => {
    wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await once(wss, 'listening');
    const port = (wss.address() as AddressInfo).port;
    fs.writeFileSync(tokenFile(), nativeHostToken);
    child = spawn(process.execPath, [bridgeScript, origin], {
      env: {
        ...process.env, HOME: root,
        JOBHUNT_MCP_WS_URL: `ws://127.0.0.1:${port}/extension`,
        JOBHUNT_BRIDGE_RETRY_MS: '20',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const [first] = await once(wss, 'connection') as [WebSocket];
    first.close();
    await once(wss, 'connection');
  });

  it('pushes a compact popup summary from the dashboard without exposing the token', async () => {
    const dashboardToken = 'c'.repeat(48);
    let dashboardStatus = 200;
    let seenToken: string | undefined;
    let body = {
      generatedAt: new Date().toISOString(),
      goals: {
        applied: { value: 2, goal: 5 },
        invites: { value: 5, goal: 5 },
        messages: { value: 0, goal: 0 },
      },
      counts: { pendingApprovals: 3, sent: 120 },
      rungs: { groups: [{ rung: 'replied_awaiting', entries: [{ personId: 'p1' }, { personId: 'p2' }] }] },
      browserQueue: { holding: 'Claude', waiting: 2 },
      secret: 'never leave this machine',
    };
    dashboard = http.createServer((req, res) => {
      seenToken = Array.isArray(req.headers['x-dashboard-token']) ? req.headers['x-dashboard-token'][0] : req.headers['x-dashboard-token'];
      setTimeout(() => {
        res.writeHead(dashboardStatus, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      }, 10);
    });
    await new Promise<void>((resolve) => dashboard!.listen(0, '127.0.0.1', resolve));
    const dashboardPort = (dashboard.address() as AddressInfo).port;

    wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await once(wss, 'listening');
    const port = (wss.address() as AddressInfo).port;
    const connected = once(wss, 'connection');
    fs.writeFileSync(tokenFile(), nativeHostToken);
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, 'dashboard-token'), dashboardToken);
    child = spawn(process.execPath, [bridgeScript, origin], {
      env: {
        ...process.env,
        HOME: root,
        JOBHUNT_MCP_WS_URL: `ws://127.0.0.1:${port}/extension`,
        JOBHUNT_BRIDGE_DASHBOARD_URL: `http://127.0.0.1:${dashboardPort}/api/summary`,
        JOBHUNT_BRIDGE_SUMMARY_MS: '20',
        LINKEDIN_MCP_DATA_DIR: root,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    await connected;

    const first = await nextFrame(child) as { type: string; summary: unknown };
    expect(first.type).toBe('jobhunt:summary');
    expect(first.summary).toEqual({
      goals: {
        applied: { value: 2, goal: 5 },
        invites: { value: 5, goal: 5 },
        messages: { value: 0, goal: 0 },
      },
      needsAttention: 3,
      repliesWaiting: 2,
      browserQueue: { holding: 'Claude', waiting: 2 },
    });
    expect(JSON.stringify(first)).not.toContain(dashboardToken);
    expect(JSON.stringify(first)).not.toContain('secret');
    expect(seenToken).toBe(dashboardToken);

    body = { ...body, goals: { ...body.goals, applied: { value: 3, goal: 5 } } };
    const refreshed = await nextFrame(child) as { type: string; summary: { goals: { applied: { value: number } } } };
    expect(refreshed.type).toBe('jobhunt:summary');
    expect(refreshed.summary.goals.applied.value).toBe(3);

    dashboardStatus = 500;
    const unavailable = await nextFrame(child) as { type: string; summary: unknown };
    expect(unavailable).toEqual({ type: 'jobhunt:summary', summary: null });
  });

  it('recovers when a summary fetch stalls past its timeout', async () => {
    dashboard = http.createServer((_req) => {
      // Never respond: the host must time out, push unavailable, and poll again.
    });
    await new Promise<void>((resolve) => dashboard!.listen(0, '127.0.0.1', resolve));
    const dashboardPort = (dashboard.address() as AddressInfo).port;

    wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await once(wss, 'listening');
    const port = (wss.address() as AddressInfo).port;
    const connected = once(wss, 'connection');
    fs.writeFileSync(tokenFile(), nativeHostToken);
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, 'dashboard-token'), 'd'.repeat(48));
    child = spawn(process.execPath, [bridgeScript, origin], {
      env: {
        ...process.env,
        HOME: root,
        JOBHUNT_MCP_WS_URL: `ws://127.0.0.1:${port}/extension`,
        JOBHUNT_BRIDGE_DASHBOARD_URL: `http://127.0.0.1:${dashboardPort}/api/summary`,
        JOBHUNT_BRIDGE_SUMMARY_MS: '40',
        JOBHUNT_BRIDGE_SUMMARY_TIMEOUT_MS: '20',
        LINKEDIN_MCP_DATA_DIR: root,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    await connected;

    const unavailable = await nextFrame(child, (message) => message?.type === 'jobhunt:summary') as { summary: unknown };
    expect(unavailable.summary).toBeNull();
    const second = await nextFrame(child, (message) => message?.type === 'jobhunt:summary') as { summary: unknown };
    expect(second.summary).toBeNull();
  });

  it('bounds the offline queue and warns on stderr', async () => {
    fs.writeFileSync(tokenFile(), nativeHostToken);
    child = spawn(process.execPath, [bridgeScript, origin], {
      env: {
        ...process.env, HOME: root,
        JOBHUNT_MCP_WS_URL: 'ws://127.0.0.1:1/extension',
        JOBHUNT_BRIDGE_RETRY_MS: '1000',
        JOBHUNT_BRIDGE_QUEUE_LIMIT: '1',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    for (let i = 0; i < 3; i += 1) {
      child.stdin!.write(frame({ id: `q${i}`, method: 'Runtime.evaluate', params: {} }));
    }
    let stderr = '';
    child.stderr!.setEncoding('utf8').on('data', (text: string) => { stderr += text; });
    await waitFor(() => stderr.includes('queue full'), 'queue-full warning');
  });
});
