import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { MutableDeps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { runtime } from '../runtime/runtime.js';
import {
  requestTakeOver as realRequestTakeOver, readLockHolder as realReadLockHolder, writeTakeOverRequest, clearTakeOverRequest, type LockHolder,
} from '../runtime/instance-lock.js';
import { activate as realActivate, productionActions } from '../runtime/activate.js';

export interface RuntimeToolHooks {
  requestTakeOver?: typeof realRequestTakeOver;
  activate?: (deps: MutableDeps) => Promise<void>;
  readHolder?: (dataDir: string) => LockHolder | null;
  /** The process's graceful shutdown, handed to the dashboard this tool starts so "Hand over" works there too. */
  shutdown?: () => void | Promise<void>;
}

export function registerRuntimeTools(server: McpServer, deps: MutableDeps, hooks: RuntimeToolHooks = {}): void {
  const request = hooks.requestTakeOver ?? realRequestTakeOver;
  const activate = hooks.activate ?? ((d: MutableDeps) => realActivate(d, { createActions: productionActions, shutdown: hooks.shutdown }));
  const readHolder = hooks.readHolder ?? realReadLockHolder;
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
      while (inFlight) await inFlight.catch(() => undefined);
      if (runtime.mode() === 'active') return { status: 'already_active', message: 'This MCP already owns the browser.' };
      const run = (async () => {
        // The recorded holder may be long gone: look again before asking anyone to step down.
        const holder = readHolder(deps.config.dataDir);
        if (holder) {
          runtime.setStandby(holder);
          // Let the running dashboard show a banner. Best effort: the owner already agreed in their AI client.
          let wrote = false;
          try { writeTakeOverRequest(deps.config.dataDir, { requesterPid: process.pid }); wrote = true; } catch { /* banner is optional */ }
          let result: Awaited<ReturnType<typeof request>>;
          try {
            result = await request(deps.config.dataDir, holder);
          } finally {
            if (wrote) { try { clearTakeOverRequest(deps.config.dataDir); } catch { /* best effort */ } }
          }
          if (result === 'refused_busy') {
            return { status: 'refused_busy', message: `The owner (pid ${holder.pid}) is busy with a browser action. Wait for it to finish, then call take_over again.` };
          }
          if (result === 'timed_out') {
            return { status: 'timed_out', message: `The owner (pid ${holder.pid}) did not step down in time. They may have chosen "Keep this one" on the running dashboard. This MCP stays on standby.` };
          }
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
