import { createHash } from 'node:crypto';
import type { Deps } from '../deps.js';
import { AppError, type ErrorCode } from '../errors.js';
import type { BrowserMutex } from '../runtime/browser-mutex.js';
import { loadPrompts } from '../prompts/store.js';
import { assertHumanized } from '../humanize/gate.js';
import { hashText } from '../humanize/ledger.js';
import { humanizeDraft } from '../humanize/pass.js';
import { draftReply, personalizeVariant, runClaudeCli, type ClaudeRunner } from '../agent/claude-draft.js';
import { checkAcceptedConnections, checkInbox, checkReplies, getOutreachContext } from '../tools/discovery.js';
import { prepareMessage, sendMessage } from '../tools/actions.js';
import { personMediaKey } from '../media/paths.js';
import type { Approval, Campaign, ThreadMessage } from '../types.js';
import { charCount, messageProblems } from '../domain/validation.js';
import { fillVariantTemplate, leftoverTokens } from '../domain/variant-fill.js';
import { resolveVariantId } from '../domain/variants.js';
import { assertPacing, assertQuietHours } from '../domain/pacing.js';
import type {
  CheckAcceptedResult, CheckInboxResult, CheckRepliesResult, DashboardActions, DraftCheck, ReadAndDraftResult, ReviewResult, SendResult, VariantDraftResult,
} from './actions.js';

/** sha256 hex of the NFC-normalized text. */
export const textHash = (text: string): string =>
  createHash('sha256').update(text.normalize('NFC'), 'utf8').digest('hex');

/** The most profiles one dashboard-started accepted check visits in a single browser hold. */
export const DASHBOARD_ACCEPTED_CHECK_LIMIT = 10;

