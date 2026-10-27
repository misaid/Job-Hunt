import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../deps.js';
import { registerTool } from '../mcp/register.js';

export async function isReady(deps: Deps) {
  const info = await deps.browser.isReady();
  return info;
}

export function registerHealthTools(server: McpServer, deps: Deps): void {
  registerTool(server, deps, 'is_ready', 'Check server readiness.', z.object({}), isReady);
}
