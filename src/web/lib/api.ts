import { useCallback, useEffect, useState } from 'react';
import { authHeaders } from './token.js';

export interface EndpointResult<T> {
  data: T | null;
  error: string | null;
  /** True while a request is in flight, including a background refresh that keeps `data` on screen. */
  loading: boolean;
  /** Fetch the same path again, keeping the current `data` until the answer arrives. */
  reload: () => void;
}

/**
 * Fetch one endpoint. A different `path` starts clean (the two payloads are not interchangeable, and
 * a stale one would render the wrong view). A new `reloadKey` or `reload()` refetches the same path
 * and keeps the old payload on screen until the new one arrives, so a refresh never blanks the view.
 * `keepPrevious` names the shape of the payload ("perf"): a changed path keeps a previous payload only if it
 * was loaded under the same name, so a list payload can never reach a detail view.
 */
export function useEndpoint<T>(path: string, reloadKey: number | string = 0, keepPrevious?: string): EndpointResult<T> {
  // Each result is stored with the path it answers. Resetting state in an effect is too late: the render
  // where `path` changes would still see the previous path's payload and hand it to the wrong view.
  const [loaded, setLoaded] = useState<{ path: string; shape: string | null; data: T } | null>(null);
  const [failed, setFailed] = useState<{ path: string; message: string } | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    // Whatever belonged to some other path is dropped now, so coming back to it shows loading, not its old result.
    setLoaded((prev) => (prev !== null && (prev.path === path || (keepPrevious !== undefined && prev.shape === keepPrevious)) ? prev : null));
    setFailed((prev) => (prev !== null && prev.path === path ? prev : null));
    fetch(path, { signal: controller.signal, credentials: 'same-origin', headers: authHeaders() })
      .then(async (res) => {
        if (!res.ok) {
          const text = await res.text();
          throw new Error(text || `HTTP ${res.status}`);
        }
        return res.json() as Promise<T>;
      })
      .then((json) => {
        // A request the effect has since replaced must not write its answer over the current path's.
        if (controller.signal.aborted) return;
        setLoaded({ path, shape: keepPrevious ?? null, data: json });
        setFailed(null);
        setLoading(false);
      })
      .catch((err) => {
        if (err.name === 'AbortError') return;
        setFailed({ path, message: err instanceof Error ? err.message : String(err) });
        setLoading(false);
      });
    return () => controller.abort();
  }, [path, reloadKey, tick, keepPrevious]);

  // `keepPrevious` is for a path that only parameterises the same view (a grouping): the old payload stays until the new one lands.
  const data = loaded !== null && (loaded.path === path || (keepPrevious !== undefined && loaded.shape === keepPrevious)) ? loaded.data : null;
  const error = failed !== null && failed.path === path ? failed.message : null;

  const reload = useCallback(() => setTick((value) => value + 1), []);
  // Nothing yet answers this path, so it is loading even on the render before the effect says so.
  return { data, error, loading: loading || (data === null && error === null), reload };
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
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeaders() },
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

/** Archive or restore a campaign. Archiving hides it from the default list; nothing is deleted. */
export function setCampaignArchived(campaignId: string, archived: boolean): Promise<unknown> {
  return postJson(`/api/campaign/${encodeURIComponent(campaignId)}/${archived ? 'archive' : 'unarchive'}`, {});
}

const LIVENESS_POLL_MS = 5_000;
/** Consecutive failed polls before the dashboard calls itself disconnected (one blip is not an outage). */
export const DISCONNECT_AFTER_FAILURES = 2;

/** Polls /api/runtime so the dashboard can say so when the MCP server has stopped answering. */
export function useServerLiveness(): { disconnected: boolean } {
  const [disconnected, setDisconnected] = useState(false);

  useEffect(() => {
    let live = true;
    let failures = 0;
    const failed = (): void => {
      failures += 1;
      if (live && failures >= DISCONNECT_AFTER_FAILURES) setDisconnected(true);
    };
    const poll = (): void => {
      fetch('/api/runtime', { credentials: 'same-origin', headers: authHeaders() })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          failures = 0;
          if (live) setDisconnected(false);
        })
        .catch(failed);
    };
    poll();
    const timer = setInterval(poll, LIVENESS_POLL_MS);
    return () => { live = false; clearInterval(timer); };
  }, []);

  return { disconnected };
}
