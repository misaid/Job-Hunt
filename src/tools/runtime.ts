import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { MutableDeps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { runtime } from '../runtime/runtime.js';
import { requestTakeOver as realRequestTakeOver } from '../runtime/instance-lock.js';
import { activate as realActivate } from '../runtime/activate.js';

export interface RuntimeToolHooks {
  requestTakeOver?: typeof realRequestTakeOver;
  activate?: (deps: MutableDeps) => Promise<void>;
}

export function registerRuntimeTools(server: McpServer, deps: MutableDeps, hooks: RuntimeToolHooks = {}): void {
  const request = hooks.requestTakeOver ?? realRequestTakeOver;
  const activate = hooks.activate ?? ((d: MutableDeps) => realActivate(d));
  let inFlight: Promise<unknown> | null = null;

  registerTool(server, deps, 'mcp_status', 'Report whether this MCP is active or on standby, and who holds the browser.', z.object({}), async () => ({
    mode: runtime.mode(),
    holder: runtime.holder(),
    dashboardUrl: runtime.dashboardUrl(),
  }));

  registerTool(
    server, deps, 'take_over',
    'Ask the MCP that owns the browser to step down, then take over. Only call this after the owner agrees.',
    z.object({}),
    async () => {
      if (runtime.mode() === 'active') return { status: 'already_active', message: 'This MCP already owns the browser.' };
      if (inFlight) await inFlight.catch(() => undefined);
      if (runtime.mode() === 'active') return { status: 'already_active', message: 'This MCP already owns the browser.' };
      const holder = runtime.holder();
      if (!holder) return { status: 'no_holder', message: 'No other MCP is recorded as the owner; restart this MCP to start active.' };
      const run = (async () => {
        const result = await request(deps.config.dataDir, holder);
        if (result === 'refused_busy') {
          return { status: 'refused_busy', message: `The owner (pid ${holder.pid}) is busy with a browser action. Wait for it to finish, then call take_over again.` };
        }
        if (result === 'timed_out') {
          return { status: 'timed_out', message: `The owner (pid ${holder.pid}) did not step down in time. This MCP stays on standby.` };
        }
        await activate(deps);
        return { status: 'active', message: 'Took over. This MCP now owns the browser.' };
      })();
      inFlight = run;
      try {
        return await run;
      } finally {
        inFlight = null;
      }
    },
  );
}
