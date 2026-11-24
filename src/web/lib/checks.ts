import type { CheckAcceptedResult, CheckInboxResult, CheckRepliesResult } from '../../shared/api-contract.js';

export function summarizeAccepted(r: CheckAcceptedResult): string {
  if (r.newlyConnected === 0 && r.stillPending === 0 && r.notChecked === 0) return 'Nothing pending to check';
  const parts = [`${r.newlyConnected} accepted`, `${r.stillPending} still pending`];
  if (r.notChecked > 0) parts.push(`${r.notChecked} not checked`);
  return parts.join(', ');
}

export function summarizeReplies(r: CheckRepliesResult): string {
  return r.newReply ? 'New reply saved' : 'No new replies';
}

export function summarizeInbox(r: CheckInboxResult): string {
  const n = r.newReplies.length;
  const replies = n === 0 ? 'No new replies' : n === 1 ? '1 new reply' : `${n} new replies`;
  const c = r.confirmedSends?.length ?? 0;
  if (c === 0) return replies;
  return `${replies}, confirmed ${c} earlier ${c === 1 ? 'send' : 'sends'}`;
}
