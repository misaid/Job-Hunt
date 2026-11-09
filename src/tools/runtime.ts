import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { MutableDeps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { runtime } from '../runtime/runtime.js';
import { browserQueueCounts } from '../runtime/browser-mutex.js';
import {
  requestTakeOver as realRequestTakeOver, readLockHolder as realReadLockHolder, writeTakeOverRequest, clearTakeOverRequest, type LockHolder,
} from '../runtime/instance-lock.js';
import { announceStandby, startStandbyWatch } from '../runtime/standby-watch.js';
import { activate as realActivate, productionActions } from '../runtime/activate.js';
import type { ClientName } from '../http/clients.js';

/**
 * The dashboard URL without its query string and fragment. The `?t=` token authorises the
 * dashboard API (including sends and hand-over), so it is only ever given to the local stdio owner.
 */
export function withoutDashboardToken(url: string | null): string | null {
  if (url === null) return null;
  const cut = url.search(/[?#]/);
  return cut === -1 ? url : url.slice(0, cut);
}

export interface RuntimeToolHooks {
  requestTakeOver?: typeof realRequestTakeOver;
  activate?: (deps: MutableDeps) => Promise<void>;
  readHolder?: (dataDir: string) => LockHolder | null;
  /** The process's graceful shutdown, handed to the dashboard this tool starts so "Hand over" works there too. */
  shutdown?: () => void | Promise<void>;
  /** Poll for the owner's "Hand over" while on standby (startup only; tests opt in). */
  watchStandby?: boolean;
  watchIntervalMs?: number;
  /** Set when the server is built for an HTTP client: such clients never see the dashboard token. */
  client?: ClientName;
}

/** Returns stop() for the standby watch (a no-op when it was not started). */
export function registerRuntimeTools(server: McpServer, deps: MutableDeps, hooks: RuntimeToolHooks = {}): () => void {
  const request = hooks.requestTakeOver ?? realRequestTakeOver;
  const activate = hooks.activate ?? ((d: MutableDeps) => realActivate(d, { createActions: productionActions, shutdown: hooks.shutdown }));
  const readHolder = hooks.readHolder ?? realReadLockHolder;
  let inFlight: Promise<unknown> | null = null;
  let stopWatch: () => void = () => undefined;

  // The one activation queue: take_over and the standby watch both go through `inFlight`, so only one activates.
  const activateFromWatch = async (): Promise<void> => {
    if (inFlight) return;
    const run = (async () => {
      if (runtime.mode() === 'active' || runtime.isShuttingDown()) return;
      if (readHolder(deps.config.dataDir)) return;
      await activate(deps);
      try { clearTakeOverRequest(deps.config.dataDir); } catch { /* best effort */ }
    })();
    inFlight = run;
    try { await run; } finally { inFlight = null; }
  };
  const startWatch = (): void => {
    stopWatch();
    stopWatch = startStandbyWatch({
      dataDir: deps.config.dataDir,
      isStandby: () => runtime.mode() === 'standby',
      readHolder,
      activate: activateFromWatch,
      onKept: () => runtime.noteOwnerKept(),
      intervalMs: hooks.watchIntervalMs,
    });
  };
  if (hooks.watchStandby && runtime.mode() === 'standby') startWatch();
  /** take_over did not get the browser: wait again for the owner's "Hand over", as at startup. */
  const resumeWaiting = (): void => {
    if (!hooks.watchStandby || runtime.mode() !== 'standby' || runtime.isShuttingDown()) return;
    announceStandby(deps.config.dataDir);
    startWatch();
  };

  const remote = hooks.client !== undefined;
  const shownUrl = (url: string | null): string | null => (remote ? withoutDashboardToken(url) : url);
  registerTool(server, deps, 'mcp_status', 'Report whether this MCP is active or on standby, and who holds the browser.', z.object({}), async () => {
    const holder = runtime.holder();
    return {
      mode: runtime.mode(),
      holder: holder ? { ...holder, dashboardUrl: shownUrl(holder.dashboardUrl) } : null,
      dashboardUrl: shownUrl(runtime.dashboardUrl()),
      browserQueue: browserQueueCounts(runtime.browserQueue()),
      ...(runtime.ownerKept() ? { note: 'The owner chose to keep the other session. Call take_over if they change their mind.' } : {}),
    };
  });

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
          stopWatch(); // take_over now owns the request; the watch must not read its clearing as "kept"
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
          if (result === 'refused_busy' || result === 'timed_out') resumeWaiting();
          if (result === 'refused_busy') {
            return { status: 'refused_busy', message: `The owner (pid ${holder.pid}) is busy with a browser action. Wait for it to finish, then call take_over again.` };
          }
          if (result === 'timed_out') {
            return { status: 'timed_out', message: `The owner (pid ${holder.pid}) was asked to shut down but was still running after the wait, so it may be finishing a browser action. It was not given a Keep/Hand over choice: take_over signals it directly, so "Keep this one" does not apply here. This MCP stays on standby; call take_over again in a moment.` };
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
  return () => stopWatch();
}
