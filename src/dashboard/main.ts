import crypto from 'node:crypto';
import { loadConfig } from '../config.js';
import { startDashboardServer } from './server.js';

async function main(): Promise<void> {
  const token = crypto.randomBytes(24).toString('hex');
  const server = await startDashboardServer({ config: loadConfig(), token });
  // This process never touches Chromium, so it is safe to run beside the MCP.
  console.log(`LinkedIn outreach dashboard: ${server.url}`);
  console.log('Read-only. Nothing here writes to state.json or LinkedIn.');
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
