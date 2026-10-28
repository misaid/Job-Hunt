import { createHash } from 'node:crypto';
import type { Deps } from '../deps.js';
import { AppError, type ErrorCode } from '../errors.js';
import type { BrowserMutex } from '../runtime/browser-mutex.js';
import { draftReply, runClaudeCli, type ClaudeRunner } from '../agent/claude-draft.js';
import { checkReplies, getOutreachContext } from '../tools/discovery.js';
import { prepareMessage } from '../tools/actions.js';
import type { ThreadMessage } from '../types.js';
import type { DashboardActions, ReadAndDraftResult } from './actions.js';

/** sha256 hex of the NFC-normalized text. */
export const textHash = (text: string): string =>
  createHash('sha256').update(text.normalize('NFC'), 'utf8').digest('hex');

const NOT_YET = (): never => {
  throw new AppError('INVALID_INPUT', 'not available yet', 'This action is not implemented yet.');
};

export function createDashboardActions(
  deps: Deps,
  opts: { runClaude?: ClaudeRunner; mutex: BrowserMutex },
): DashboardActions {
  const inFlight = new Set<string>();

  async function readAndDraft(personId: string): Promise<ReadAndDraftResult> {
    if (inFlight.has(personId)) {
      throw new AppError('IN_FLIGHT', 'a read and draft is already running for this person', 'Wait for it to finish. Nothing new was started.');
    }
    inFlight.add(personId);
    try {
      // Rejects a non-connected person before the browser opens; saves the thread it reads.
      const read = await opts.mutex.run('readThread', () => checkReplies(deps, { personId }));
      const failure = read.failed[0];
      if (failure) {
        throw new AppError(failure.code as ErrorCode, failure.message, 'Open the conversation on LinkedIn yourself, or try again. Nothing was sent.');
      }
      const found = read.threads[0] as { campaignId: string | null; messages: ThreadMessage[] } | undefined;
      if (!found) {
        throw new AppError('SELECTOR_FAILED', 'the thread could not be read', 'Try again. Nothing was sent.');
      }
      const messages = found.messages;
      const remedy = 'Write the reply yourself in the dashboard once there is something to answer. Nothing was sent.';
      if (messages.length === 0) throw new AppError('DRAFT_UNAVAILABLE', 'the thread came back empty', remedy);
      const person = deps.store.getPerson(personId);
      if (!messages.some((m) => m.direction === 'in')) {
        throw new AppError('DRAFT_UNAVAILABLE', `there is no reply from ${person.name} to answer yet`, remedy);
      }

      const campaignId = found.campaignId ?? undefined;
      const ctx = await getOutreachContext(deps, { personId, ...(campaignId ? { campaignId } : {}) });
      const out = await draftReply({
        person: { name: person.name, headline: person.headline, company: person.company },
        campaign: ctx.campaign
          ? { company: ctx.campaign.company, roleTitle: ctx.campaign.roleTitle, jobDescription: ctx.campaign.jobDescription }
          : null,
        profile: ctx.profile,
        conversation: { messages, sentiment: ctx.conversation?.sentiment ?? null },
        limits: { messageMaxChars: ctx.limits.messageMaxChars },
      }, opts.runClaude ?? runClaudeCli);

      deps.store.setThreadSentiment(personId, out.sentiment);
      const prepared = await prepareMessage(deps, { personId, ...(campaignId ? { campaignId } : {}), text: out.draft });
      return {
        messages,
        sentiment: out.sentiment,
        draft: out.draft,
        approvalId: prepared.approvalId,
        textHash: textHash(out.draft),
        expiresAt: prepared.expiresAt,
      };
    } finally {
      inFlight.delete(personId);
    }
  }

  return {
    readAndDraft,
    checkDraft: NOT_YET,
    review: async () => NOT_YET(),
    send: async () => NOT_YET(),
  };
}


