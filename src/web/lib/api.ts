import { useCallback, useEffect, useRef, useState } from 'react';
import { authHeaders } from './token.js';
import { useVisiblePollTick } from './visible-poll.js';

/** The readable part of a failed response: the JSON `error` field when there is one, never the raw payload. */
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

/** The last payload each remembered path returned, so a tab you come back to draws at once and only refreshes behind it. */
const remembered = new Map<string, unknown>();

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
    // Whatever belonged to some other path is dropped now, so coming back to it shows loading, not its old result.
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
        setFailed({ path, message: err instanceof Error ? err.message : String(err) });
        setLoading(false);
      });
    return () => controller.abort();
  }, [path, reloadKey, tick, keepPrevious]);

  // `keepPrevious` is for a path that only parameterises the same view (a grouping): the old payload stays until the new one lands.
  // With `remember`, a path answered before in this page's life shows its last payload at once while the fetch refreshes it.
  const fresh = loaded !== null && (loaded.path === path || (keepPrevious !== undefined && loaded.shape === keepPrevious)) ? loaded.data : null;
  const data = fresh ?? (remember ? ((remembered.get(path) as T | undefined) ?? null) : null);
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

/** Archive or restore a campaign. Archiving hides it from the default list; nothing is deleted. */
export function setCampaignArchived(campaignId: string, archived: boolean): Promise<unknown> {
  return postJson(`/api/campaign/${encodeURIComponent(campaignId)}/${archived ? 'archive' : 'unarchive'}`, {});
}

/** Set, change or clear (null) the saved LinkedIn company id and/or company URL for a campaign. */
export function setCampaignCompany(campaignId: string, patch: { companyId?: string | null; companyUrl?: string | null }): Promise<unknown> {
  return postJson(`/api/campaign/${encodeURIComponent(campaignId)}/company`, patch);
}

const LIVENESS_POLL_MS = 5_000;
/** Consecutive failed polls before the dashboard calls itself disconnected (one blip is not an outage). */
export const DISCONNECT_AFTER_FAILURES = 2;

/**
 * Polls /api/runtime so the dashboard can say so when the MCP server has stopped answering, and whether the action
 * routes are there at all. `actionsAvailable` is true until the first answer (no flash of disabled buttons) and when
 * the answer has no `actions` field.
 */
export function useServerLiveness(): { disconnected: boolean; actionsAvailable: boolean } {
  const [disconnected, setDisconnected] = useState(false);
  const [actionsAvailable, setActionsAvailable] = useState(true);

  // Paused while the tab is hidden; one check runs the moment it is visible again.
  const tick = useVisiblePollTick(LIVENESS_POLL_MS);
  const failures = useRef(0);

  useEffect(() => {
    let live = true;
    fetch('/api/runtime', { credentials: 'same-origin', headers: authHeaders() })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        // Read the body so the request finishes cleanly, not just its headers.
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
