import { assertNoRunningMcp } from './instance-lock.js';

/** Scripts that open Chromium (login, smoke) must not run while an MCP owns the profile. */
export function ensureNoMcp(config: { dataDir: string }): void {
  assertNoRunningMcp(config.dataDir);
}
