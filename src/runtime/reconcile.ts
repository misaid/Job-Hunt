import type { Deps } from '../deps.js';
import { AppError } from '../errors.js';
import { actionLogPath, appendActionLog } from '../tools/log.js';

export interface InterruptedSend {
  approvalId: string;
  kind: 'invite' | 'message';
  personId: string;
  campaignId?: string;
  startedAt: string;
}

/**
 * A send writes `sendStartedAt` in the same locked update that consumes its approval, then the browser
 * acts, then the outcome is recorded. If the process ended in between, the approval is consumed but no
 * outcome exists: the click may or may not have landed. Nothing can tell which, so turn it into the same
 * "unconfirmed" record a thrown adapter error produces. It then counts toward the caps, blocks a duplicate
 * invite or message, shows the target as unknown, and tells the owner to check LinkedIn.
 *
 * Only the instance that holds the lock sends, so run this once that lock is held: nobody else can be
 * mid-send. Approvals from before `sendStartedAt` existed are left alone.
 */
export function reconcileInterruptedSends(deps: Pick<Deps, 'store' | 'config' | 'now'>): InterruptedSend[] {
  const interrupted: InterruptedSend[] = [];
  for (const approval of deps.store.listApprovals()) {
    if (approval.sendStartedAt === undefined || approval.settledAt !== undefined) continue;
    const { personId, campaignId } = approval.payload;
    const outcomeType = approval.kind === 'invite' ? 'invite_sent' : 'message_sent';
    const recorded = deps.store.listInteractions({ personId, type: outcomeType }).find((i) => i.approvalId === approval.id);
    if (recorded) {
      // The outcome was written but the process ended before the approval was marked: just close it.
      deps.store.settleApproval(approval.id, recorded.outcome === 'ok' ? 'sent' : 'unconfirmed');
      continue;
    }
    const text = approval.kind === 'message' ? approval.payload.text : undefined;
    deps.store.appendInteraction({
      type: outcomeType,
      personId,
      approvalId: approval.id,
      outcome: 'error',
      error: 'unconfirmed',
      ...(text ? { text } : {}),
      ...(campaignId ? { campaignId } : {}),
    });
    deps.store.settleApproval(approval.id, 'unconfirmed');
    if (campaignId) {
      try {
        deps.store.updateTargetStatus(campaignId, personId, 'unknown');
      } catch (err) {
        if (!(err instanceof AppError && err.code === 'NOT_FOUND')) throw err;
      }
    }
    try {
      appendActionLog(actionLogPath(deps.config), {
        at: deps.now().toISOString(),
        tool: approval.kind === 'invite' ? 'send_connection_request' : 'send_message',
        outcome: 'error',
        code: 'AMBIGUOUS_WRITE',
        personId,
        approvalId: approval.id,
        ...(campaignId ? { campaignId } : {}),
        detail: 'interrupted: the process ended after the approval was consumed and before the outcome was recorded',
      });
    } catch {
      // The interaction above is the record; a log failure must not stop startup.
    }
    interrupted.push({ approvalId: approval.id, kind: approval.kind, personId, ...(campaignId ? { campaignId } : {}), startedAt: approval.sendStartedAt });
  }
  return interrupted;
}
