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

export interface CdpChannel {
  send(msg: CdpRequest): void;
  onResponse(cb: (msg: CdpResponse) => void): () => void;
}

export interface CdpTransport {
  send(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<unknown>;
  pendingCount(): number;
  close(): void;
}

let defaultCounter = 0;
function defaultId(): number { return ++defaultCounter; }

export function createCdpTransport(channel: CdpChannel, nextId: () => number = defaultId): CdpTransport {
  const pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  const off = channel.onResponse((msg) => {
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    clearTimeout(entry.timer);
    if (msg.error) entry.reject(new Error(msg.error.message));
    else entry.resolve(msg.result ?? {});
  });
  let counter = nextId();
  return {
    send(method, params, timeoutMs = 10_000) {
      const id = `cdp-${++counter}`;
      return new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`CDP command ${method} timed out`));
        }, timeoutMs);
        pending.set(id, { resolve, reject, timer });
        channel.send({ id, method, params, timeoutMs });
      });
    },
    pendingCount: () => pending.size,
    close() {
      off();
      for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(new Error('CDP transport closed')); }
      pending.clear();
    },
  };
}
