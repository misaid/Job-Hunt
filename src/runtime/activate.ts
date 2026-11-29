import { AppError } from '../errors.js';
import { PlaywrightBrowser } from '../browser/adapter.js';
import { CdpExtensionBrowser } from '../browser/extension/browser.js';
import { createCdpTransport } from '../browser/extension/transport.js';
import type { ExtensionBridge } from '../http/extension-route.js';
import { withBrowserMutex } from '../browser/guarded.js';
import { launchSession, type SessionHandle } from '../browser/session.js';
import type { MutableDeps } from '../deps.js';
import { acquireInstanceLock, type InstanceLock } from './instance-lock.js';
import { BrowserMutex } from './browser-mutex.js';
import { recordUsage } from '../usage/log.js';
import { reconcileInterruptedSends } from './reconcile.js';
import { runtime, shuttingDownError, STANDBY_REMEDY } from './runtime.js';
import { drainBrowserWork, type DrainTarget } from './shutdown.js';
import type { DashboardActions } from '../dashboard/actions.js';
import { createDashboardActions } from '../dashboard/actions-impl.js';
import { activeChatRunCount, cancelActiveChatRun } from '../dashboard/chat-api.js';
import { interruptStaleRunStates } from '../agent/chat/store.js';
import { runClaudeCli } from '../agent/claude-draft.js';
import { startDashboardServerNear, type DashboardServer } from '../dashboard/server.js';
import { loadOrCreateDashboardToken, shouldRotateToken } from '../dashboard/token.js';

export interface ActivateOptions {
  /** A lock the caller already acquired (startup). Otherwise activate acquires one. */
  lock?: InstanceLock;
  /** Injectable so tests never launch a real browser. */
  launch?: (profileDir: string, headless: boolean) => Promise<SessionHandle>;
  /** Builds the dashboard's send-flow actions. Absent means the embedded dashboard stays read-only. */
  createActions?: (deps: MutableDeps, ctx: { mutex: BrowserMutex; setBusy: (busy: boolean) => void }) => DashboardActions;
  /** Preferred dashboard port; defaults to LINKEDIN_MCP_DASHBOARD_PORT or 8787. */
  dashboardPort?: number;
  /** Extra Host names the dashboard accepts behind a TLS proxy (serve mode). */
  dashboardExtraHosts?: string[];
  /** Injectable so tests can force a dashboard failure. */
  startDashboard?: typeof startDashboardServerNear;
  /** The owned-tab WebSocket channel, created by `serve` before activation. */
  extensionBridge?: ExtensionBridge;
}

export type BrowserKind = 'headless' | 'extension';
export type BrowserContext = 'serve' | 'stdio';

const LEGACY_HEADLESS_VALUES = new Set(['headless', 'chromium']);
let legacyHeadlessWarned = false;

/** Test seam: the warning is once per process so a startup path cannot spam stderr. */
export function resetLegacyHeadlessWarning(): void {
  legacyHeadlessWarned = false;
}

function warnLegacyHeadless(): void {
  if (legacyHeadlessWarned) return;
  legacyHeadlessWarned = true;
  process.stderr.write(
    'jobhunt: the service-owned headless Chromium is deprecated. `jobhunt serve` now uses the Chrome extension bridge by default; '
    + 'the legacy browser remains available with JOBHUNT_BROWSER=headless.\n',
  );
}

/**
 * The owned Chrome tab is the default wherever a bridge can exist. stdio has no local WebSocket
 * route, so it keeps the retained headless fallback with a deprecation warning. An explicit
 * `extension` remains exact, and explicit legacy values keep the old browser available.
 */
export function browserKind(context: BrowserContext = 'serve'): BrowserKind {
  const value = process.env.JOBHUNT_BROWSER;
  if (value === 'extension') return 'extension';
  if (value !== undefined && LEGACY_HEADLESS_VALUES.has(value)) {
    warnLegacyHeadless();
    return 'headless';
  }
  if (context === 'stdio') {
    warnLegacyHeadless();
    return 'headless';
  }
  if (value === undefined || value === '') return 'extension';
  // Unknown values used to silently fall back to headless; keep that escape hatch but make it loud.
  warnLegacyHeadless();
  return 'headless';
}

let dashboard: DashboardServer | null = null;
/** A lock acquired inside activate() that the runtime does not hold yet (launch in progress); shutdown releases it. */
let pendingLock: InstanceLock | null = null;

/** Release a lock activate() acquired but has not handed to the runtime. Safe to call any time. */
export function releasePendingLock(): void {
  pendingLock?.release();
  pendingLock = null;
}
/** The active browser's mutex and dashboard-send count, for the shutdown drain. */
let drainTarget: DrainTarget | null = null;

/**
 * Shutdown drain: refuse new browser work, cancel the active chat run, then wait (bounded) for a
 * running browser action, dashboard send or chat run to finish and record its outcome. A no-op on standby.
 */
export async function drainBrowser(opts: { timeoutMs?: number; log?: (m: string) => void } = {}): Promise<void> {
  const target = drainTarget;
  if (target) {
    cancelActiveChatRun();
    await drainBrowserWork(target, opts);
  }
}

/** The production seam: the embedded dashboard gets the real send-flow actions, drafting through the claude CLI. */
export const productionActions: NonNullable<ActivateOptions['createActions']> = (deps, { mutex, setBusy }) =>
  createDashboardActions(deps, { runClaude: runClaudeCli, mutex, setBusy });

