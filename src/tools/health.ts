import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../deps.js';
import { registerTool } from '../mcp/register.js';

export async function isReady(deps: Deps) {
  const info = await deps.browser.isReady();
  return info;
}

export async function closeOverlay(deps: Deps) {
  return deps.browser.closeOverlay();
}

export function registerHealthTools(server: McpServer, deps: Deps): void {
  registerTool(server, deps, 'is_ready', 'DEPRECATED: use auth_status (or mcp_status for a check that never opens the browser). Reports whether the stored LinkedIn session is valid, the same answer as auth_status, and loads LinkedIn in the shared browser when no recent check is cached. Kept for existing clients.', z.object({}), isReady);
  registerTool(
    server, deps, 'close_overlay',
    'Dismiss any LinkedIn messaging conversation left open in the browser. Sends nothing; a conversation holding an unsent draft is left open and reported.',
    z.object({}),
    closeOverlay,
  );
}
