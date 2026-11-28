import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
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
let root: string;
let child: ChildProcess | null = null;
let wss: WebSocketServer | null = null;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-native-host-'));
  fs.mkdirSync(path.join(root, 'node_modules'));
  fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(root, 'dist', 'serve.js'), '');
});
afterEach(async () => {
  child?.kill();
  child = null;
  if (wss !== null) {
    for (const socket of wss.clients) socket.terminate();
    await new Promise<void>((resolve) => wss!.close(() => resolve()));
    wss = null;
  }
  fs.rmSync(root, { recursive: true, force: true });
});

function frame(message: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  return Buffer.concat([head, body]);
}

function nextFrame(proc: ChildProcess): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    const onData = (chunk: Buffer | string): void => {
      buffer = Buffer.concat([buffer, typeof chunk === 'string' ? Buffer.from(chunk) : chunk]);
      if (buffer.length < 4) return;
      const length = buffer.readUInt32LE(0);
      if (buffer.length < length + 4) return;
      proc.stdout!.off('data', onData);
      try { resolve(JSON.parse(buffer.subarray(4, length + 4).toString('utf8'))); }
      catch (err) { reject(err); }
    };
    proc.stdout!.on('data', onData);
    proc.once('error', reject);
  });
}

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('condition never became true');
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
  it('writes a manifest whose arguments carry the client token', async () => {
    const token = 'a'.repeat(48);
    const io = fakeIo({ env: { JOBHUNT_BRIDGE_TOKEN: token }, home: root, platform: 'linux' });
    expect(await runBootstrap(io, root)).toBe(0);
    const manifestPath = path.join(root, '.config/google-chrome/NativeMessagingHosts/com.jobhunt.bridge.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
    expect(manifest).toEqual({
      name: 'com.jobhunt.bridge',
      description: 'jobhunt CDP bridge',
      path: path.join(root, 'bin', 'jobhunt-bridge.mjs'),
      type: 'stdio',
      allowed_origins: ['chrome-extension://*/*'],
      arguments: [token],
    });
    expect(io.outLines).toContain(`bootstrap: native host installed at ${manifestPath}`);
  });

  it('stops with a clear error when the bridge token is missing', async () => {
    const io = fakeIo();
    expect(await runBootstrap(io, root)).toBe(1);
    expect(io.errLines.join('\n')).toContain('JOBHUNT_BRIDGE_TOKEN');
    expect(io.outLines.join('\n')).not.toContain('done');
  });
});

describe('jobhunt-bridge', () => {
  it('forwards framed messages both ways and drains every frame from one chunk', async () => {
    wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await once(wss, 'listening');
    const port = (wss.address() as AddressInfo).port;
    const connected = once(wss, 'connection');
    child = spawn(process.execPath, [bridgeScript, 'test-token'], {
      env: { ...process.env, JOBHUNT_MCP_WS_URL: `ws://127.0.0.1:${port}/extension` },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const [ws, req] = await connected as [WebSocket, { headers: Record<string, string | string[] | undefined> }];
    expect(req.headers['sec-websocket-protocol']).toBe('bearer,test-token');

    const seen: unknown[] = [];
    ws.on('message', (raw) => { seen.push(JSON.parse(String(raw))); });
    const a = { id: 'a', method: 'Runtime.evaluate', params: { expression: '1' } };
    const b = { id: 'b', method: 'Page.navigate', params: { url: 'https://example.test' } };
    child.stdin!.write(Buffer.concat([frame(a), frame(b)]));
    await waitFor(() => seen.length === 2);
    expect(seen).toEqual([a, b]);

    const incoming = nextFrame(child);
    ws.send(JSON.stringify({ id: 'c', result: { ok: true } }));
    await expect(incoming).resolves.toEqual({ id: 'c', result: { ok: true } });
  });
});
