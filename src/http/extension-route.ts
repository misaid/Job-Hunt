import http from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { identifyClient } from './clients.js';
import type { CdpChannel, CdpEvent, CdpRequest, CdpResponse } from '../browser/extension/transport.js';

const LOOPBACK_PEERS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export interface ExtensionBridge extends CdpChannel {
  isConnected(): boolean;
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
  const eventHandlers = new Set<(msg: CdpEvent) => void>();
  const disconnectHandlers = new Set<() => void>();
  let socket: WebSocket | null = null;
  let closed = false;

  function notifyDisconnect(): void {
    for (const handler of disconnectHandlers) handler();
  }

  wss.on('connection', (ws) => {
    const previous = socket;
    if (previous !== null && previous !== ws) {
      previous.close();
      notifyDisconnect();
    }
    socket = ws;
    ws.on('message', (raw) => {
      let msg: CdpResponse & CdpEvent;
      try { msg = JSON.parse(String(raw)) as CdpResponse & CdpEvent; } catch { return; }
      if (typeof msg.id === 'string') {
        for (const handler of handlers) handler(msg);
      } else if (typeof msg.method === 'string') {
        const event = { method: msg.method, ...(msg.params !== undefined ? { params: msg.params } : {}) };
        for (const handler of eventHandlers) handler(event);
      }
    });
    ws.on('close', () => { if (socket === ws) { socket = null; notifyDisconnect(); } });
  });

  const bridge: ExtensionBridge = {
    isConnected() {
      return !closed && socket?.readyState === 1;
    },
    send(msg: CdpRequest) {
      if (!closed && socket?.readyState === 1) socket.send(JSON.stringify(msg));
    },
    onResponse(cb) {
      handlers.add(cb);
      return () => { handlers.delete(cb); };
    },
    onEvent(cb) {
      eventHandlers.add(cb);
      return () => { eventHandlers.delete(cb); };
    },
    onDisconnect(cb) {
      disconnectHandlers.add(cb);
      return () => { disconnectHandlers.delete(cb); };
    },
    listen(server, dataDir) {
      if (closed) return;
      server.on('upgrade', (req, raw, head) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        if (url.pathname !== '/extension') {
          raw.destroy();
          return;
        }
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
          wss.emit('connection', ws, req);
        });
      });
      server.on('close', () => bridge.close());
    },
    close() {
      if (closed) return;
      closed = true;
      handlers.clear();
      eventHandlers.clear();
      notifyDisconnect();
      disconnectHandlers.clear();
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
