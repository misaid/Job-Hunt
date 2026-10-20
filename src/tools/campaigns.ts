import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { countTargets } from './shared.js';

export async function createCampaign(deps: Deps, input: { company: string; roleTitle: string; jobDescription: string; companyUrl?: string; jobUrl?: string; appliedAt?: string }) {
  return deps.store.createCampaign(input);
}

export async function listCampaigns(deps: Deps, _input: Record<string, never>) {
  return deps.store.listCampaigns().map((campaign) => ({ ...campaign, targetCounts: countTargets(deps, campaign.id) }));
}

export async function getCampaign(deps: Deps, input: { campaignId: string }) {
  const campaign = deps.store.getCampaign(input.campaignId);
  return { campaign, targetCounts: countTargets(deps, campaign.id) };
}

export async function updateCampaign(deps: Deps, input: { campaignId: string; company?: string; roleTitle?: string; jobDescription?: string; jobUrl?: string; companyUrl?: string; status?: 'active' | 'paused' | 'closed' }) {
  const { campaignId, ...patch } = input;
  return deps.store.updateCampaign(campaignId, patch);
}

export function registerCampaignTools(server: McpServer, deps: Deps): void {
  registerTool(server, deps, 'create_campaign', 'Start pursuing one job. Stores the full description for later message drafting.', z.object({
    company: z.string().min(1), roleTitle: z.string().min(1), jobDescription: z.string(),
    companyUrl: z.string().url().optional(), jobUrl: z.string().url().optional(), appliedAt: z.string().optional(),
  }), createCampaign);

  registerTool(server, deps, 'list_campaigns', 'List campaigns with target counts.', z.object({}), listCampaigns);
  registerTool(server, deps, 'get_campaign', 'Read one campaign and its target counts.', z.object({ campaignId: z.string() }), getCampaign);
  registerTool(server, deps, 'update_campaign', 'Update a campaign, including pausing or closing it.', z.object({
    campaignId: z.string(), company: z.string().optional(), roleTitle: z.string().optional(),
    jobDescription: z.string().optional(), jobUrl: z.string().optional(), companyUrl: z.string().url().optional(), status: z.enum(['active', 'paused', 'closed']).optional(),
  }), updateCampaign);
}
