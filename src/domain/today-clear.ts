import { todayRungs } from './analytics.js';
import type { StateDoc } from '../store/state.js';
import type { Interaction, TargetStatus } from '../types.js';
import type { ClearableRung } from '../shared/analytics-contract.js';

export type { ClearableRung } from '../shared/analytics-contract.js';

export interface ClearStore {
  raw(): StateDoc;
  getTarget(campaignId: string, personId: string): { status: TargetStatus } | undefined;
  updateTargetStatus(campaignId: string, personId: string, status: TargetStatus): unknown;
  appendInteraction(input: {
    type: Interaction['type'];
    personId?: string;
    campaignId?: string;
    text?: string;
    until?: string;
    at?: Date;
  }): unknown;
}

export interface ClearResult {
  /** Rows resolved — target statuses changed, or drafts marked cleared. */
  cleared: number;
  /** Rows that had no target to change (a reply logged outside a campaign). */
  skipped: number;
}

/**
 * Clears a rung so it stops asking for work you have already decided about.
 *
 * `accepted_not_messaged` moves the target to `not_reached_out`; `replied_awaiting`
 * moves it to `messaged`. `drafted_unsent` gets a `draft_cleared` interaction
 * instead, because a draft is derived from prepared events and may have no
 * approval left to edit. `followups_due` gets a `followup_cleared` interaction,
 * since a follow-up is purely derived and there is no status to move. No path
 * writes a `message_sent`, so the funnel and pacing stay honest about what
 * actually went out.
 *
 * Pass `only` to clear a single row (one person, and one campaign when the
 * row has one) instead of every row currently on the rung.
 */
export function clearRung(store: ClearStore, rung: ClearableRung, now: Date, only?: { personId: string; campaignId?: string }): ClearResult {
  const all = todayRungs(store.raw(), now).groups.find((group) => group.rung === rung)?.entries ?? [];
  const entries = only === undefined
    ? all
    : all.filter((entry) => entry.personId === only.personId && (only.campaignId === undefined || entry.campaignId === only.campaignId));
  let cleared = 0;
  let skipped = 0;

  for (const entry of entries) {
    if (entry.personId === undefined) continue;
    const personId = entry.personId;

    if (rung === 'followups_due') {
      if (entry.campaignId === undefined) { skipped += 1; continue; }
      store.appendInteraction({ type: 'followup_cleared', personId, campaignId: entry.campaignId });
      cleared += 1;
      continue;
    }

    if (rung === 'drafted_unsent') {
      store.appendInteraction({
        type: 'draft_cleared',
        personId,
        ...(entry.campaignId === undefined ? {} : { campaignId: entry.campaignId }),
      });
      cleared += 1;
      continue;
    }

    if (rung === 'accepted_not_messaged') {
      if (entry.campaignId === undefined) { skipped += 1; continue; }
      if (store.getTarget(entry.campaignId, personId) === undefined) { skipped += 1; continue; }
      store.updateTargetStatus(entry.campaignId, personId, 'not_reached_out');
      cleared += 1;
      continue;
    }

    // A reply is keyed to a person, not necessarily to one campaign. The
    // marker is what suppresses the rung: resetting a target to `messaged` is
    // indistinguishable from a follow-up send doing the same thing.
    store.appendInteraction({
      type: 'reply_cleared',
      personId,
      ...(entry.campaignId === undefined ? {} : { campaignId: entry.campaignId }),
    });
    const repliedTargets = store.raw().targets.filter((target) => target.personId === personId && target.status === 'replied');
    for (const target of repliedTargets) {
      store.updateTargetStatus(target.campaignId, personId, 'messaged');
    }
    cleared += 1;
  }

  return { cleared, skipped };
}