/** Stop the embedded dashboard if one is running. Idempotent. */
export async function stopDashboard(): Promise<void> {
  const d = dashboard;
  dashboard = null;
  await d?.close();
}

/**
 * Turn a standby (or freshly built) deps object into an active one, in place: tools captured `deps`
 * at registration, so the browser and session are assigned onto the same object.
 */
export async function activate(deps: MutableDeps, opts: ActivateOptions = {}): Promise<void> {
  // Shutdown already began (the caller still owns and releases any lock it passed in).
  if (runtime.isShuttingDown()) throw shuttingDownError();
  const kind = browserKind(opts.extensionBridge ? 'serve' : 'stdio');
  if (kind === 'extension' && !opts.extensionBridge) {
    throw new AppError(
      'INVALID_INPUT',
      'extension mode needs a bridge to the owned Chrome tab',
      'Start through `jobhunt serve`; the stdio entrypoint has no local WebSocket route for the extension.',
    );
  }
  let lock = opts.lock;
  if (!lock) {
    const res = acquireInstanceLock(deps.config.dataDir, deps.now);
    if (res.status !== 'acquired') {
      throw new AppError(
        'MCP_RUNNING',
        res.status === 'held'
          ? `Another LinkedIn outreach MCP (pid ${res.holder.pid}) still holds the lock.`
          : 'Another LinkedIn outreach MCP is starting and holds the lock.',
        STANDBY_REMEDY,
      );
    }
    lock = res.lock;
    pendingLock = lock;
  }
  let session: SessionHandle | undefined;
  if (kind === 'headless') {
    try {
      session = await (opts.launch ?? launchSession)(deps.config.profileDir, true);
    } catch (err) {
      lock.release();
      pendingLock = null;
      throw err;
    }
    // Shutdown began while the browser was launching: shutdown already released the lock; do not go active.
    if (runtime.isShuttingDown()) {
      await session.close().catch(() => undefined);
      lock.release();
      pendingLock = null;
      throw shuttingDownError();
    }
  }
  // The lock is busy while the browser mutex is held or a dashboard send is running (which also
  // covers its wait for the mutex). Neither source may clear the other's busy.
  let mutexBusy = false;
  let sends = 0;
  const syncBusy = (): void => runtime.setBusy(mutexBusy || sends > 0);
  const mutex = new BrowserMutex({
    waitMs: deps.config.browserWaitMs,
    onBusyChange: (busy) => { mutexBusy = busy; syncBusy(); },
    onRun: (e) => recordUsage(deps.config.dataDir, { kind: 'browser_action', ...e }),
  });
  runtime.setBrowserQueue(() => mutex.snapshot());
  const setBusy = (busy: boolean): void => { sends = Math.max(0, sends + (busy ? 1 : -1)); syncBusy(); };
  const raw = kind === 'extension'
    ? new CdpExtensionBrowser(createCdpTransport(opts.extensionBridge as ExtensionBridge), {
      artifactsDir: deps.config.artifactsDir,
      now: deps.now,
      media: deps.media,
    })
    : new PlaywrightBrowser(session as SessionHandle, deps.config.artifactsDir, deps.now, deps.media);
  deps.browser = withBrowserMutex(raw, mutex);
  deps.serialize = (label, fn) => mutex.run(label, fn);
  deps.session = session;
  drainTarget = { mutex, sends: () => sends, chatRuns: activeChatRunCount };
  settleInterruptedSends(deps);
  try {
    interruptStaleRunStates(deps.config.dataDir, deps.now());
  } catch (err) {
    process.stderr.write(`jobhunt: could not reconcile interrupted chat runs: ${err instanceof Error ? err.message : String(err)}\n`);
  }
  runtime.setActive(lock);
  pendingLock = null;
  await startEmbeddedDashboard(deps, mutex, setBusy, opts);
}

/** With the lock held nobody else is sending, so a started-but-unsettled send is a crash leftover. Never blocks activation. */
function settleInterruptedSends(deps: MutableDeps): void {
  try {
    const interrupted = reconcileInterruptedSends(deps);
    if (interrupted.length > 0) {
      process.stderr.write(
        `jobhunt: ${interrupted.length} send(s) were interrupted before their outcome was recorded; `
        + 'they are marked unconfirmed. Check LinkedIn manually for: '
        + `${interrupted.map((send) => `${send.kind} ${send.personId}`).join(', ')}\n`,
      );
    }
  } catch (err) {
    process.stderr.write(`jobhunt: could not reconcile interrupted sends: ${err instanceof Error ? err.message : String(err)}\n`);
  }
}

async function startEmbeddedDashboard(deps: MutableDeps, mutex: BrowserMutex, setBusy: (busy: boolean) => void, opts: ActivateOptions): Promise<void> {
  try {
    await stopDashboard();
    const server = await (opts.startDashboard ?? startDashboardServerNear)({
      config: deps.config,
      token: loadOrCreateDashboardToken(deps.config.dataDir, shouldRotateToken()),
      now: deps.now,
      port: opts.dashboardPort,
      extraHosts: opts.dashboardExtraHosts,
      browserQueue: () => mutex.snapshot(),
      actions: opts.createActions?.(deps, { mutex, setBusy }),
      runtime: { isShuttingDown: () => runtime.isShuttingDown() },
      chat: { deps },
    });
    dashboard = server;
    runtime.setDashboardUrl(server.url);
  } catch (err) {
    // The MCP's tools do not depend on the dashboard; report and carry on.
    console.error(`Dashboard did not start: ${err instanceof Error ? err.message : 'unknown error'}`);
  }
}
