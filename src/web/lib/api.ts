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
    try {
      const parsed = JSON.parse(text) as { error?: unknown };
      if (typeof parsed.error === 'string') message = parsed.error;
    } catch {
      // Not JSON; keep the raw text.
    }
    throw new Error(message);
  }
  return JSON.parse(text) as T;
}
