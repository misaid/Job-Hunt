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

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/**
 * What a "Sync with LinkedIn" did, in words. A sync that did not happen (an older server without a summary, or one a scheduled
 * routine's store refused) says so rather than claiming success; one that changed nothing says it was already up to date.
 */
export function summarizeSync(r: CheckRepliesResult): string {
  const sync = r.sync;
  if (sync === undefined || sync.refused === true) return 'Could not sync with LinkedIn';
  const parts: string[] = [];
  if (sync.newMessages > 0) parts.push(count(sync.newMessages, 'new message', 'new messages'));
  if (sync.externalSends > 0) parts.push(`${sync.externalSends} sent outside the app`);
  if (sync.confirmedSends > 0) parts.push(`${count(sync.confirmedSends, 'send', 'sends')} confirmed`);
  if (sync.removed > 0) parts.push(`${sync.removed} removed`);
  // An empty mirror with nothing to report mirrored nothing: that is not an up-to-date sync.
  if (parts.length === 0) return r.messageCount === 0 ? 'No messages found on LinkedIn' : 'Already up to date';
  if (sync.gap) parts.push('earlier history not loaded');
  return `Synced: ${parts.join(', ')}`;
}
