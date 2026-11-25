import type {
  CheckAcceptedResult, CheckInboxResult, CheckRepliesResult, ReadAndDraftResult, DraftCheck, ReviewResult, SendResult, VariantDraftResult,
} from '../shared/api-contract.js';

export type { CheckAcceptedResult, CheckInboxResult, CheckRepliesResult, ReadAndDraftResult, DraftCheck, ReviewResult, SendResult, VariantDraftResult };

export interface DashboardActions {
  readAndDraft(personId: string): Promise<ReadAndDraftResult>;
  checkDraft(personId: string, text: string): DraftCheck;
  /** `variantId` (id or code) attributes the message to a variant, so its send counts toward that variant's stats. */
  review(personId: string, text: string, variantId?: string): Promise<ReviewResult>;
  send(input: { approvalId: string; personId: string; textHash: string }): Promise<SendResult>;
  checkReplies(personId: string): Promise<CheckRepliesResult>;
  checkAccepted(input: { personId?: string }): Promise<CheckAcceptedResult>;
  checkInbox(): Promise<CheckInboxResult>;
  /** Fill a first_message variant (id or code) for this person. No browser, no approval: the owner reviews it like any draft. */
  variantDraft(personId: string, variantRef: string, campaignId?: string): Promise<VariantDraftResult>;
  /**
   * variantDraft, then Claude reworks the filled text for this person. No browser, no approval, nothing stored.
   * A non-blank `text` (what the owner has in the editor) is reworked instead of the freshly filled template, and
   * `unfilled` is what that text still leaves open; otherwise `unfilled` is the template's.
   */
  personalize(personId: string, variantRef: string, text?: string, campaignId?: string): Promise<VariantDraftResult>;
}
