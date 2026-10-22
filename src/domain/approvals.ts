import { AppError } from '../errors.js';
import { APPROVAL_TTL_MS } from '../config.js';
import type { Store } from '../store/repository.js';
import type { Approval, ApprovalPayload } from '../types.js';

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

export function consumeApproval(store: Store, id: string, now: Date): Approval {
  // Validate and mark used in one locked section: two processes must not both
  // believe they consumed the same approval.
  return store.update(() => {
    const approval = store.getApproval(id);
    if (approval.usedAt) {
      throw new AppError('APPROVAL_USED', `Approval ${id} was already used at ${approval.usedAt}.`, 'Nothing was sent again. Prepare a new approval if you intend another action.', { approvalId: id });
    }
    if (now.getTime() >= new Date(approval.expiresAt).getTime()) {
      throw new AppError('APPROVAL_EXPIRED', `Approval ${id} expired at ${approval.expiresAt}.`, 'Prepare the action again so the user can approve the current wording.', { approvalId: id });
    }
    approval.usedAt = now.toISOString();
    return approval;
  });
}
