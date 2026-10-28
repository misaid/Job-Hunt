import { createHash } from 'node:crypto';
import type { Deps } from '../deps.js';
import { AppError, type ErrorCode } from '../errors.js';
import type { BrowserMutex } from '../runtime/browser-mutex.js';
import { draftReply, runClaudeCli, type ClaudeRunner } from '../agent/claude-draft.js';
import { checkReplies, getOutreachContext } from '../tools/discovery.js';
import { prepareMessage } from '../tools/actions.js';
import { personMediaKey } from '../media/paths.js';
import type { ThreadMessage } from '../types.js';
import { charCount, messageProblems } from '../domain/validation.js';
import { assertPacing, assertQuietHours } from '../domain/pacing.js';
import type { DashboardActions, DraftCheck, ReadAndDraftResult, ReviewResult } from './actions.js';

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
  /** Approvals this dashboard created, per person. Never includes an AI client's. */
  const owned = new Map<string, Set<string>>();
  const campaignOf = new Map<string, string>();
  const own = (personId: string, approvalId: string): void => {
    const set = owned.get(personId) ?? new Set<string>();
    set.add(approvalId);
    owned.set(personId, set);
  };

  function checkDraft(personId: string, text: string): DraftCheck {
    const person = deps.store.getPerson(personId);
    const settings = deps.store.getSettings();
    const problems: DraftCheck['problems'] = messageProblems({
      text, personId: person.id, settings,
      priorMessages: deps.store.messagesTo(person.id).map((i) => i.text ?? ''),
    }).map(({ code, message }) => ({ code, message }));
    for (const [code, run] of [
      ['QUIET_HOURS', () => assertQuietHours(settings, deps.now())],
      ['RATE_LIMITED', () => assertPacing('message', deps.store, settings, deps.now())],
    ] as const) {
      try { run(); } catch (err) {
        if (!(err instanceof AppError)) throw err;
        problems.push({ code, message: err.message });
      }
    }
    return { ok: problems.length === 0, problems, charCount: charCount(text), limit: settings.messageMaxChars };
  }

  async function review(personId: string, text: string): Promise<ReviewResult> {
    const person = deps.store.getPerson(personId);
    // Validate before touching any earlier approval, so a bad text never cancels a good one.
    const settings = deps.store.getSettings();
    const textProblem = messageProblems({
      text, personId: person.id, settings,
      priorMessages: deps.store.messagesTo(person.id).map((i) => i.text ?? ''),
    })[0];
    if (textProblem) throw textProblem.error;
    assertQuietHours(settings, deps.now());
    assertPacing('message', deps.store, settings, deps.now());
    const check = checkDraft(personId, text);
    const cancelable = [...(owned.get(personId) ?? [])];
    const now = deps.now().getTime();
    for (const id of cancelable) {
      const a = deps.store.getApproval(id);
      if (!a.usedAt && !a.canceledAt && new Date(a.expiresAt).getTime() > now) deps.store.cancelApproval(id);
    }
    owned.delete(personId);
    const campaignId = campaignOf.get(personId)
      ?? deps.store.listInteractions({ personId }).filter((i) => i.campaignId).at(-1)?.campaignId;
    const prepared = await prepareMessage(deps, { personId, ...(campaignId ? { campaignId } : {}), text });
    own(personId, prepared.approvalId);
    const stored = deps.store.getApproval(prepared.approvalId);
    const storedText = stored.payload.text ?? text;
    const media = deps.store.getMedia('person', personMediaKey(person.profileSlug)) !== undefined;
    return {
      approvalId: stored.id,
      text: storedText,
      textHash: textHash(storedText),
      recipient: { personId: person.id, name: person.name, profileUrl: person.profileUrl, mediaKey: media ? personMediaKey(person.profileSlug) : null },
      checks: [
        'No [ ] < > { } characters',
        'No unfilled placeholders',
        `Under ${check.limit} characters (${check.charCount})`,
        'Not a repeat of an earlier message',
        'Outside quiet hours and within sending limits',
        `Recipient: ${person.name}`,
      ],
      expiresAt: stored.expiresAt,
    };
  }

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
      own(personId, prepared.approvalId);
      if (campaignId) campaignOf.set(personId, campaignId);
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
    checkDraft,
    review,
    send: async () => NOT_YET(),
  };
}


