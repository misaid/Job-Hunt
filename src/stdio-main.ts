import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { AppError } from './errors.js';
import { buildStandbyDeps } from './deps.js';
import { loadConfig } from './config.js';
import { acquireInstanceLock, readLockHolder, type LockResult } from './runtime/instance-lock.js';
import { activate, browserKind, drainBrowser, productionActions, releasePendingLock, stopDashboard } from './runtime/activate.js';
import { createShutdown } from './runtime/shutdown.js';
import { runtime } from './runtime/runtime.js';
import { buildServer } from './mcp/build-server.js';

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

export async function main(options: { config?: ReturnType<typeof loadConfig> } = {}): Promise<void> {
  // The stdio process has no HTTP server, so an extension can never reach its CDP channel. Fail before
  // touching config, state, locks or signals rather than starting a browser that can never be driven.
  if (browserKind('stdio') === 'extension') {
    throw new AppError(
      'INVALID_INPUT',
      'JOBHUNT_BROWSER=extension requires the central `jobhunt serve` process',
      'Run jobhunt serve and point the MCP client at its /mcp endpoint.',
    );
  }
  const config = options.config ?? loadConfig();
  const deps = buildStandbyDeps(config);
  // Installed before the lock is taken, and the acquired lock is tracked here, so a signal mid-launch still releases it.
  let acquired: { release(): void } | null = null;
  const log = (message: string): void => { console.error(message); };
  const releaseAll = (): void => {
    runtime.releaseLock();
    releasePendingLock();
    acquired?.release();
  };
  const shutdown = createShutdown({
    // Refuse new tools, dashboard actions and browser work, then let a running send finish and record itself.
    beginDrain: () => runtime.beginShutdown(),
    drain: () => drainBrowser({ log }),
    stopDashboard,
    closeSession: async () => { await deps.session?.close(); },
    releaseLock: releaseAll,
    exit: (code) => process.exit(code),
    log,
  });
  // A second signal joins the running drain. A third Ctrl-C is the owner insisting: exit now.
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
  const lockResult = await acquireWithRetry(config.dataDir);
  if (lockResult.status === 'acquired') {
    acquired = lockResult.lock;
    await activate(deps, { lock: lockResult.lock, createActions: productionActions });
  } else {
    // 'held', or still 'starting' after the retries: stay in standby with whatever holder is readable.
    const holder = lockResult.status === 'held' ? lockResult.holder : readLockHolder(config.dataDir);
    runtime.setStandby(holder ?? { pid: 0, startedAt: '', lastActivityAt: '', busy: false, dashboardUrl: null });
    // The owner is never asked to step down. If it exits (or was only starting), the next tool call takes the browser.
    runtime.setReactivator(async () => {
      const live = readLockHolder(config.dataDir);
      if (live) {
        // Keep MCP_STANDBY and mcp_status naming the real owner (not the starting placeholder).
        runtime.setStandby(live);
        return;
      }
      await activate(deps, { createActions: productionActions });
    });
  }
  const server = buildServer(deps);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // The dashboard lives and dies with the MCP session: stop when the client closes the pipe.
  server.server.onclose = () => { void shutdown(); };
  process.stdin.on('end', () => { void shutdown(); });
  process.stdin.on('close', () => { void shutdown(); });
}

/** `String(err)` itself throws for a null-prototype object; reporting must not. */
function safeMessage(err: unknown): string {
  if (err instanceof AppError) return `${err.message} ${err.remedy}`;
  if (err instanceof Error) return err.message;
  try {
    return String(err);
  } catch {
    return 'an error that could not be described';
  }
}

export function runStdio(): void {
  main().catch((err) => {
    console.error(safeMessage(err));
    process.exit(1);
  });
}
