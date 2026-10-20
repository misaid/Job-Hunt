import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { AppError } from './errors.js';
import { buildDeps, closeDeps } from './deps.js';
import { registerCampaignTools } from './tools/campaigns.js';
import { registerDiscoveryTools } from './tools/discovery.js';
import { registerActionTools } from './tools/actions.js';
import { registerStatsTools } from './tools/stats.js';

async function main(): Promise<void> {
  const deps = await buildDeps();
  const server = new McpServer({ name: 'linkedin-outreach', version: '0.1.0' });
  registerCampaignTools(server, deps);
  registerDiscoveryTools(server, deps);
  registerActionTools(server, deps);
  registerStatsTools(server, deps);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  const shutdown = async () => {
    try {
      await closeDeps(deps);
    } catch (err) {
      console.error(`Shutdown problem: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(err instanceof AppError ? `${err.message} ${err.remedy}` : err instanceof Error ? err.message : String(err));
  process.exit(1);
});
