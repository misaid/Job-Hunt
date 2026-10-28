import { readLockHolder } from '../runtime/instance-lock.js';

/** A live MCP that serves a dashboard makes a second one pointless: point at it instead. */
export function standaloneDecision(dataDir: string): { run: boolean; url?: string } {
  const holder = readLockHolder(dataDir);
  if (holder?.dashboardUrl) return { run: false, url: holder.dashboardUrl };
  return { run: true };
}
