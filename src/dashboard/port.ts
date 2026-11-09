import { AppError } from '../errors.js';

// Import rule: this module is in the CLI import graph (`jobhunt open`, `jobhunt service`), so it may reach
// only node builtins and src/errors.ts. It must stay out of src/dashboard/server.ts, which pulls in the
// store and node:sqlite. tests/cli/import-graph.test.ts enforces this.

export const DEFAULT_DASHBOARD_PORT = 8787;

/** The dashboard port from LINKEDIN_MCP_DASHBOARD_PORT, `fallback` when it is unset or blank. */
export function resolveDashboardPort(env: Record<string, string | undefined> = process.env, fallback = DEFAULT_DASHBOARD_PORT): number {
  const raw = env.LINKEDIN_MCP_DASHBOARD_PORT?.trim();
  if (!raw) return fallback;
  const port = Number(raw);
  if (!Number.isInteger(port)) {
    throw new AppError('INVALID_INPUT', `LINKEDIN_MCP_DASHBOARD_PORT must be a port number, got "${raw}"`, 'Use an integer between 1 and 65535, or unset it to use 8787.');
  }
  if (port < 1 || port > 65535) {
    throw new AppError('INVALID_INPUT', `LINKEDIN_MCP_DASHBOARD_PORT must be between 1 and 65535, got ${port}`, 'Use an integer between 1 and 65535, or unset it to use 8787.');
  }
  return port;
}
