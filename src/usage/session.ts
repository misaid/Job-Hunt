/**
 * Process-level guards for the usage log. The HTTP service builds an MCP server per request, so pruning
 * and the session event must not ride on every build: each happens once per process, per data dir (and per
 * client for the session event).
 */
const pruned = new Set<string>();
const sessions = new Set<string>();

/** True the first time this process asks for `dataDir`, false afterwards. */
export function claimUsagePrune(dataDir: string): boolean {
  if (pruned.has(dataDir)) return false;
  pruned.add(dataDir);
  return true;
}

/** True the first time this process asks for this data dir and client (no client = a server built without a client policy), false afterwards. */
export function claimUsageSession(dataDir: string, client: string | undefined): boolean {
  const key = `${dataDir}\0${client ?? ''}`;
  if (sessions.has(key)) return false;
  sessions.add(key);
  return true;
}

/** Test-only: forget what this process has already pruned or recorded. */
export function resetUsageSessionsForTests(): void {
  pruned.clear();
  sessions.clear();
}
