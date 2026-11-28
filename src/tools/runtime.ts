import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { MutableDeps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { runtime } from '../runtime/runtime.js';
import { browserQueueCounts } from '../runtime/browser-mutex.js';
import type { PolicyClient } from '../http/policy.js';
import { healthView } from './status-health.js';
import { readUsage } from '../usage/log.js';
import { usageSummary } from '../usage/summary.js';

/**
 * The dashboard URL without its query string and fragment. The `?t=` token authorises the
 * dashboard API (including sends), so it is only ever given to the local stdio owner.
 */
export function withoutDashboardToken(url: string | null): string | null {
  if (url === null) return null;
  const cut = url.search(/[?#]/);
  return cut === -1 ? url : url.slice(0, cut);
}

export interface RuntimeToolHooks {
  /** Set when the server is built for an HTTP client: such clients never see the dashboard token. */
  client?: PolicyClient;
}

function safeHealth(deps: MutableDeps): ReturnType<typeof healthView> | { unavailable: string } {
  try {
    return healthView(deps);
  } catch (err) {
    return { unavailable: err instanceof Error ? err.message : String(err) };
  }
}

/** Today's token estimate and the latest tool-definitions size from the usage log. Never throws, never touches the browser. */
function safeUsage(deps: MutableDeps): { todayTokensEst: number; definitionsTokensEst: number | null } {
  try {
    const now = deps.now();
    let timeZone = '';
    // A standby must not open the owner's database (opening takes its write lock), so it uses the host zone.
    if (runtime.mode() === 'active') {
      try { timeZone = deps.store.raw().settings.timezone; } catch { /* the host zone is a fine fallback */ }
    }
    const events = readUsage(deps.config.dataDir, new Date(now.getTime() - 30 * 86_400_000).toISOString());
    const today = usageSummary(events, now, 'today', timeZone);
    return {
      todayTokensEst: today.mcp.sentTokensEst + today.mcp.returnedTokensEst
        + today.claude.inputTokens + today.claude.outputTokens + today.claude.cacheTokens,
      definitionsTokensEst: today.mcp.definitionsTokensEst,
    };
  } catch {
    return { todayTokensEst: 0, definitionsTokensEst: null };
  }
}

export function registerRuntimeTools(server: McpServer, deps: MutableDeps, hooks: RuntimeToolHooks = {}): void {
  const remote = hooks.client !== undefined;
  const shownUrl = (url: string | null): string | null => (remote ? withoutDashboardToken(url) : url);
  registerTool(server, deps, 'mcp_status', 'Report whether this MCP is active or on standby, who holds the browser, and a no-browser health view (data version, pending drafts and approvals, caps left, scheduler errors, recent action errors; null on standby). Also reports the estimated token use today and the size of the tool definitions. Never opens LinkedIn or waits for the browser.', z.object({}), async () => {
    const holder = runtime.holder();
    return {
      mode: runtime.mode(),
      holder: holder ? { ...holder, dashboardUrl: shownUrl(holder.dashboardUrl) } : null,
      dashboardUrl: shownUrl(runtime.dashboardUrl()),
      browserQueue: browserQueueCounts(runtime.browserQueue()),
      // A standby does not read the owner's data; its health is the owner's to report.
      health: runtime.mode() === 'active' ? safeHealth(deps) : null,
      usage: safeUsage(deps),
    };
  });
}
