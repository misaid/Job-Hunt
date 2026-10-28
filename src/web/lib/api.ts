import { useEffect, useState } from 'react';
import { withToken } from './token.js';

export interface EndpointResult<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
}

export function useEndpoint<T>(path: string): EndpointResult<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    // A new path must never show the old payload: the two shapes are not
    // interchangeable, and a stale one renders the wrong view.
    setData(null);
    setError(null);
    fetch(withToken(path), { signal: controller.signal, credentials: 'same-origin' })
      .then(async (res) => {
        if (!res.ok) {
          const text = await res.text();
          throw new Error(text || `HTTP ${res.status}`);
        }
        return res.json() as Promise<T>;
      })
      .then((json) => {
        setData(json);
        setError(null);
        setLoading(false);
      })
      .catch((err) => {
        if (err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });
    return () => controller.abort();
  }, [path]);

  return { data, error, loading };
}

/** A refused action: carries the server's code and remedy so the UI can react to them. */
export class ApiError extends Error {
  constructor(message: string, readonly code: string | undefined, readonly remedy: string | undefined) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * One write call, for actions the cockpit owns rather than LinkedIn. Sends the
 * dashboard token the same way reads do, and surfaces the server's own error
 * text so a refused clear does not look like a dead button.
 */
export async function postJson<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(withToken(path), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    credentials: 'same-origin',
  });
  const text = await res.text();
  if (!res.ok) {
    let message = text || `HTTP ${res.status}`;
    let code: string | undefined;
    let remedy: string | undefined;
    try {
      const parsed = JSON.parse(text) as { error?: unknown; code?: unknown; remedy?: unknown };
      if (typeof parsed.error === 'string') message = parsed.error;
      if (typeof parsed.code === 'string') code = parsed.code;
      if (typeof parsed.remedy === 'string') remedy = parsed.remedy;
    } catch {
      // Not JSON; keep the raw text.
    }
    throw new ApiError(message, code, remedy);
  }
  return JSON.parse(text) as T;
}

export interface TakeOverState {
  /** Null when no newer MCP is waiting. */
  request: { requestedAt: string } | null;
  pending: boolean;
  error: string | null;
  handOver: () => void;
  keep: () => void;
}

const TAKEOVER_POLL_MS = 5_000;

/** Polls /api/runtime so the owner sees a newer MCP's request, and posts the owner's answer. */
export function useTakeOverRequest(): TakeOverState {
  const [request, setRequest] = useState<{ requestedAt: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const poll = (): void => {
      fetch(withToken('/api/runtime'), { credentials: 'same-origin' })
        .then((res) => (res.ok ? res.json() as Promise<{ takeOverRequest: { requestedAt: string } | null }> : null))
        .then((body) => { if (live && body) { setRequest(body.takeOverRequest); if (body.takeOverRequest === null) setError(null); } })
        .catch(() => undefined);
    };
    poll();
    const timer = setInterval(poll, TAKEOVER_POLL_MS);
    return () => { live = false; clearInterval(timer); };
  }, []);

  const answer = (route: 'handover' | 'keep'): void => {
    if (pending) return;
    setPending(true);
    setError(null);
    postJson<unknown>(`/api/runtime/${route}`, {})
      .then(() => { if (route === 'keep') setRequest(null); })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setPending(false));
  };

  return { request, pending, error, handOver: () => answer('handover'), keep: () => answer('keep') };
}
