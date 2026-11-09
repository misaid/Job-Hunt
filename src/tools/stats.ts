import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { AppError } from '../errors.js';
import { groupRates } from '../domain/analytics.js';
import { recordHumanized } from '../humanize/ledger.js';

export async function saveVariant(deps: Deps, input: { id?: string; name: string; stage: 'connection_note' | 'first_message' | 'follow_up'; template: string }) {
  return deps.store.saveVariant(input);
}

export async function listVariants(deps: Deps, _input: Record<string, never>) {
  return deps.store.listVariants();
}

export const logReplySchema = z.object({
  personId: z.string(), campaignId: z.string().optional(),
  sentiment: z.enum(['positive', 'neutral', 'negative']).optional(),
});

export const rateThreadSchema = z.object({ personId: z.string(), sentiment: z.enum(['positive', 'neutral', 'negative']) });

/** Save the overall sentiment of the whole conversation that check_replies last read for this person. */
export async function rateThread(deps: Deps, input: { personId: string; sentiment: 'positive' | 'neutral' | 'negative' }) {
  return deps.store.setThreadSentiment(input.personId, input.sentiment);
}

/** Record that a person replied. Only the sentiment is kept: the messages themselves come from the saved thread. */
export async function logReply(deps: Deps, input: { personId: string; campaignId?: string; sentiment?: 'positive' | 'neutral' | 'negative' }) {
  const person = deps.store.getPerson(input.personId);
  const campaign = input.campaignId ? deps.store.getCampaign(input.campaignId) : undefined;
  deps.store.appendInteraction({
    type: 'reply_logged', personId: person.id,
    ...(campaign ? { campaignId: campaign.id } : {}),
    ...(input.sentiment ? { sentiment: input.sentiment } : {}),
  });
  const target = campaign ? deps.store.getTarget(campaign.id, person.id) : undefined;
  if (campaign && target) deps.store.updateTargetStatus(campaign.id, person.id, 'replied');
  return { person: deps.store.getPerson(person.id), target: campaign && target ? deps.store.getTarget(campaign.id, person.id) : null, sentiment: input.sentiment ?? null };
}

export async function getOutreachStats(deps: Deps, input: { campaignId?: string; groupBy: 'variant' | 'company' | 'day' }) {
  const state = deps.store.raw();
  if (input.campaignId === undefined) return groupRates(state, input.groupBy);
  // A campaign filter narrows interactions, not campaigns: the company grouping
  // still needs every campaign to resolve a company name.
  const filtered = { ...state, interactions: deps.store.listInteractions({ campaignId: input.campaignId }) };
  return groupRates(filtered, input.groupBy);
}

export async function getSettings(deps: Deps, _input: Record<string, never>) {
  return deps.store.getSettings();
}

export async function updateSettings(deps: Deps, input: Partial<{
  invitesPerDay: number; invitesPerWeek: number; messagesPerDay: number; minDelayMs: number; maxDelayMs: number;
  noteMaxChars: number; messageMaxChars: number;
  quietHoursEnabled: boolean; quietHoursStartHour: number; quietHoursEndHour: number;
  timezone: string; followUpAfterDays: number;
  maxInvitesPerCampaignPerDay: number; maxMessagesPerCampaignPerDay: number;
  dailyGoalApplied: number; dailyGoalInvites: number; dailyGoalMessages: number;
}>) {
  if (Object.keys(input).length === 0) throw new AppError('INVALID_INPUT', 'no settings were provided', 'Pass at least one setting to update.');
  return deps.store.updateSettings(input);
}

export const updateSettingsSchema = z.object({
    invitesPerDay: z.number().int().min(0).optional(), invitesPerWeek: z.number().int().min(0).optional(),
    messagesPerDay: z.number().int().min(0).optional(), minDelayMs: z.number().int().min(0).optional(),
    maxDelayMs: z.number().int().min(0).optional(), noteMaxChars: z.number().int().min(1).optional(),
    messageMaxChars: z.number().int().min(1).optional(),
    quietHoursEnabled: z.boolean().optional(),
    quietHoursStartHour: z.number().int().min(0).max(23).optional(),
    quietHoursEndHour: z.number().int().min(0).max(23).optional(),
    timezone: z.string().max(80).optional(),
    followUpAfterDays: z.number().int().min(0).optional(),
    maxInvitesPerCampaignPerDay: z.number().int().min(0).optional(),
    maxMessagesPerCampaignPerDay: z.number().int().min(0).optional(),
  dailyGoalApplied: z.number().int().min(0).optional(),
  dailyGoalInvites: z.number().int().min(0).optional(),
  dailyGoalMessages: z.number().int().min(0).optional(),
});

export const recordHumanizedSchema = z.object({
  texts: z.array(z.string()).min(1).max(100).describe('The final text of each piece, exactly as it will be used, after the full humanizer skill has run on it.'),
  skippedByUser: z.object({ reason: z.string().min(1) }).optional().describe('Only when the user explicitly told you to skip the humanizer for these texts; reason is what they said.'),
});

/** Records texts in the humanizer ledger so the prepare_* tools (and the form-gate hook) accept them. */
export async function recordHumanizedTexts(deps: Deps, input: z.infer<typeof recordHumanizedSchema>) {
  const recorded = recordHumanized(deps.config.jobhuntDir, input.texts, input.skippedByUser ? { skippedByUser: input.skippedByUser } : {});
  return { recorded, skippedByUser: input.skippedByUser !== undefined };
}

export function registerStatsTools(server: McpServer, deps: Deps): void {
  registerTool(server, deps, 'save_variant', 'Create or update a message variant for A/B testing. A new variant gets a short code: M<n> first message, F<n> follow-up, N<n> connection note. The code never changes; name is an optional label.', z.object({
    id: z.string().optional(), name: z.string().min(1),
    stage: z.enum(['connection_note', 'first_message', 'follow_up']), template: z.string(),
  }), saveVariant);
  registerTool(server, deps, 'list_variants', 'List saved message variants with their short codes (M1, F1, N1). Pass a code wherever a variantId is asked for.', z.object({}), listVariants);
  registerTool(server, deps, 'log_reply', 'Record that a person replied, with an optional sentiment. No summary is kept: the dashboard shows the real messages from the saved thread.', logReplySchema, logReply);
  registerTool(server, deps, 'rate_thread', 'Save your overall read (positive, neutral or negative) of the WHOLE conversation that check_replies last read for this person. Judge the full thread, not just the newest message. Shown at the top of the conversation in the dashboard.', rateThreadSchema, rateThread);
  registerTool(server, deps, 'get_outreach_stats', 'Accept and reply rates grouped by variant, company, or day.', z.object({
    campaignId: z.string().optional(), groupBy: z.enum(['variant', 'company', 'day']),
  }), getOutreachStats);
  registerTool(server, deps, 'record_humanized', 'Record that text has been through the FULL humanizer skill (all 25 patterns), so prepare_message and prepare_follow_up will accept it. Pass the final text exactly as it will be used. Never call this for text you have not humanized; skippedByUser is only for when the user explicitly said to skip it.', recordHumanizedSchema, recordHumanizedTexts);
  registerTool(server, deps, 'get_settings', 'Read pacing caps, character limits, and the quiet-hours window.', z.object({}), getSettings);
  registerTool(server, deps, 'update_settings', 'Update pacing caps, character limits, the quiet-hours do-not-send window, and the daily goals shown in the dashboard header.', updateSettingsSchema, updateSettings);
}
