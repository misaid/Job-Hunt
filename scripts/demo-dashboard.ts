/**
 * Runs the dashboard against throwaway fake data (no LinkedIn session, no real state).
 *   npx vite build && npx tsx scripts/demo-dashboard.ts [port]
 * Prints the URL; Ctrl+C removes the temp data directory.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { startDashboardServer } from '../src/dashboard/server.js';
import { openStore, seedDemo } from './review-screenshots/seed.js';

const port = Number(process.argv[2] ?? 0);
const TOKEN = 'demo-token';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-demo-'));
seedDemo(openStore(dataDir));
const server = await startDashboardServer({
  config: { ...loadConfig({ LINKEDIN_MCP_DATA_DIR: dataDir }), dataDir, statePath: path.join(dataDir, 'state.json') },
  token: TOKEN, port,
});
console.log(`Demo dashboard: http://127.0.0.1:${server.port}/?t=${TOKEN}`);
const stop = async (): Promise<void> => { await server.close().catch(() => undefined); fs.rmSync(dataDir, { recursive: true, force: true }); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
