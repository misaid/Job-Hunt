import type {
  CheckAcceptedResult, CheckInboxResult, CheckRepliesResult, ReadAndDraftResult, DraftCheck, ReviewResult, SendResult,
} from '../shared/api-contract.js';

export type { CheckAcceptedResult, CheckInboxResult, CheckRepliesResult, ReadAndDraftResult, DraftCheck, ReviewResult, SendResult };

export interface DashboardActions {
  readAndDraft(personId: string): Promise<ReadAndDraftResult>;
  checkDraft(personId: string, text: string): DraftCheck;
  review(personId: string, text: string): Promise<ReviewResult>;
  send(input: { approvalId: string; personId: string; textHash: string }): Promise<SendResult>;
  checkReplies(personId: string): Promise<CheckRepliesResult>;
  checkAccepted(input: { personId?: string }): Promise<CheckAcceptedResult>;
  checkInbox(): Promise<CheckInboxResult>;
}
