import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { AppError } from './errors.js';
import { buildStandbyDeps } from './deps.js';
import { loadConfig } from './config.js';
import { acquireInstanceLock, readLockHolder, type LockResult } from './runtime/instance-lock.js';
import { activate, drainBrowser, productionActions, stopDashboard } from './runtime/activate.js';
import { announceStandby, withdrawStandby } from './runtime/standby-watch.js';
import { createShutdown } from './runtime/shutdown.js';
import { runtime } from './runtime/runtime.js';
import { registerRuntimeTools } from './tools/runtime.js';
import { registerCampaignTools } from './tools/campaigns.js';
import { registerDiscoveryTools } from './tools/discovery.js';
import { registerActionTools } from './tools/actions.js';
import { registerStatsTools } from './tools/stats.js';
import { registerJobTools } from './tools/jobs.js';
import { registerProfileTools } from './tools/profile.js';
import { registerDataTools } from './tools/data.js';
import { registerExtras } from './mcp/extras.js';
import { registerMediaTools } from './tools/media.js';
import { registerHealthTools } from './tools/health.js';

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

async function main(): Promise<void> {
  const config = loadConfig();
  const deps = buildStandbyDeps(config);
  // Installed before the lock is taken, and the acquired lock is tracked here, so a signal mid-launch still releases it.
  let acquired: { release(): void } | null = null;
  const log = (message: string): void => { console.error(message); };
  const releaseAll = (): void => {
    // Only our own waiting request is ours to clear. After a hand-over the owner leaves the waiting session's request intact.
    withdrawStandby(config.dataDir);
    runtime.releaseLock();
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
    await activate(deps, { lock: lockResult.lock, createActions: productionActions, shutdown });
  } else {
    // 'held', or still 'starting' after the retries: stay in standby with whatever holder is readable.
    const holder = lockResult.status === 'held' ? lockResult.holder : readLockHolder(config.dataDir);
    runtime.setStandby(holder ?? { pid: 0, startedAt: '', lastActivityAt: '', busy: false, dashboardUrl: null });
    // Waiting: let the running dashboard offer its owner "Hand over" or "Keep this one".
    announceStandby(config.dataDir);
  }
  const server = new McpServer({ name: 'linkedin-outreach', version: '0.1.0' });
  registerCampaignTools(server, deps);
  registerDiscoveryTools(server, deps);
  registerActionTools(server, deps);
  registerStatsTools(server, deps);
  registerJobTools(server, deps);
  registerProfileTools(server, deps);
  registerDataTools(server, deps);
  registerExtras(server, deps);
  registerMediaTools(server, deps);
  registerHealthTools(server, deps);
  registerRuntimeTools(server, deps, { shutdown, watchStandby: true });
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

main().catch((err) => {
  console.error(safeMessage(err));
  process.exit(1);
});
