import type { ReadAndDraftResult, DraftCheck, ReviewResult, SendResult } from '../shared/api-contract.js';

export type { ReadAndDraftResult, DraftCheck, ReviewResult, SendResult };

export interface DashboardActions {
  readAndDraft(personId: string): Promise<ReadAndDraftResult>;
  checkDraft(personId: string, text: string): DraftCheck;
  review(personId: string, text: string): Promise<ReviewResult>;
  send(input: { approvalId: string; personId: string; textHash: string }): Promise<SendResult>;
}
