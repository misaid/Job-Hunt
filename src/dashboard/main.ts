import { loadConfig } from '../config.js';
import { startDashboardServer } from './server.js';
import { loadOrCreateDashboardToken } from './token.js';

async function main(): Promise<void> {
  const config = loadConfig();
  // Persisted, so the tokenised URL is stable across restarts and can be bookmarked.
  const token = loadOrCreateDashboardToken(config.dataDir);
  const server = await startDashboardServer({ config, token });
  // This process never touches Chromium, so it is safe to run beside the MCP.
  console.log(`LinkedIn outreach dashboard: ${server.url}`);
  console.log('Read-only except for clearing Today rungs; it never drives LinkedIn.');
  const shutdown = async (): Promise<void> => {
    await server.close();
    process.exit(0);
  };
  process.on('SIGINT', () => { void shutdown(); });
  process.on('SIGTERM', () => { void shutdown(); });
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
