import fs from 'node:fs';
import { loadConfig } from '../config.js';
import { dashboardTokenPath } from '../dashboard/token.js';
import type { CliIo } from './io.js';

// Mirrors DEFAULT_DASHBOARD_PORT / resolveDashboardPort in src/dashboard/server.ts. That module pulls in
// the store (and node:sqlite), which `jobhunt doctor` must be able to avoid loading on an old Node.
const DEFAULT_PORT = 8787;

export function dashboardPort(env: Record<string, string | undefined>): number {
  const raw = env.LINKEDIN_MCP_DASHBOARD_PORT?.trim();
  if (!raw) return DEFAULT_PORT;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`LINKEDIN_MCP_DASHBOARD_PORT must be a port number between 1 and 65535, got "${raw}".`);
  }
  return port;
}

/** The dashboard URL with its access token, or null when the service has not created a token yet. */
export function dashboardUrl(dataDir: string, port: number = DEFAULT_PORT): string | null {
  let token: string;
  try {
    token = fs.readFileSync(dashboardTokenPath(dataDir), 'utf8').trim();
  } catch {
    return null;
  }
  if (token.length === 0) return null;
  return `http://127.0.0.1:${port}/?t=${encodeURIComponent(token)}`;
}

export async function openCommand(_args: string[], io: CliIo): Promise<number> {
  const url = dashboardUrl(loadConfig(io.env).dataDir, dashboardPort(io.env));
  if (url === null) {
    io.err('No dashboard token yet. Start the service first with `jobhunt service start` (or `jobhunt service install`), then run `jobhunt open` again.');
    return 1;
  }
  io.out(url);
  const opener = io.platform === 'darwin' ? 'open' : io.platform === 'linux' ? 'xdg-open' : null;
  if (opener !== null) {
    try {
      await io.run(opener, [url]);
    } catch {
      // The URL is already printed; a missing opener (headless box, no xdg-utils) is not an error.
    }
  }
  return 0;
}
