import { loadConfig } from '../config.js';
import { openStateStore } from '../store/migrate-to-sqlite.js';
import { startDashboardServer } from './server.js';
import { loadOrCreateDashboardToken, shouldRotateToken } from './token.js';
import { standaloneDecision } from './standalone.js';

export { standaloneDecision };

async function main(): Promise<void> {
  const config = loadConfig();
  const decision = standaloneDecision(config.dataDir);
  if (!decision.run) {
    console.log(`The MCP is running and already serves the dashboard: ${decision.url}`);
    return;
  }
  // Persisted, so the tokenised URL is stable across restarts and can be bookmarked.
  const token = loadOrCreateDashboardToken(config.dataDir, shouldRotateToken());
  // No actions: this process never touches Chromium, so it is safe to run beside the MCP.
  // Same store as the MCP: migrates a legacy state.json into state.db if the MCP has not yet.
  const server = await startDashboardServer({ config, token, stateStore: openStateStore(config) });
  console.log(`LinkedIn outreach dashboard: ${server.url}`);
  console.log('Local edits only (settings, campaigns, job stages, clearing Today rungs). Start the MCP to read threads, draft and send from here.');
  const shutdown = async (): Promise<void> => {
    await server.close();
    process.exit(0);
  };
  process.on('SIGINT', () => { void shutdown(); });
  process.on('SIGTERM', () => { void shutdown(); });
}

// Importing this module (tests, tooling) must not start a server.
if (process.argv[1] && /dashboard[\\/]main\.[jt]s$/.test(process.argv[1])) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
