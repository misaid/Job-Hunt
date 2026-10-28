import { AppError } from '../errors.js';
import { PlaywrightBrowser } from '../browser/adapter.js';
import { withBrowserMutex } from '../browser/guarded.js';
import { launchSession, type SessionHandle } from '../browser/session.js';
import type { MutableDeps } from '../deps.js';
import { acquireInstanceLock, type InstanceLock } from './instance-lock.js';
import { BrowserMutex } from './browser-mutex.js';
import { runtime } from './runtime.js';
import type { DashboardActions } from '../dashboard/actions.js';
import { createDashboardActions } from '../dashboard/actions-impl.js';
import { runClaudeCli } from '../agent/claude-draft.js';
import { startDashboardServerNear, type DashboardServer } from '../dashboard/server.js';
import { loadOrCreateDashboardToken } from '../dashboard/token.js';

export interface ActivateOptions {
  /** A lock the caller already acquired (startup). Otherwise activate acquires one. */
  lock?: InstanceLock;
  /** Injectable so tests never launch a real browser. */
  launch?: (profileDir: string, headless: boolean) => Promise<SessionHandle>;
  /** Builds the dashboard's send-flow actions. Absent means the embedded dashboard stays read-only. */
  createActions?: (deps: MutableDeps, ctx: { mutex: BrowserMutex }) => DashboardActions;
  /** Preferred dashboard port; defaults to LINKEDIN_MCP_DASHBOARD_PORT or 8787. */
  dashboardPort?: number;
  /** Injectable so tests can force a dashboard failure. */
  startDashboard?: typeof startDashboardServerNear;
}

let dashboard: DashboardServer | null = null;

/** The production seam: the embedded dashboard gets the real send-flow actions, drafting through the claude CLI. */
export const productionActions: NonNullable<ActivateOptions['createActions']> = (deps, { mutex }) =>
  createDashboardActions(deps, { runClaude: runClaudeCli, mutex });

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
  let lock = opts.lock;
  if (!lock) {
    const res = acquireInstanceLock(deps.config.dataDir, deps.now);
    if (res.status !== 'acquired') {
      throw new AppError(
        'MCP_RUNNING',
        res.status === 'held'
          ? `Another LinkedIn outreach MCP (pid ${res.holder.pid}) still holds the lock.`
          : 'Another LinkedIn outreach MCP is starting and holds the lock.',
        'Stay in standby; ask the owner, then call take_over again.',
      );
    }
    lock = res.lock;
  }
  let session: SessionHandle;
  try {
    session = await (opts.launch ?? launchSession)(deps.config.profileDir, true);
  } catch (err) {
    lock.release();
    throw err;
  }
  const mutex = new BrowserMutex({ onBusyChange: (busy) => runtime.setBusy(busy) });
  const raw = new PlaywrightBrowser(session, deps.config.artifactsDir, deps.now, deps.media);
  deps.browser = withBrowserMutex(raw, mutex);
  deps.session = session;
  runtime.setActive(lock);
  await startEmbeddedDashboard(deps, mutex, opts);
}

async function startEmbeddedDashboard(deps: MutableDeps, mutex: BrowserMutex, opts: ActivateOptions): Promise<void> {
  try {
    await stopDashboard();
    const server = await (opts.startDashboard ?? startDashboardServerNear)({
      config: deps.config,
      token: loadOrCreateDashboardToken(deps.config.dataDir),
      now: deps.now,
      port: opts.dashboardPort,
      actions: opts.createActions?.(deps, { mutex }),
    });
    dashboard = server;
    runtime.setDashboardUrl(server.url);
  } catch (err) {
    // The MCP's tools do not depend on the dashboard; report and carry on.
    console.error(`Dashboard did not start: ${err instanceof Error ? err.message : 'unknown error'}`);
  }
}
