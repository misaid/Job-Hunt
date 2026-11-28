import http from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { identifyClient } from './clients.js';
import type { CdpChannel, CdpRequest, CdpResponse } from '../browser/extension/transport.js';

const LOOPBACK_PEERS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export interface ExtensionBridge extends CdpChannel {
  close(): void;
  /** Registers the upgrade route. Called by `attachExtensionRoute`; exposed so the bridge can be created before activation. */
  listen(server: http.Server, dataDir: string): void;
}

function tokenFromProtocols(header: string | string[] | undefined): string | null {
  if (header === undefined) return null;
  const values = Array.isArray(header) ? header : [header];
  const parts = values.flatMap((value) => value.split(',')).map((part) => part.trim());
  const i = parts.indexOf('bearer');
  return i >= 0 && i + 1 < parts.length ? parts[i + 1]! : null;
}

export function createExtensionBridge(): ExtensionBridge {
  const wss = new WebSocketServer({ noServer: true });
  const handlers = new Set<(msg: CdpResponse) => void>();
  let socket: WebSocket | null = null;
  let closed = false;

  wss.on('connection', (ws) => {
    ws.on('message', (raw) => {
      let msg: CdpResponse;
      try { msg = JSON.parse(String(raw)) as CdpResponse; } catch { return; }
      if (typeof msg.id !== 'string') return;
      for (const handler of handlers) handler(msg);
    });
  });

  const bridge: ExtensionBridge = {
    send(msg: CdpRequest) {
      if (!closed && socket?.readyState === 1) socket.send(JSON.stringify(msg));
    },
    onResponse(cb) {
      handlers.add(cb);
      return () => { handlers.delete(cb); };
    },
    listen(server, dataDir) {
      if (closed) return;
      server.on('upgrade', (req, raw, head) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        if (url.pathname !== '/extension') return;
        if (!LOOPBACK_PEERS.has(req.socket.remoteAddress ?? '')) {
          raw.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
          raw.destroy();
          return;
        }
        const token = tokenFromProtocols(req.headers['sec-websocket-protocol']);
        if (token === null || identifyClient(dataDir, token) === null) {
          raw.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
          raw.destroy();
          return;
        }
        wss.handleUpgrade(req, raw, head, (ws) => {
          if (socket !== null && socket !== ws) socket.close();
          socket = ws;
          ws.on('close', () => { if (socket === ws) socket = null; });
          wss.emit('connection', ws, req);
        });
      });
      server.on('close', () => bridge.close());
    },
    close() {
      if (closed) return;
      closed = true;
      handlers.clear();
      socket?.close();
      socket = null;
      wss.close();
    },
  };
  return bridge;
}

export function attachExtensionRoute(server: http.Server, dataDir: string, bridge: ExtensionBridge = createExtensionBridge()): ExtensionBridge {
  bridge.listen(server, dataDir);
  return bridge;
}
