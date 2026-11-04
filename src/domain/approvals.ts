import { AppError } from '../errors.js';
import { APPROVAL_TTL_MS } from '../config.js';
import type { Store } from '../store/repository.js';
import type { Approval, ApprovalPayload } from '../types.js';
import { messageProblems } from './validation.js';

export { APPROVAL_TTL_MS };

export interface PrepareApprovalInput {
  kind: 'invite' | 'message';
  payload: ApprovalPayload;
  preview: string;
  ttlMs?: number;
}

export function prepareApproval(store: Store, input: PrepareApprovalInput, now: Date): Approval {
  if (!input.preview.trim()) {
    throw new AppError('INVALID_INPUT', 'approval preview is required', 'Provide the text the user must see before sending.');
  }
  return store.createApproval({ ...input, ttlMs: input.ttlMs ?? APPROVAL_TTL_MS });
}

/**
 * Message approvals consumed in this process whose browser call has not finished. A consumed send
 * records its `message_sent` only after the browser returns, so without this two approvals with the
 * same text could both pass the duplicate check during each other's pacing delay. Only the active
 * instance has a browser, so every send runs in this process.
 */
const claimedMessages = new Map<string, { personId: string; text: string }>();

/** End a message claim once its outcome is recorded (or it is known not sent). Idempotent. */
export function releaseMessageClaim(id: string): void {
  claimedMessages.delete(id);
}

export function consumeApproval(store: Store, id: string, now: Date): Approval {
  // Validate and mark used in one locked section: two processes must not both
  // believe they consumed the same approval.
  return store.update(() => {
    const approval = store.getApproval(id);
    if (approval.usedAt) {
      throw new AppError('APPROVAL_USED', `Approval ${id} was already used at ${approval.usedAt}.`, 'Nothing was sent again. Prepare a new approval if you intend another action.', { approvalId: id });
    }
    // A cancel can land during the pacing delay, after the caller's own canceled check.
    if (approval.canceledAt) {
      throw new AppError('APPROVAL_CANCELED', `Approval ${id} was canceled at ${approval.canceledAt}.`, 'Nothing was sent. Prepare a new approval if you change your mind.', { approvalId: id });
    }
    if (now.getTime() >= new Date(approval.expiresAt).getTime()) {
      throw new AppError('APPROVAL_EXPIRED', `Approval ${id} expired at ${approval.expiresAt}.`, 'Prepare the action again so the user can approve the current wording.', { approvalId: id });
    }
    const text = approval.kind === 'message' ? approval.payload.text : undefined;
    if (text !== undefined) {
      const personId = approval.payload.personId;
      const priorMessages = [
        ...store.messagesTo(personId).map((i) => i.text ?? ''),
        ...[...claimedMessages.entries()].filter(([cid, c]) => cid !== id && c.personId === personId).map(([, c]) => c.text),
      ];
      const duplicate = messageProblems({ text, personId, settings: store.getSettings(), priorMessages })
        .find((p) => p.code === 'DUPLICATE');
      if (duplicate) throw duplicate.error;
    }
    approval.usedAt = now.toISOString();
    approval.sendStartedAt = approval.usedAt;
    if (text !== undefined) claimedMessages.set(id, { personId: approval.payload.personId, text });
    return approval;
  });
}
