import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { todayRungs } from '../domain/analytics.js';
import { clearRung } from '../domain/today-clear.js';
import { snoozePerson, unsnoozePerson } from '../domain/snooze.js';

const CLEARABLE = ['accepted_not_messaged', 'replied_awaiting', 'drafted_unsent', 'followups_due'] as const;

/** The Today rungs and the pending approval count, from stored data. Opens no browser. */
export async function getToday(deps: Deps) {
  return todayRungs(deps.store.raw(), deps.now());
}

/**
 * Clears one person off one Today rung. Never sends anything. For `drafted_unsent` it also cancels
 * the person's pending approvals, so a dismissed draft can no longer be sent.
 */
export async function clearTodayItem(deps: Deps, input: { rung: typeof CLEARABLE[number]; personId: string; campaignId?: string }) {
  deps.store.getPerson(input.personId);
  const only = { personId: input.personId, ...(input.campaignId === undefined ? {} : { campaignId: input.campaignId }) };
  const result = clearRung(deps.store, input.rung, deps.now(), only);
  return { rung: input.rung, personId: input.personId, cleared: result.cleared, skipped: result.skipped, canceledApprovals: result.canceledApprovals ?? [] };
}

export async function snoozePersonTool(deps: Deps, input: { personId: string; days: number }) {
  deps.store.getPerson(input.personId);
  return snoozePerson(deps.store, input.personId, input.days, deps.now());
}

export async function unsnoozePersonTool(deps: Deps, input: { personId: string }) {
  deps.store.getPerson(input.personId);
  unsnoozePerson(deps.store, input.personId, deps.now());
  return { personId: input.personId };
}

export function registerTodayTools(server: McpServer, deps: Deps): void {
  registerTool(server, deps, 'get_today', 'Read the dashboard Today list from stored data: who accepted, replied, has an unsent draft or is due a follow-up, plus snoozed people and the pending approval count. Opens no browser and sends nothing.', z.object({}), getToday);
  registerTool(server, deps, 'clear_today_item', 'Clear one person off one Today rung without sending anything; personId is required. accepted_not_messaged moves the target to not_reached_out; replied_awaiting marks the reply handled; followups_due skips this follow-up cycle; drafted_unsent dismisses the draft and cancels its pending approval so it can no longer be sent. A person not on the rung returns cleared: 0. clear_accepted_connection and clear_follow_up cover their rung and can also list it.', z.object({
    rung: z.enum(CLEARABLE), personId: z.string().min(1), campaignId: z.string().optional(),
  }), clearTodayItem);
  registerTool(server, deps, 'snooze_person', 'Hide a person from Today for 1 to 30 days. Changes no target status and sends nothing; snoozing again replaces the date.', z.object({
    personId: z.string().min(1), days: z.number().int().min(1).max(30),
  }), snoozePersonTool);
  registerTool(server, deps, 'unsnooze_person', 'End a snooze early so the person returns to Today. Sends nothing.', z.object({ personId: z.string().min(1) }), unsnoozePersonTool);
}
