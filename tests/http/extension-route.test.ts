import http from 'node:http';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { attachExtensionRoute } from '../../src/http/extension-route.js';
import { loadOrCreateClientTokens } from '../../src/http/clients.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDataDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-extension-route-'));
  dirs.push(dir);
  return dir;
}

async function listen(dataDir: string): Promise<{ server: http.Server; port: number; bridge: ReturnType<typeof attachExtensionRoute> }> {
  const server = http.createServer((_req, res) => res.writeHead(404).end());
  const bridge = attachExtensionRoute(server, dataDir);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, port: (server.address() as { port: number }).port, bridge };
}

async function close(server: http.Server, bridge: ReturnType<typeof attachExtensionRoute>): Promise<void> {
  bridge.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

describe('attachExtensionRoute', () => {
  it('rejects an unknown token without registering a bridge', async () => {
    const dataDir = tempDataDir();
    loadOrCreateClientTokens(dataDir);
    const { server, port, bridge } = await listen(dataDir);
    const ws = new WebSocket(`ws://127.0.0.1:${port}/extension`, ['bearer', 'bad-token']);
    ws.on('error', () => undefined);
    const [, response] = await once(ws, 'unexpected-response') as [unknown, http.IncomingMessage];
    expect(response.statusCode).toBe(401);
    ws.terminate();
    await close(server, bridge);
  });

  it('registers a socket and forwards CDP envelopes both ways', async () => {
    const dataDir = tempDataDir();
    const token = loadOrCreateClientTokens(dataDir).claude!;
    const { server, port, bridge } = await listen(dataDir);
    const ws = new WebSocket(`ws://127.0.0.1:${port}/extension`, ['bearer', token]);
    await once(ws, 'open');

    const seen: unknown[] = [];
    const off = bridge.onResponse((m) => seen.push(m));
    ws.send(JSON.stringify({ id: 'a', result: { ok: true } }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(seen).toEqual([{ id: 'a', result: { ok: true } }]);

    const incoming = once(ws, 'message');
    bridge.send({ id: 'b', method: 'Runtime.evaluate', params: { expression: '1' } });
    const [raw] = await incoming;
    expect(JSON.parse(String(raw))).toEqual({ id: 'b', method: 'Runtime.evaluate', params: { expression: '1' } });

    off();
    ws.close();
    await close(server, bridge);
  });

  it('forwards CDP events from the native host to transport subscribers', async () => {
    const dataDir = tempDataDir();
    const token = loadOrCreateClientTokens(dataDir).claude!;
    const { server, port, bridge } = await listen(dataDir);
    const ws = new WebSocket(`ws://127.0.0.1:${port}/extension`, ['bearer', token]);
    await once(ws, 'open');

    const events: unknown[] = [];
    const off = bridge.onEvent((msg) => events.push(msg));
    const event = { method: 'Page.frameNavigated', params: { frame: { id: 'f' } } };
    ws.send(JSON.stringify(event));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(events).toEqual([event]);

    off();
    ws.close();
    await close(server, bridge);
  });

  it('closes an earlier socket and notifies disconnect handlers when a replacement connects', async () => {
    const dataDir = tempDataDir();
    const token = loadOrCreateClientTokens(dataDir).claude!;
    const { server, port, bridge } = await listen(dataDir);
    let disconnects = 0;
    const off = bridge.onDisconnect(() => { disconnects += 1; });
    const first = new WebSocket(`ws://127.0.0.1:${port}/extension`, ['bearer', token]);
    await once(first, 'open');
    const closed = once(first, 'close');
    const second = new WebSocket(`ws://127.0.0.1:${port}/extension`, ['bearer', token]);
    await once(second, 'open');
    await closed;
    expect(disconnects).toBe(1);

    off();
    second.close();
    await close(server, bridge);
  });

  it('reports whether an extension socket is connected', async () => {
    const dataDir = tempDataDir();
    const token = loadOrCreateClientTokens(dataDir).claude!;
    const { server, port, bridge } = await listen(dataDir);
    expect(bridge.isConnected()).toBe(false);
    const ws = new WebSocket(`ws://127.0.0.1:${port}/extension`, ['bearer', token]);
    await once(ws, 'open');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(bridge.isConnected()).toBe(true);
    const closed = once(ws, 'close');
    ws.close();
    await closed;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(bridge.isConnected()).toBe(false);
    await close(server, bridge);
  });

  it('destroys an upgrade request to any path other than /extension', async () => {
    const dataDir = tempDataDir();
    const { server, port, bridge } = await listen(dataDir);
    const ws = new WebSocket(`ws://127.0.0.1:${port}/other`);
    ws.on('error', () => undefined);
    await once(ws, 'error');
    expect(ws.readyState).toBe(WebSocket.CLOSED);
    await close(server, bridge);
  });
});
