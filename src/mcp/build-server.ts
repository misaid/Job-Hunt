import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { MutableDeps } from '../deps.js';
import type { ClientName } from '../http/clients.js';
import { deniedTools } from '../http/policy.js';
import { registerRuntimeTools } from '../tools/runtime.js';
import { registerCampaignTools } from '../tools/campaigns.js';
import { registerDiscoveryTools } from '../tools/discovery.js';
import { registerActionTools } from '../tools/actions.js';
import { registerStatsTools } from '../tools/stats.js';
import { registerJobTools } from '../tools/jobs.js';
import { registerProfileTools } from '../tools/profile.js';
import { registerDataTools } from '../tools/data.js';
import { registerExtras } from './extras.js';
import { registerMediaTools } from '../tools/media.js';
import { registerHealthTools } from '../tools/health.js';
import { registerTaskTools } from '../tools/tasks.js';
import { registerTodayTools } from '../tools/today.js';

type RegisteredTool = ReturnType<McpServer['registerTool']>;

/**
 * A view of the server whose registerTool skips denied names. Everything else
 * (prompts, resources, other members) passes straight through to the server.
 */
function withDenied(server: McpServer, denied: ReadonlySet<string>): McpServer {
  return new Proxy(server, {
    get(target, prop) {
      if (prop === 'registerTool') {
        return (name: string, ...rest: unknown[]): RegisteredTool => {
          if (denied.has(name)) return { remove() {}, enable() {}, disable() {}, enabled: false } as unknown as RegisteredTool;
          return (target.registerTool as (...a: unknown[]) => RegisteredTool).call(target, name, ...rest);
        };
      }
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/** Builds the MCP server. With `client` set, tools denied to that client are not registered at all. */
export function buildServer(deps: MutableDeps, opts: { client?: ClientName } = {}): McpServer {
  const server = new McpServer({ name: 'linkedin-outreach', version: '0.1.0' });
  const target = opts.client ? withDenied(server, deniedTools(opts.client)) : server;
  registerCampaignTools(target, deps);
  registerDiscoveryTools(target, deps);
  registerActionTools(target, deps);
  registerStatsTools(target, deps);
  registerJobTools(target, deps);
  registerProfileTools(target, deps);
  registerDataTools(target, deps);
  registerExtras(target, deps);
  registerMediaTools(target, deps);
  registerHealthTools(target, deps);
  registerTodayTools(target, deps);
  registerTaskTools(target, deps, opts.client ? { client: opts.client } : {});
  registerRuntimeTools(target, deps, opts.client ? { client: opts.client } : {});
  return server;
}
