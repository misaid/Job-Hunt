import { useCallback, useEffect, useRef, useState } from 'react';
import { authHeaders } from './token.js';
import { errorMessage } from './error-message.js';
import { useVisiblePollTick } from './visible-poll.js';

export function errorMessageFrom(text: string, status: number): string {
  try {
    const parsed = JSON.parse(text) as { error?: unknown; remedy?: unknown };
    if (typeof parsed.error === 'string' && parsed.error !== '') {
      const message = parsed.error.charAt(0).toUpperCase() + parsed.error.slice(1);
      return typeof parsed.remedy === 'string' && parsed.remedy !== '' ? `${message}. ${parsed.remedy}` : message;
    }
  } catch {
    // Not JSON; fall through.
  }
  return text.trim() !== '' && text.length < 200 && !text.trimStart().startsWith('<') ? text : `The dashboard answered with an error (HTTP ${status}).`;
}

const remembered = new Map<string, unknown>();

export interface EndpointResult<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

/**
 * Fetch one endpoint. A different `path` starts clean (the two payloads are not interchangeable, and
 * a stale one would render the wrong view). A new `reloadKey` or `reload()` refetches the same path
 * and keeps the old payload on screen until the new one arrives, so a refresh never blanks the view.
 * `keepPrevious` names the shape of the payload ("perf"): a changed path keeps a previous payload only if it
 * was loaded under the same name, so a list payload can never reach a detail view.
 * `remember` keeps each path's last payload for the life of the page, so returning to a tab shows it straight away
 * (the fetch still runs and replaces it). Used by the tabs, not by detail views.
 */
export function useEndpoint<T>(path: string, reloadKey: number | string = 0, keepPrevious?: string, remember = false): EndpointResult<T> {
  // Each result is stored with the path it answers. Resetting state in an effect is too late: the render
  // where `path` changes would still see the previous path's payload and hand it to the wrong view.
  const [loaded, setLoaded] = useState<{ path: string; shape: string | null; data: T } | null>(null);
  const [failed, setFailed] = useState<{ path: string; message: string } | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoaded((prev) => (prev !== null && (prev.path === path || (keepPrevious !== undefined && prev.shape === keepPrevious)) ? prev : null));
    setFailed((prev) => (prev !== null && prev.path === path ? prev : null));
    fetch(path, { signal: controller.signal, credentials: 'same-origin', headers: authHeaders() })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(errorMessageFrom(await res.text(), res.status));
        }
        return res.json() as Promise<T>;
      })
      .then((json) => {
        // A request the effect has since replaced must not write its answer over the current path's.
        if (controller.signal.aborted) return;
        setLoaded({ path, shape: keepPrevious ?? null, data: json });
        if (remember) remembered.set(path, json);
        setFailed(null);
        setLoading(false);
      })
      .catch((err) => {
        if (err.name === 'AbortError') return;
        setFailed({ path, message: errorMessage(err) });
        setLoading(false);
      });
    return () => controller.abort();
  }, [path, reloadKey, tick, keepPrevious]);

  const fresh = loaded !== null && (loaded.path === path || (keepPrevious !== undefined && loaded.shape === keepPrevious)) ? loaded.data : null;
  const data = fresh ?? (remember ? ((remembered.get(path) as T | undefined) ?? null) : null);
  const error = failed !== null && failed.path === path ? failed.message : null;

  const reload = useCallback(() => setTick((value) => value + 1), []);
  return { data, error, loading: loading || (data === null && error === null), reload };
}

export class ApiError extends Error {
  constructor(message: string, readonly code: string | undefined, readonly remedy: string | undefined) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function sendJson<T>(method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...authHeaders() },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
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

export function postJson<T>(path: string, body: unknown): Promise<T> {
  return sendJson<T>('POST', path, body);
}

export function setCampaignArchived(campaignId: string, archived: boolean): Promise<unknown> {
  return postJson(`/api/campaign/${encodeURIComponent(campaignId)}/${archived ? 'archive' : 'unarchive'}`, {});
}

export function setCampaignCompany(campaignId: string, patch: { companyId?: string | null; companyUrl?: string | null }): Promise<unknown> {
  return postJson(`/api/campaign/${encodeURIComponent(campaignId)}/company`, patch);
}

const LIVENESS_POLL_MS = 5_000;
export const DISCONNECT_AFTER_FAILURES = 2;

export function useServerLiveness(): { disconnected: boolean; actionsAvailable: boolean } {
  const [disconnected, setDisconnected] = useState(false);
  const [actionsAvailable, setActionsAvailable] = useState(true);

  const tick = useVisiblePollTick(LIVENESS_POLL_MS);
  const failures = useRef(0);

  useEffect(() => {
    let live = true;
    fetch('/api/runtime', { credentials: 'same-origin', headers: authHeaders() })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text().then((text) => {
          failures.current = 0;
          if (!live) return;
          setDisconnected(false);
          let actions: unknown;
          try { actions = (JSON.parse(text) as { actions?: unknown } | null)?.actions; } catch { actions = undefined; }
          setActionsAvailable(actions !== false);
        });
      })
      .catch(() => {
        failures.current += 1;
        if (live && failures.current >= DISCONNECT_AFTER_FAILURES) setDisconnected(true);
      });
    return () => { live = false; };
  }, [tick]);

  return { disconnected, actionsAvailable };
}