export function createDashboardActions(
  deps: Deps,
  opts: { runClaude?: ClaudeRunner; mutex: BrowserMutex; setBusy?: (busy: boolean) => void },
): DashboardActions {
  const inFlight = new Set<string>();
  /** Approval ids with a send running, and the person each one is for. */
  const sending = new Map<string, string>();
  /** Approvals this dashboard's review() created, per person. Never includes an AI client's. */
  const owned = new Map<string, Set<string>>();
  const campaignOf = new Map<string, string>();
  /**
   * Per person: the hash of the last Claude draft that failed the humanizer pass. review() refuses
   * that text unchanged; once the owner edits it, it is their own text. In memory only: a restart forgets it.
   */
  const unhumanized = new Map<string, string>();
  const own = (personId: string, approvalId: string): void => {
    const set = owned.get(personId) ?? new Set<string>();
    set.add(approvalId);
    owned.set(personId, set);
  };

  /** The campaign this person's conversation belongs to, if they are still a target of it. */
  function campaignFor(personId: string): string | undefined {
    const guessed = campaignOf.get(personId)
      ?? deps.store.listInteractions({ personId }).filter((i) => i.campaignId).at(-1)?.campaignId;
    return guessed !== undefined && deps.store.getTarget(guessed, personId) ? guessed : undefined;
  }

  /** The newest campaign this person is a target of, an open one before an archived one; the default when nothing else says which. */
  function newestCampaignOf(personId: string): string | undefined {
    const rank = (campaign: Campaign) => [campaign.archivedAt === undefined ? 1 : 0, campaign.createdAt] as const;
    return deps.store.raw().targets
      .filter((t) => t.personId === personId)
      .flatMap((t) => { const c = deps.store.getCampaign(t.campaignId); return c ? [c] : []; })
      .sort((a, b) => { const [ao, at] = rank(a); const [bo, bt] = rank(b); return bo - ao || (at < bt ? 1 : at > bt ? -1 : 0); })[0]?.id;
  }

  /** Runs the humanizer pass over Claude's draft and remembers whether it passed. */
  async function humanizeGenerated(personId: string, campaignId: string | undefined, draft: string): Promise<{ text: string; humanized: boolean }> {
    const max = deps.store.getSettings().messageMaxChars;
    const out = await humanizeDraft(deps, draft, { personId, ...(campaignId ? { campaignId } : {}), max }, opts.runClaude ?? runClaudeCli);
    if (out.humanized) unhumanized.delete(personId);
    else unhumanized.set(personId, hashText(out.text));
    return out;
  }

  function checkDraft(personId: string, text: string): DraftCheck {
    const person = deps.store.getPerson(personId);
    const settings = deps.store.getSettings();
    const campaignId = campaignFor(personId);
    const problems: DraftCheck['problems'] = messageProblems({
      text, personId: person.id, settings,
      priorMessages: deps.store.messagesTo(person.id).map((i) => i.text ?? ''),
    }).map(({ code, message }) => ({ code, message }));
    for (const [code, run] of [
      ['QUIET_HOURS', () => assertQuietHours(settings, deps.now())],
      ['RATE_LIMITED', () => assertPacing('message', deps.store, settings, deps.now(), campaignId ? { campaignId } : {})],
    ] as const) {
      try { run(); } catch (err) {
        if (!(err instanceof AppError)) throw err;
        problems.push({ code, message: err.message });
      }
    }
    return { ok: problems.length === 0, problems, charCount: charCount(text), limit: settings.messageMaxChars };
  }

  async function review(personId: string, text: string, variantRef?: string): Promise<ReviewResult> {
    const person = deps.store.getPerson(personId);
    // Validate before touching any earlier approval, so a bad text never cancels a good one.
    const settings = deps.store.getSettings();
    const textProblem = messageProblems({
      text, personId: person.id, settings,
      priorMessages: deps.store.messagesTo(person.id).map((i) => i.text ?? ''),
    })[0];
    if (textProblem) throw textProblem.error;
    // Claude's own draft that failed the humanizer pass is not sendable as it is; the owner's edits are.
    if (unhumanized.get(personId) === hashText(text)) assertHumanized(deps, text);
    // An unknown variant is refused here too, before any approval is made or canceled.
    const variantId = variantRef !== undefined ? resolveVariantId(deps.store, variantRef) : undefined;
    const campaignId = campaignFor(personId);
    assertQuietHours(settings, deps.now());
    assertPacing('message', deps.store, settings, deps.now(), campaignId ? { campaignId } : {});
    // Never cancel an approval whose send is running: that text is already on its way.
    if ([...sending.values()].includes(personId)) {
      throw new AppError('IN_FLIGHT', `a send to ${person.name} is running`, 'Wait for it to finish. Nothing new was prepared.');
    }
    const check = checkDraft(personId, text);
    const cancelable = [...(owned.get(personId) ?? [])];
    const prepared = await prepareMessage(deps, { personId, ...(campaignId ? { campaignId } : {}), ...(variantId ? { variantId } : {}), text }, { skipHumanizerGate: true });
    // A send may have started while prepareMessage ran: back off, and withdraw the approval just made.
    if ([...sending.values()].includes(personId)) {
      deps.store.cancelApproval(prepared.approvalId);
      throw new AppError('IN_FLIGHT', `a send to ${person.name} is running`, 'Wait for it to finish. Nothing new was prepared.');
    }
    // Track the new approval first, so a failure below never leaves it pending and untracked.
    own(personId, prepared.approvalId);
    // Only now that the new approval exists: a failed prepare must never cancel a good earlier one.
    const now = deps.now().getTime();
    for (const id of cancelable) {
      const a = deps.store.getApproval(id);
      if (!a.usedAt && !a.canceledAt) {
        try {
          deps.store.cancelApproval(id);
        } catch (err) {
          // Used elsewhere since we looked (another process): nothing left to cancel.
          if (!(err instanceof AppError && err.code === 'APPROVAL_USED')) throw err;
        }
      }
      owned.get(personId)?.delete(id);
    }
    const stored = deps.store.getApproval(prepared.approvalId);
    const storedText = stored.payload.text ?? text;
    const media = deps.store.getMedia('person', personMediaKey(person.profileSlug)) !== undefined;
    return {
      approvalId: stored.id,
      text: storedText,
      textHash: textHash(storedText),
      recipient: { personId: person.id, name: person.name, profileUrl: person.profileUrl, mediaKey: media ? personMediaKey(person.profileSlug) : null },
      checks: [
        'No [ ] < > { } characters or look-alikes',
        'No unfilled placeholders',
        `Under ${check.limit} characters (${check.charCount})`,
        'Not a repeat of an earlier message',
        'Outside quiet hours and within sending limits',
        `Recipient: ${person.name}`,
      ],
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
        prompts: loadPrompts(deps.config.dataDir),
      }, opts.runClaude ?? runClaudeCli, {
        usage: { dataDir: deps.config.dataDir, purpose: 'reply_draft', personId, ...(campaignId ? { campaignId } : {}) },
      });

      const final = await humanizeGenerated(personId, campaignId, out.draft);
      deps.store.setThreadSentiment(personId, out.sentiment);
      if (campaignId) campaignOf.set(personId, campaignId);
      // No approval here: review() is the dashboard's only approval creator. Quiet hours, pacing or a
      // duplicate show up as problems in `check` instead of throwing away the draft just made.
      return { messages, sentiment: out.sentiment, draft: final.text, check: checkDraft(personId, final.text), humanized: final.humanized };
    } finally {
      inFlight.delete(personId);
    }
  }

  /**
   * Refuses unless this approval is a message to exactly `personId` with exactly the reviewed text.
   * Run before anything else, and again by sendMessage on the snapshot it actually sends.
   */
  function assertSendable(approval: Approval, input: { personId: string; textHash: string }): void {
    if (approval.kind !== 'message' || typeof approval.payload.text !== 'string') {
      throw new AppError('INVALID_INPUT', 'this approval is not a message', 'Review the message again in the dashboard. Nothing was sent.');
    }
    const remedy = 'Review the message again in the dashboard. Nothing was sent.';
    if (approval.payload.personId !== input.personId) {
      throw new AppError('RECIPIENT_MISMATCH', 'this approval is for a different person than the one on screen', remedy);
    }
    const person = deps.store.getPerson(approval.payload.personId);
    if (approval.payload.profileSlug !== person.profileSlug) {
      throw new AppError('RECIPIENT_MISMATCH', `this approval no longer points at ${person.name}'s profile`, remedy);
    }
    if (textHash(approval.payload.text) !== input.textHash) {
      throw new AppError('REVIEW_STALE', 'the approved text is not the text you reviewed', remedy);
    }
  }

  async function send(input: { approvalId: string; personId: string; textHash: string }): Promise<SendResult> {
    const approval = deps.store.getApproval(input.approvalId);
    assertSendable(approval, input);
    if (sending.has(approval.id)) {
      throw new AppError('IN_FLIGHT', 'this message is already being sent', 'Wait for it to finish. Do not send it again.');
    }
    sending.set(approval.id, approval.payload.personId);
    try {
      opts.setBusy?.(true);
      try {
        await opts.mutex.run('sendMessage', () => sendMessage(deps, { approvalId: approval.id }, {
          verify: (snapshot) => assertSendable(snapshot, input),
        }));
      } finally {
        opts.setBusy?.(false);
        // Sent, ambiguous or refused after consuming: this approval can never be sent again.
        const used = deps.store.listApprovals().find((a) => a.id === approval.id)?.usedAt;
        if (used) owned.get(approval.payload.personId)?.delete(approval.id);
      }
      const sent = deps.store.listInteractions({ personId: approval.payload.personId, type: 'message_sent' })
        .find((i) => i.approvalId === approval.id && i.outcome === 'ok');
      if (!sent) {
        throw new AppError('AMBIGUOUS_WRITE', 'the message could not be confirmed', 'Check the LinkedIn thread manually. Do not retry this approval.', { personId: approval.payload.personId });
      }
      return { status: 'sent', interactionAt: sent.at };
    } finally {
      sending.delete(approval.id);
    }
  }

  /** Runs `run` under an in-flight key, so a second identical request fails instead of queueing a duplicate. */
  async function guarded<T>(key: string, what: string, run: () => Promise<T>): Promise<T> {
    if (inFlight.has(key)) {
      throw new AppError('IN_FLIGHT', `${what} is already running`, 'Wait for it to finish. Nothing new was started.');
    }
    inFlight.add(key);
    try {
      return await run();
    } finally {
      inFlight.delete(key);
    }
  }

  function checkRepliesFor(personId: string): Promise<CheckRepliesResult> {
    return guarded(`replies:${personId}`, 'a reply check for this person', async () => {
      // Rejects a non-connected person before the browser opens; saves the thread and logs a new reply.
      const read = await opts.mutex.run('checkReplies', () => checkReplies(deps, { personId }));
      const failure = read.failed[0];
      if (failure) {
        throw new AppError(failure.code as ErrorCode, failure.message, 'Open the conversation on LinkedIn yourself, or try again. Nothing was sent.');
      }
      const found = read.threads[0] as { messages: ThreadMessage[]; replyLogged: boolean; sync?: CheckRepliesResult['sync'] } | undefined;
      if (!found) {
        throw new AppError('SELECTOR_FAILED', 'the thread could not be read', 'Try again. Nothing was sent.');
      }
      // The sync summary (kept, or `refused` by a guarded store) goes through as it is: without it the dashboard can only say it could not sync.
      return { newReply: found.replyLogged, messageCount: found.messages.length, ...(found.sync !== undefined ? { sync: found.sync } : {}) };
    });
  }

  function checkAcceptedFor(input: { personId?: string }): Promise<CheckAcceptedResult> {
    return guarded(`accepted:${input.personId ?? 'all'}`, 'an accepted-connections check', async () => {
      const out = await opts.mutex.run('checkAccepted', () => checkAcceptedConnections(deps, {
        limit: DASHBOARD_ACCEPTED_CHECK_LIMIT,
        ...(input.personId !== undefined ? { personId: input.personId } : {}),
      }));
      return { newlyConnected: out.newlyConnected.length, stillPending: out.stillPending.length, notChecked: out.notChecked };
    });
  }

  function checkInboxNow(): Promise<CheckInboxResult> {
    return guarded('inbox', 'an inbox check', async () => {
      const out = await opts.mutex.run('checkInbox', () => checkInbox(deps, {}));
      return {
        checked: out.checked,
        newReplies: out.newReplies.map((r) => ({ personId: r.personId, name: r.name })),
        ambiguous: out.ambiguous,
        confirmedSends: out.confirmedSends,
        stillUnconfirmed: out.stillUnconfirmed,
      };
    });
  }

  /** Resolves a first-message variant and fills it for this person. Reads the store only. */
  function fillFor(personId: string, variantRef: string, named?: string) {
    const person = deps.store.getPerson(personId);
    const variantId = resolveVariantId(deps.store, variantRef);
    const variant = deps.store.listVariants().find((v) => v.id === variantId);
    if (!variant) throw new AppError('NOT_FOUND', `No variant with id or code ${variantRef}`, 'Call list_variants for valid codes.');
    if (variant.stage !== 'first_message') {
      throw new AppError(
        'INVALID_INPUT',
        `${variant.code} is a ${variant.stage.replace('_', ' ')} variant, not a first message`,
        'Pick a first-message variant, whose code starts with M.',
      );
    }
    // The campaign the owner is looking at wins when this person is still its target: a connection with no history
    // in two campaigns cannot be guessed from past interactions, and the role and company would stay unfilled.
    const picked = named !== undefined && deps.store.getTarget(named, personId) ? named : undefined;
    if (picked) campaignOf.set(personId, picked);
    const campaignId = picked ?? campaignFor(personId) ?? newestCampaignOf(personId);
    const campaign = campaignId ? deps.store.getCampaign(campaignId) : undefined;
    const { text, unfilled } = fillVariantTemplate(variant.template, {
      personName: person.name,
      company: campaign ? campaign.company : person.company,
      roleTitle: campaign ? campaign.roleTitle : null,
    });
    return { person, campaign, campaignId, variant, text, unfilled };
  }

  async function variantDraft(personId: string, variantRef: string, campaignId?: string): Promise<VariantDraftResult> {
    const { variant, text, unfilled } = fillFor(personId, variantRef, campaignId);
    return { text, check: checkDraft(personId, text), variantId: variant.id, code: variant.code, unfilled };
  }

  /** The filled variant, reworked by Claude. Uses no browser and writes nothing: the owner reviews the text like any draft. */
  function personalize(personId: string, variantRef: string, ownerText?: string, campaignHint?: string): Promise<VariantDraftResult> {
    return guarded(`personalize:${personId}`, 'a personalize for this person', async () => {
      const fill = fillFor(personId, variantRef, campaignHint);
      const { person, campaign, campaignId, variant } = fill;
      // The owner's own text (hand-filled tokens, edits) is what gets personalized; the template stays as context.
      const own = ownerText !== undefined && ownerText.trim() !== '';
      const filled = own ? ownerText : fill.text;
      const unfilled = own ? leftoverTokens(ownerText) : fill.unfilled;
      const ctx = await getOutreachContext(deps, { personId, ...(campaignId ? { campaignId } : {}) });
      const text = await personalizeVariant({
        person: { name: person.name, headline: person.headline, company: person.company },
        campaign: campaign
          ? { company: campaign.company, roleTitle: campaign.roleTitle, jobDescription: campaign.jobDescription }
          : null,
        profile: ctx.profile,
        template: variant.template,
        filled,
        limits: { messageMaxChars: ctx.limits.messageMaxChars },
        prompts: loadPrompts(deps.config.dataDir),
      }, opts.runClaude ?? runClaudeCli, {
        usage: { dataDir: deps.config.dataDir, purpose: 'personalize', personId, ...(campaignId ? { campaignId } : {}) },
      });
      const final = await humanizeGenerated(personId, campaignId, text);
      return { text: final.text, check: checkDraft(personId, final.text), variantId: variant.id, code: variant.code, unfilled, humanized: final.humanized };
    });
  }

  return {
    readAndDraft,
    checkDraft,
    review,
    send,
    checkReplies: checkRepliesFor,
    checkAccepted: checkAcceptedFor,
    checkInbox: checkInboxNow,
    variantDraft,
    personalize,
  };
}


