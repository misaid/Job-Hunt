import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { countTargets } from './shared.js';

export async function createCampaign(deps: Deps, input: { company: string; roleTitle: string; jobDescription: string; companyUrl?: string; jobUrl?: string; appliedAt?: string; companyId?: string }) {
  const { campaign, job, existing } = deps.store.createOrFindCampaign(input);
  // The campaign's own fields stay at the top level; `existing` and `job` are added.
  return { ...campaign, existing, job };
}

export async function listCampaigns(deps: Deps, input: { includeArchived?: boolean }) {
  return deps.store.listCampaigns()
    .filter((campaign) => input.includeArchived === true || campaign.archivedAt === undefined)
    .map((campaign) => ({ ...campaign, targetCounts: countTargets(deps, campaign.id) }));
}

export async function getCampaign(deps: Deps, input: { campaignId: string }) {
  const campaign = deps.store.getCampaign(input.campaignId);
  return { campaign, targetCounts: countTargets(deps, campaign.id) };
}

export async function updateCampaign(deps: Deps, input: { campaignId: string; company?: string; roleTitle?: string; jobDescription?: string; jobUrl?: string; companyUrl?: string | null; companyId?: string | null; status?: 'active' | 'paused' | 'closed' }) {
  const { campaignId, ...patch } = input;
  return deps.store.updateCampaign(campaignId, patch);
}

export async function archiveCampaign(deps: Deps, input: { campaignId: string }) {
  return deps.store.archiveCampaign(input.campaignId);
}

export async function unarchiveCampaign(deps: Deps, input: { campaignId: string }) {
  return deps.store.unarchiveCampaign(input.campaignId);
}

export function registerCampaignTools(server: McpServer, deps: Deps): void {
  registerTool(server, deps, 'create_campaign', 'Start a campaign for one job: stores the full job description for drafting and creates the job\'s Board record (stage campaign_started, or applied when appliedAt is given). Idempotent on company and role title (case ignored, unarchived campaigns only): a match is returned unchanged with existing: true. For a job that is already stored, use create_campaign_from_job. Returns the campaign fields plus existing and job.', z.object({
    company: z.string().min(1), roleTitle: z.string().min(1), jobDescription: z.string(),
    companyUrl: z.string().url().optional(), jobUrl: z.string().url().optional(), appliedAt: z.string().optional(),
    companyId: z.string().regex(/^\d+$/, 'digits only').optional(),
  }), createCampaign);

  registerTool(server, deps, 'list_campaigns', 'List campaigns with target counts. Archived campaigns are left out by default.', z.object({ includeArchived: z.boolean().optional() }), listCampaigns);
  registerTool(server, deps, 'archive_campaign', 'Hide a campaign from list_campaigns and the dashboard\'s default view. Nothing is deleted; unarchive_campaign reverses it.', z.object({ campaignId: z.string() }), archiveCampaign);
  registerTool(server, deps, 'unarchive_campaign', 'Restore an archived campaign to the active lists.', z.object({ campaignId: z.string() }), unarchiveCampaign);
  registerTool(server, deps, 'get_campaign', 'Read one campaign and its target counts.', z.object({ campaignId: z.string() }), getCampaign);
  registerTool(server, deps, 'update_campaign', 'Update a campaign\'s details, or pause or close it with status. Pass null (or an empty string) for companyId or companyUrl to clear it, so the next search resolves the company again.', z.object({
    campaignId: z.string(), company: z.string().optional(), roleTitle: z.string().optional(),
    jobDescription: z.string().optional(), jobUrl: z.string().optional(), companyUrl: z.union([z.string().url(), z.literal(''), z.null()]).optional(), companyId: z.union([z.string().regex(/^\d+$/, 'digits only'), z.literal(''), z.null()]).optional(), status: z.enum(['active', 'paused', 'closed']).optional(),
  }), updateCampaign);
}
