import { AppError } from '../../errors.js';

export interface CdpRequest {
  id: string;
  method: string;
  params?: Record<string, unknown>;
  timeoutMs?: number;
}

export interface CdpResponse {
  id: string;
  result?: unknown;
  error?: { message: string; code?: number };
}

export interface CdpEvent {
  method: string;
  params?: unknown;
}

export interface CdpChannel {
  send(msg: CdpRequest): void;
  onResponse(cb: (msg: CdpResponse) => void): () => void;
  /** Optional hooks: plain in-memory channels need not implement them. */
  onEvent?(cb: (msg: CdpEvent) => void): () => void;
  onDisconnect?(cb: () => void): () => void;
  /** Absent means "assume connected". False lets the transport fail fast instead of waiting on a timeout. */
  isConnected?(): boolean;
}

export interface CdpTransport {
  send(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<unknown>;
  pendingCount(): number;
  onEvent(cb: (msg: CdpEvent) => void): () => void;
  /** In-memory channels may omit CDP events; callers must not wait for them. */
  readonly supportsEvents?: boolean;
  close(): void;
}

/** Raised before anything is sent, so no LinkedIn action began on this command. */
function extensionOffline(): AppError {
  return new AppError(
    'EXTENSION_OFFLINE',
    'The jobhunt Chrome extension is not connected, so there is no owned LinkedIn tab to drive.',
    'Open Chrome with the jobhunt extension enabled (chrome://extensions should list it without errors), wait a few seconds for it to reconnect, then retry. Run `jobhunt doctor` if it stays offline.',
  );
}

let defaultCounter = 0;
function defaultId(): number { return ++defaultCounter; }

export function createCdpTransport(channel: CdpChannel, nextId: () => number = defaultId): CdpTransport {
  type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };
  const pending = new Map<string, Pending>();
  const eventHandlers = new Set<(msg: CdpEvent) => void>();
  const off = channel.onResponse((msg) => {
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    clearTimeout(entry.timer);
    if (msg.error) entry.reject(new Error(msg.error.message));
    else entry.resolve(msg.result ?? {});
  });
  const offEvent = channel.onEvent?.((msg) => {
    for (const handler of eventHandlers) handler(msg);
  });
  function rejectAll(message: string): void {
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      pending.delete(id);
      entry.reject(new Error(message));
    }
  }
  const offDisconnect = channel.onDisconnect?.(() => rejectAll('CDP bridge disconnected'));
  let counter = nextId();
  let closed = false;
  return {
    send(method, params, timeoutMs = 10_000) {
      if (closed) return Promise.reject(new Error('CDP transport closed'));
      // Nothing is sent when no extension is attached, so the caller can say so accurately and at once.
      if (channel.isConnected?.() === false) return Promise.reject(extensionOffline());
      const id = `cdp-${++counter}`;
      return new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`CDP command ${method} timed out`));
        }, timeoutMs);
        pending.set(id, { resolve, reject, timer });
        try {
          channel.send({ id, method, params, timeoutMs });
        } catch (err) {
          pending.delete(id);
          clearTimeout(timer);
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      });
    },
    pendingCount: () => pending.size,
    supportsEvents: typeof channel.onEvent === 'function',
    onEvent(cb) {
      eventHandlers.add(cb);
      return () => { eventHandlers.delete(cb); };
    },
    close() {
      if (closed) return;
      closed = true;
      off();
      offEvent?.();
      offDisconnect?.();
      eventHandlers.clear();
      rejectAll('CDP transport closed');
    },
  };
}
