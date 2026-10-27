import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { AppError } from './errors.js';
import { buildDeps, closeDeps } from './deps.js';
import { registerCampaignTools } from './tools/campaigns.js';
import { registerDiscoveryTools } from './tools/discovery.js';
import { registerActionTools } from './tools/actions.js';
import { registerStatsTools } from './tools/stats.js';
import { registerJobTools } from './tools/jobs.js';
import { registerProfileTools } from './tools/profile.js';
import { registerDataTools } from './tools/data.js';
import { registerExtras } from './mcp/extras.js';
import { registerMediaTools } from './tools/media.js';
import { registerHealthTools } from './tools/health.js';

async function main(): Promise<void> {
  const deps = await buildDeps();
  const server = new McpServer({ name: 'linkedin-outreach', version: '0.1.0' });
  registerCampaignTools(server, deps);
  registerDiscoveryTools(server, deps);
  registerActionTools(server, deps);
  registerStatsTools(server, deps);
  registerJobTools(server, deps);
  registerProfileTools(server, deps);
  registerDataTools(server, deps);
  registerExtras(server, deps);
  registerMediaTools(server, deps);
  registerHealthTools(server, deps);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  const shutdown = async () => {
    try {
      await closeDeps(deps);
    } catch (err) {
      console.error(`Shutdown problem: ${safeMessage(err)}`);
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

/** `String(err)` itself throws for a null-prototype object; reporting must not. */
function safeMessage(err: unknown): string {
  if (err instanceof AppError) return `${err.message} ${err.remedy}`;
  if (err instanceof Error) return err.message;
  try {
    return String(err);
  } catch {
    return 'an error that could not be described';
  }
}

main().catch((err) => {
  console.error(safeMessage(err));
  process.exit(1);
});
