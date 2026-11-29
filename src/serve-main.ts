import { AppError } from './errors.js';
import { buildStandbyDeps, type MutableDeps } from './deps.js';
import { loadConfig, type Config } from './config.js';
import { acquireInstanceLock, readLockHolder, type LockResult } from './runtime/instance-lock.js';
import { activate as realActivate, drainBrowser as realDrainBrowser, productionActions, stopDashboard as realStopDashboard } from './runtime/activate.js';
import { createShutdown } from './runtime/shutdown.js';
import { runtime } from './runtime/runtime.js';
import { withoutDashboardToken } from './tools/runtime.js';
import { clientsPath, loadOrCreateClientTokens } from './http/clients.js';
import { createExtensionBridge, type ExtensionBridge } from './http/extension-route.js';
import { startMcpHttpServer } from './http/server.js';
import { startScheduler as realStartScheduler } from './scheduler/runner.js';
import { buildRoutines } from './scheduler/routines.js';
import { claudeDraftFn } from './scheduler/production-draft.js';

const START_RETRIES = 5;
const START_RETRY_MS = 500;

async function acquireWithRetry(dataDir: string): Promise<LockResult> {
  let result = acquireInstanceLock(dataDir);
  for (let i = 0; i < START_RETRIES && result.status === 'starting'; i++) {
    await new Promise((resolve) => setTimeout(resolve, START_RETRY_MS));
    result = acquireInstanceLock(dataDir);
  }
  return result;
}

/** Seams for tests. Production passes nothing. */
export interface ServeHooks {
  config?: Config;
  /** Install SIGINT/SIGTERM handlers (default true). */
  installSignals?: boolean;
  acquire?: (dataDir: string) => Promise<LockResult>;
  activate?: (deps: MutableDeps, opts: Parameters<typeof realActivate>[1]) => Promise<void>;
  startHttp?: typeof startMcpHttpServer;
  startScheduler?: (deps: MutableDeps) => () => void;
  drainBrowser?: typeof realDrainBrowser;
  stopDashboard?: typeof realStopDashboard;
  exit?: (code: number) => void;
  log?: (message: string) => void;
}

function safeMessage(err: unknown): string {
  if (err instanceof AppError) return `${err.message} ${err.remedy}`;
  if (err instanceof Error) return err.message;
  try {
    return String(err);
  } catch {
    return 'an error that could not be described';
  }
}

/**
 * Start the central service. Never rejects: a failure once the lock is held (a taken HTTP port, a
 * corrupt clients.json, a failed activate) goes through the same shutdown as SIGTERM, so Chromium,
 * the dashboard and the lock are not left behind, and then exits 1.
 */
export async function runServe(hooks: ServeHooks = {}): Promise<void> {
  const log = hooks.log ?? ((message: string): void => { console.error(message); });
  const exit = hooks.exit ?? ((code: number) => process.exit(code));
  let config: Config;
  let deps: MutableDeps;
  try {
    config = hooks.config ?? loadConfig();
    deps = buildStandbyDeps(config);
  } catch (err) {
    log(safeMessage(err));
    exit(1);
    return;
  }
  const drainBrowser = hooks.drainBrowser ?? realDrainBrowser;
  let acquired: { release(): void } | null = null;
  let http: { close(): Promise<void> } | null = null;
  let stopScheduler: (() => void) | null = null;
  let extensionBridge: ExtensionBridge | null = null;
  const releaseAll = (): void => {
    runtime.releaseLock();
    acquired?.release();
    extensionBridge?.close();
  };
  const shutdown = createShutdown({
    beginDrain: () => runtime.beginShutdown(),
    drain: async () => {
      // Stop taking MCP requests and starting scheduled work first, then let a running browser action finish.
      stopScheduler?.();
      await http?.close();
      await drainBrowser({ log });
    },
    stopDashboard: hooks.stopDashboard ?? realStopDashboard,
    closeSession: async () => { await deps.session?.close(); },
    releaseLock: releaseAll,
    exit,
    log,
  });
  if (hooks.installSignals !== false) {
    let interrupts = 0;
    process.on('SIGINT', () => {
      interrupts += 1;
      if (interrupts >= 3) {
        log('Third interrupt: exiting without waiting for the running browser action. Check LinkedIn for a message that may have been sent before sending again.');
        try { releaseAll(); } finally { process.exit(130); }
      }
      void shutdown();
    });
    process.on('SIGTERM', () => { void shutdown(); });
  }

  let lockResult: LockResult;
  try {
    lockResult = await (hooks.acquire ?? acquireWithRetry)(config.dataDir);
  } catch (err) {
    log(`jobhunt serve: ${safeMessage(err)}`);
    exit(1);
    return;
  }
  if (lockResult.status !== 'acquired') {
    // The central service must be the owner: never fall into standby. Nothing was started, so nothing to shut down.
    const holder = lockResult.status === 'held' ? lockResult.holder : readLockHolder(config.dataDir);
    const who = holder ? `pid ${holder.pid}${holder.startedAt ? ` (started ${holder.startedAt})` : ''}${holder.dashboardUrl ? `, dashboard ${withoutDashboardToken(holder.dashboardUrl)}` : ''}` : 'another instance that is still starting';
    log(`jobhunt serve: the browser lock in ${config.dataDir} is held by ${who}. Stop that process and start serve again.`);
    exit(1);
    return;
  }
  acquired = lockResult.lock;
  try {
    loadOrCreateClientTokens(config.dataDir);
    // One bridge for both consumers: activation owns the CDP channel, the HTTP server only registers its upgrade route.
    extensionBridge = createExtensionBridge();
    await (hooks.activate ?? realActivate)(deps, {
      lock: lockResult.lock,
      createActions: productionActions,
      dashboardExtraHosts: config.serve.allowedHosts,
      extensionBridge,
    });
    const server = await (hooks.startHttp ?? startMcpHttpServer)({
      deps,
      port: config.serve.port,
      allowedHosts: config.serve.allowedHosts,
      allowedTailscaleLogins: config.serve.allowedTailscaleLogins,
      extensionBridge,
    });
    http = server;
    // Only the central service runs scheduled routines; the stdio entrypoint never does. Routines are read/draft only.
    stopScheduler = (hooks.startScheduler ?? ((d: MutableDeps) => realStartScheduler(d, buildRoutines(d, claudeDraftFn(d)))))(deps);
    log(`jobhunt serve: MCP endpoint ${server.url} (loopback only)`);
    log(`Expose it on your tailnet with: tailscale serve --bg --https=443 http://127.0.0.1:${server.port}`);
    const dashboard = withoutDashboardToken(runtime.dashboardUrl());
    if (dashboard) log(`jobhunt serve: dashboard on ${dashboard} (loopback; open it with ?t=<token> from ${config.dataDir}/dashboard-token)`);
    log(`Per-client bearer tokens are in ${clientsPath(config.dataDir)} (mode 0600). Token values are never printed; read or rotate them there.`);
    if (config.serve.allowedHosts.length === 0) log('LINKEDIN_MCP_ALLOWED_HOSTS is not set: only loopback Host headers are accepted. Set it to your tailnet name before using Tailscale Serve.');
  } catch (err) {
    log(`jobhunt serve: startup failed: ${safeMessage(err)}`);
    await shutdown(1);
  }
}
