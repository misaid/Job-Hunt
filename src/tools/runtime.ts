import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { MutableDeps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { runtime } from '../runtime/runtime.js';
import { browserQueueCounts } from '../runtime/browser-mutex.js';
import type { ClientName } from '../http/clients.js';
import { healthView } from './status-health.js';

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
  client?: ClientName;
}

function safeHealth(deps: MutableDeps): ReturnType<typeof healthView> | { unavailable: string } {
  try {
    return healthView(deps);
  } catch (err) {
    return { unavailable: err instanceof Error ? err.message : String(err) };
  }
}

export function registerRuntimeTools(server: McpServer, deps: MutableDeps, hooks: RuntimeToolHooks = {}): void {
  const remote = hooks.client !== undefined;
  const shownUrl = (url: string | null): string | null => (remote ? withoutDashboardToken(url) : url);
  registerTool(server, deps, 'mcp_status', 'Report whether this MCP is active or on standby, who holds the browser, and a no-browser health view (data version, pending drafts and approvals, caps left, scheduler errors, recent action errors; null on standby). Never opens LinkedIn or waits for the browser.', z.object({}), async () => {
    const holder = runtime.holder();
    return {
      mode: runtime.mode(),
      holder: holder ? { ...holder, dashboardUrl: shownUrl(holder.dashboardUrl) } : null,
      dashboardUrl: shownUrl(runtime.dashboardUrl()),
      browserQueue: browserQueueCounts(runtime.browserQueue()),
      // A standby does not read the owner's data; its health is the owner's to report.
      health: runtime.mode() === 'active' ? safeHealth(deps) : null,
    };
  });
}
