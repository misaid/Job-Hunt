import { AppError } from '../errors.js';
import type { BrowserQueueSnapshot } from './browser-mutex.js';
import type { InstanceLock, LockHolder } from './instance-lock.js';
import { errorText } from '../util.js';

const ALWAYS_ALLOWED = new Set(['mcp_status']);

export const STANDBY_REMEDY = 'Another MCP owns the browser. Use that one, or stop it and retry.';

interface State {
  mode: 'active' | 'standby';
  holder: LockHolder | null;
  lock: InstanceLock | null;
  dashboardUrl: string | null;
}

const IDLE_QUEUE: BrowserQueueSnapshot = { holding: null, waiting: [] };
let browserQueue: () => BrowserQueueSnapshot = () => IDLE_QUEUE;

/** Tries to become the owner when a standby gets a call. Never signals the holder: it only succeeds if the lock is free. */
let reactivator: (() => Promise<void>) | null = null;
let reactivating: Promise<void> | null = null;
/** Why the last attempt to take the browser failed, so a standby can say more than "owned elsewhere". */
let lastReactivationError: string | null = null;

let state: State = { mode: 'active', holder: null, lock: null, dashboardUrl: null };
/** Set once shutdown begins; never cleared in this process. */
let shuttingDown = false;

export function shuttingDownError(): AppError {
  return new AppError('SHUTTING_DOWN', 'This MCP is shutting down', 'Nothing new was started. Start a new session and try again there.');
}

function describe(h: LockHolder): string {
  return `pid ${h.pid}, started ${h.startedAt || 'at an unknown time'}, last active ${h.lastActivityAt || 'at an unknown time'}`;
}

export const runtime = {
  mode(): 'active' | 'standby' {
    return state.mode;
  },
  holder(): LockHolder | null {
    return state.holder;
  },
  dashboardUrl(): string | null {
    return state.mode === 'standby' ? (state.holder?.dashboardUrl ?? null) : state.dashboardUrl;
  },
  standbyError(): AppError {
    const h = state.holder;
    // pid <= 1 is the placeholder for a lock whose owner is still starting (nothing readable yet).
    const who = h && h.pid <= 1
      ? 'another LinkedIn outreach MCP is starting; try again in a moment'
      : h ? `another LinkedIn outreach MCP owns the browser (${describe(h)})` : 'another LinkedIn outreach MCP owns the browser';
    const why = lastReactivationError ? ` The last attempt to take over failed: ${lastReactivationError}` : '';
    return new AppError('MCP_STANDBY', `This MCP is on standby: ${who}.${why}`, STANDBY_REMEDY, h && h.pid > 1 ? { pid: h.pid } : {});
  },
  /** Registered by the entry point that can build a browser; absent in tests and the central service. */
  setReactivator(fn: (() => Promise<void>) | null): void {
    reactivator = fn;
  },
  /**
   * A standby whose owner has exited (or was still starting when it launched) takes the browser the next time it
   * is used. Best effort: while a live owner holds the lock this changes nothing and the call is refused as before.
   */
  async ensureActive(): Promise<void> {
    if (state.mode !== 'standby' || shuttingDown || !reactivator) return;
    if (!reactivating) {
      reactivating = reactivator().then(() => { lastReactivationError = null; }, (err: unknown) => { lastReactivationError = errorText(err); }).finally(() => { reactivating = null; });
    }
    await reactivating;
  },
  guard(toolName: string): void {
    // While draining, only mcp_status answers: no new browser work, no new approvals.
    if (shuttingDown && toolName !== 'mcp_status') throw shuttingDownError();
    if (state.mode === 'active') {
      runtime.touch();
      return;
    }
    if (ALWAYS_ALLOWED.has(toolName)) return;
    throw runtime.standbyError();
  },
  /** Refuse new work from now on. Idempotent. */
  beginShutdown(): void {
    shuttingDown = true;
  },
  isShuttingDown(): boolean {
    return shuttingDown;
  },
  touch(): void {
    state.lock?.touch();
  },
  setStandby(holder: LockHolder): void {
    state = { mode: 'standby', holder, lock: null, dashboardUrl: null };
  },
  setActive(lock: InstanceLock): void {
    state = { mode: 'active', holder: null, lock, dashboardUrl: state.dashboardUrl };
  },
  setDashboardUrl(url: string | null): void {
    state.dashboardUrl = url;
    state.lock?.setDashboardUrl(url);
  },
  /** Who holds the browser and who waits for it; idle on a standby, which owns no browser. */
  browserQueue(): BrowserQueueSnapshot {
    return browserQueue();
  },
  setBrowserQueue(read: () => BrowserQueueSnapshot): void {
    browserQueue = read;
  },
  setBusy(busy: boolean): void {
    state.lock?.setBusy(busy);
  },
  /** Release the instance lock if this process holds one. Safe in standby (nothing to release). */
  releaseLock(): void {
    state.lock?.release();
    state.lock = null;
  },
};

export function resetRuntimeForTests(): void {
  state = { mode: 'active', holder: null, lock: null, dashboardUrl: null };
  shuttingDown = false;
  reactivator = null;
  reactivating = null;
  lastReactivationError = null;
  browserQueue = () => IDLE_QUEUE;
}
