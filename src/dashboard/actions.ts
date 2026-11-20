import type {
  CheckAcceptedResult, CheckInboxResult, CheckRepliesResult, ReadAndDraftResult, DraftCheck, ReviewResult, SendResult, VariantDraftResult,
} from '../shared/api-contract.js';

export type { CheckAcceptedResult, CheckInboxResult, CheckRepliesResult, ReadAndDraftResult, DraftCheck, ReviewResult, SendResult, VariantDraftResult };

export interface DashboardActions {
  readAndDraft(personId: string): Promise<ReadAndDraftResult>;
  checkDraft(personId: string, text: string): DraftCheck;
  review(personId: string, text: string): Promise<ReviewResult>;
  send(input: { approvalId: string; personId: string; textHash: string }): Promise<SendResult>;
  checkReplies(personId: string): Promise<CheckRepliesResult>;
  checkAccepted(input: { personId?: string }): Promise<CheckAcceptedResult>;
  checkInbox(): Promise<CheckInboxResult>;
  /** Fill a first_message variant (id or code) for this person. No browser, no approval: the owner reviews it like any draft. */
  variantDraft(personId: string, variantRef: string): Promise<VariantDraftResult>;
}
