import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { AppError } from '../errors.js';

export async function saveVariant(deps: Deps, input: { id?: string; name: string; stage: 'connection_note' | 'first_message' | 'follow_up'; template: string }) {
  return deps.store.saveVariant(input);
}

export async function listVariants(deps: Deps, _input: Record<string, never>) {
  return deps.store.listVariants();
}

export async function logReply(deps: Deps, input: { personId: string; campaignId?: string; summary?: string; sentiment?: 'positive' | 'neutral' | 'negative' }) {
  const person = deps.store.getPerson(input.personId);
  const campaign = input.campaignId ? deps.store.getCampaign(input.campaignId) : undefined;
  deps.store.appendInteraction({
    type: 'reply_logged', personId: person.id,
    ...(campaign ? { campaignId: campaign.id } : {}),
    ...(input.summary ? { text: input.summary } : {}),
  });
  const target = campaign ? deps.store.getTarget(campaign.id, person.id) : undefined;
  if (campaign && target) deps.store.updateTargetStatus(campaign.id, person.id, 'replied');
  return { person: deps.store.getPerson(person.id), target: campaign && target ? deps.store.getTarget(campaign.id, person.id) : null, sentiment: input.sentiment ?? null };
}

interface Group { key: string; sent: number; accepted: number; replied: number; acceptRate: number; replyRate: number }

export async function getOutreachStats(deps: Deps, input: { campaignId?: string; groupBy: 'variant' | 'company' | 'day' }) {
  const interactions = deps.store.listInteractions(input.campaignId ? { campaignId: input.campaignId } : {});
  const campaigns = new Map(deps.store.listCampaigns().map((campaign) => [campaign.id, campaign]));
  const sentEvents = interactions.filter((interaction) => interaction.type === 'invite_sent' || interaction.type === 'message_sent');
  const groups = new Map<string, Group>();

  const keyFor = (interaction: typeof sentEvents[number]): string => {
    if (input.groupBy === 'day') return interaction.at.slice(0, 10);
    if (input.groupBy === 'company') return (interaction.campaignId ? campaigns.get(interaction.campaignId)?.company : undefined) ?? 'unassigned';
    return interaction.variant ?? 'none';
  };

  for (const event of sentEvents) {
    const key = keyFor(event);
    const group = groups.get(key) ?? { key, sent: 0, accepted: 0, replied: 0, acceptRate: 0, replyRate: 0 };
    group.sent += 1;
    const later = interactions.filter((candidate) =>
      candidate.personId === event.personId && candidate.at >= event.at &&
      (candidate.type === 'accept_detected' || candidate.type === 'reply_logged'));
    if (later.some((candidate) => candidate.type === 'accept_detected')) group.accepted += 1;
    if (later.some((candidate) => candidate.type === 'reply_logged')) group.replied += 1;
    groups.set(key, group);
  }

  const withRates = [...groups.values()].map((group) => ({
    ...group,
    acceptRate: group.sent === 0 ? 0 : Math.round((group.accepted / group.sent) * 100),
    replyRate: group.sent === 0 ? 0 : Math.round((group.replied / group.sent) * 100),
  })).sort((a, b) => b.sent - a.sent);

  const totals = withRates.reduce(
    (acc, group) => ({ sent: acc.sent + group.sent, accepted: acc.accepted + group.accepted, replied: acc.replied + group.replied }),
    { sent: 0, accepted: 0, replied: 0 },
  );
  return {
    groupBy: input.groupBy,
    groups: withRates,
    totals: {
      ...totals,
      acceptRate: totals.sent === 0 ? 0 : Math.round((totals.accepted / totals.sent) * 100),
      replyRate: totals.sent === 0 ? 0 : Math.round((totals.replied / totals.sent) * 100),
    },
  };
}

export async function getSettings(deps: Deps, _input: Record<string, never>) {
  return deps.store.getSettings();
}

export async function updateSettings(deps: Deps, input: Partial<{ invitesPerDay: number; invitesPerWeek: number; messagesPerDay: number; minDelayMs: number; maxDelayMs: number; noteMaxChars: number; messageMaxChars: number }>) {
  if (Object.keys(input).length === 0) throw new AppError('INVALID_INPUT', 'no settings were provided', 'Pass at least one setting to update.');
  return deps.store.updateSettings(input);
}

export function registerStatsTools(server: McpServer, deps: Deps): void {
  registerTool(server, deps, 'save_variant', 'Create or update a message variant for A/B testing.', z.object({
    id: z.string().optional(), name: z.string().min(1),
    stage: z.enum(['connection_note', 'first_message', 'follow_up']), template: z.string(),
  }), saveVariant);
  registerTool(server, deps, 'list_variants', 'List saved message variants.', z.object({}), listVariants);
  registerTool(server, deps, 'log_reply', 'Record that a person replied, with an optional summary.', z.object({
    personId: z.string(), campaignId: z.string().optional(), summary: z.string().optional(),
    sentiment: z.enum(['positive', 'neutral', 'negative']).optional(),
  }), logReply);
  registerTool(server, deps, 'get_outreach_stats', 'Accept and reply rates grouped by variant, company, or day.', z.object({
    campaignId: z.string().optional(), groupBy: z.enum(['variant', 'company', 'day']),
  }), getOutreachStats);
  registerTool(server, deps, 'get_settings', 'Read pacing caps and character limits.', z.object({}), getSettings);
  registerTool(server, deps, 'update_settings', 'Update pacing caps and character limits.', z.object({
    invitesPerDay: z.number().int().min(0).optional(), invitesPerWeek: z.number().int().min(0).optional(),
    messagesPerDay: z.number().int().min(0).optional(), minDelayMs: z.number().int().min(0).optional(),
    maxDelayMs: z.number().int().min(0).optional(), noteMaxChars: z.number().int().min(1).optional(),
    messageMaxChars: z.number().int().min(1).optional(),
  }), updateSettings);
}
