import { todayRungs, unsentPreparedDraft } from './analytics.js';
import type { StateDoc } from '../store/state.js';
import type { Interaction, TargetStatus } from '../types.js';
import type { ClearableRung } from '../shared/analytics-contract.js';

export type { ClearableRung } from '../shared/analytics-contract.js';

export interface ClearStore {
  raw(): StateDoc;
  getTarget(campaignId: string, personId: string): { status: TargetStatus } | undefined;
  /** Cancels a pending approval so it can no longer be sent. */
  cancelApproval(id: string): unknown;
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
  /** Approval ids canceled because their unsent draft was cleared. Absent when none were. */
  canceledApprovals?: string[];
}

/**
 * Clears a rung so it stops asking for work you have already decided about.
 *
 * `accepted_not_messaged` moves the target to `not_reached_out`; `replied_awaiting`
 * moves it to `messaged`. `drafted_unsent` gets a `draft_cleared` interaction
 * instead, because a draft is derived from prepared events and may have no
 * approval left to edit, and any still-pending approval for that person is canceled so the
 * dismissed draft can never be sent. `followups_due` gets a `followup_cleared` interaction,
 * since a follow-up is purely derived and there is no status to move. No path
 * writes a `message_sent`, so the funnel and pacing stay honest about what
 * actually went out.
 *
 * Pass `only` to clear a single row (one person, and one campaign when the
 * row has one) instead of every row currently on the rung.
 */
/**
 * Dismissing a draft must also kill its approval: the marker alone would leave a pending,
 * still-sendable approval behind. Used (sent or in flight) and already-canceled ones are left alone.
 */
function dismissDraft(store: ClearStore, personId: string, campaignId: string | undefined, canceledApprovals: string[]): void {
  for (const approval of store.raw().approvals) {
    if (approval.payload.personId !== personId || approval.usedAt !== undefined || approval.canceledAt !== undefined) continue;
    if (approval.settledAt !== undefined) continue;
    store.cancelApproval(approval.id);
    canceledApprovals.push(approval.id);
  }
  store.appendInteraction({
    type: 'draft_cleared',
    personId,
    ...(campaignId === undefined ? {} : { campaignId }),
  });
}

export function clearRung(store: ClearStore, rung: ClearableRung, now: Date, only?: { personId: string; campaignId?: string }): ClearResult {
  const all = todayRungs(store.raw(), now).groups.find((group) => group.rung === rung)?.entries ?? [];
  const entries = only === undefined
    ? all
    : all.filter((entry) => entry.personId === only.personId && (only.campaignId === undefined || entry.campaignId === only.campaignId));
  let cleared = 0;
  let skipped = 0;
  const canceledApprovals: string[] = [];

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
      dismissDraft(store, personId, entry.campaignId, canceledApprovals);
      cleared += 1;
      continue;
    }

    if (rung === 'accepted_not_messaged') {
      // Deciding not to message them also retires any draft already saved for them; otherwise they
      // come straight back on the "Drafts ready" rung.
      if (unsentPreparedDraft(store.raw().interactions.filter((interaction) => interaction.personId === personId)) !== undefined) {
        dismissDraft(store, personId, entry.campaignId, canceledApprovals);
      }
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

  return canceledApprovals.length > 0 ? { cleared, skipped, canceledApprovals } : { cleared, skipped };
}
