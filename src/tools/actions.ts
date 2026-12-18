import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { AppError } from '../errors.js';
import { assertHumanized } from '../humanize/gate.js';
import { assertPacing, assertQuietHours, awaitDelay } from '../domain/pacing.js';
import { assertMessageValid, assertNoteValid } from '../domain/validation.js';
import { consumeApproval, prepareApproval, releaseMessageClaim } from '../domain/approvals.js';
import { followUpStatus } from '../domain/followup.js';
import { resolveVariantId } from '../domain/variants.js';
import { normaliseText } from '../domain/inbox.js';
import { actionLogPath, appendActionLogSafe } from './log.js';
import { personalizationSchema, recordDraftSnapshot, type Personalization } from '../domain/draft-context.js';
import type { Approval, ContextFact, Person, TargetStatus } from '../types.js';

/**
 * Some failures prove nothing was sent: the session is verified (and the profile
 * pre-check parsed) before any click. Treating those as "unconfirmed" would wedge
 * the person and hide the real remedy (the login sequence).
 */
function pacingOpts(campaignId: string | undefined): { campaignId?: string } {
  return campaignId ? { campaignId } : {};
}

const sendChains = new WeakMap<object, Promise<unknown>>();

/** Run `fn` as the only send in flight. Reentrant callers (a dashboard send already inside the mutex) run straight through. */
function serialized<T>(deps: Deps, label: string, fn: () => Promise<T>): Promise<T> {
  if (deps.serialize) return deps.serialize(label, fn);
  const tail = sendChains.get(deps.store) ?? Promise.resolve();
  const run = tail.then(fn, fn);
  sendChains.set(deps.store, run.catch(() => undefined));
  return run;
}

function isKnownNotSent(err: unknown): boolean {
  if (!(err instanceof AppError)) return false;
  if (err.code === 'SESSION_EXPIRED') return true;
  // The browser mutex refuses new actions while shutting down, before the wrapped call runs.
  if (err.code === 'SHUTTING_DOWN') return true;
  // The adapter raised these before any click landed: nothing was sent.
  if (err.code === 'NOTE_UNAVAILABLE' || err.code === 'INVITE_UNAVAILABLE') return true;
  // The message guards fire before the composer is filled or Send is clicked.
  if (err.code === 'FORBIDDEN_CHARACTERS') return true;
  if (err.code === 'WRONG_PROFILE' || err.code === 'WRONG_RECIPIENT' || err.code === 'STALE_THREAD') return true;
  const step = err.details.step;
  // The precheck only reads the profile page, so a failure there (including an offline extension) sent nothing.
  return (err.code === 'SELECTOR_FAILED' || err.code === 'EXTENSION_OFFLINE') && typeof step === 'string' && step.endsWith('-precheck');
}

/**
 * At prepare time the person must really be a target of the campaign, so a typo
 * or stale campaign id fails here (nothing sent, nothing consumed) rather than
 * after the LinkedIn action has already happened.
 */
function assertCampaignTarget(deps: Deps, personId: string, campaignId: string | undefined): void {
  if (campaignId === undefined) return;
  deps.store.getCampaign(campaignId);
  if (!deps.store.getTarget(campaignId, personId)) {
    const person = deps.store.getPerson(personId);
    throw new AppError(
      'INVALID_INPUT',
      `${person.name} is not a target of campaign ${campaignId}`,
      'Run search_people for this campaign first, or omit campaignId. Nothing was prepared.',
      { personId, campaignId },
    );
  }
}

/**
 * Post-send bookkeeping on the campaign target. The LinkedIn action has already
 * happened and its interaction is recorded, so a missing target (a campaign
 * that changed since the approval was prepared) is a warning, never a failure.
 */
export function settleTarget(
  deps: Deps,
  campaignId: string | undefined,
  personId: string,
  status: TargetStatus,
  variant?: string,
): string[] {
  if (campaignId === undefined) return [];
  try {
    deps.store.updateTargetStatus(campaignId, personId, status, variant);
    return [];
  } catch (err) {
    if (err instanceof AppError && err.code === 'NOT_FOUND') {
      return [`The action was recorded, but the person is not a target of campaign ${campaignId}, so no target status was updated.`];
    }
    throw err;
  }
}

/**
 * A browser exception raised after the approval was consumed leaves the outcome
 * genuinely unknown: the click may or may not have landed. Record it so the user
 * can see what happened, and never retry automatically.
 */
function recordUnconfirmedWrite(
  deps: Deps,
  args: {
    tool: string;
    interaction: 'invite_sent' | 'message_sent';
    person: Person;
    approval: Approval;
    err: unknown;
    text?: string;
    campaignId?: string;
  },
): void {
  const { person, approval, campaignId } = args;
  deps.store.appendInteraction({
    type: args.interaction,
    personId: person.id,
    approvalId: approval.id,
    outcome: 'error',
    error: 'unconfirmed',
    ...(args.text ? { text: args.text } : {}),
    ...(campaignId ? { campaignId } : {}),
  });
  deps.store.settleApproval(approval.id, 'unconfirmed');
  const warnings = settleTarget(deps, campaignId, person.id, 'unknown');
  appendActionLogSafe(actionLogPath(deps.config), {
    at: deps.now().toISOString(),
    tool: args.tool,
    outcome: 'error',
    code: args.err instanceof AppError ? args.err.code : 'AMBIGUOUS_WRITE',
    personId: person.id,
    approvalId: approval.id,
    ...(campaignId ? { campaignId } : {}),
    detail: ['the adapter threw after the approval was consumed', ...warnings].join('; '),
  });
}

/** Best-effort snapshot of the stored context a draft was prepared with; never throws. */
function snapshotFor(deps: Deps, person: Person, campaignId: string | undefined, approvalId: string, personalization: Personalization | undefined): void {
  let campaign;
  try { campaign = campaignId ? deps.store.getCampaign(campaignId) : undefined; } catch { campaign = undefined; }
  recordDraftSnapshot(deps, { person, ...(campaign ? { campaign } : {}), approvalId, ...(personalization ? { personalization } : {}) });
}

export async function prepareConnectionRequest(deps: Deps, input: { personId: string; campaignId?: string; note?: string; personalization?: Personalization }) {
  const person = deps.store.getPerson(input.personId);
  assertCampaignTarget(deps, person.id, input.campaignId);
  if (person.relationship === 'connected' || deps.store.inviteStateFor(person.id) === 'accepted') {
    throw new AppError('ALREADY_CONNECTED', 'this person is already connected as a 1st-degree connection', 'Send a message instead of a connection request.');
  }
  if (person.relationship === 'pending' || deps.store.inviteStateFor(person.id) === 'pending') {
    throw new AppError('ALREADY_PENDING', 'a connection request is already pending with this person', 'Wait for them to accept; check with check_accepted_connections.');
  }
  const settings = deps.store.getSettings();
  assertNoteValid(input.note, settings);
  if (input.note) assertHumanized(deps, input.note);
  assertQuietHours(settings, deps.now());
  assertPacing('invite', deps.store, settings, deps.now(), pacingOpts(input.campaignId));
  const preview = `Connect with ${person.name}${input.note ? `\n\nNote: ${input.note}` : ''}`;
  const approval = prepareApproval(deps.store, {
    kind: 'invite',
    payload: {
      personId: person.id,
      profileSlug: person.profileSlug,
      ...(input.campaignId ? { campaignId: input.campaignId } : {}),
      ...(input.note ? { note: input.note } : {}),
    },
    preview,
  }, deps.now());
  deps.store.appendInteraction({ type: 'invite_prepared', personId: person.id, approvalId: approval.id, ...(input.campaignId ? { campaignId: input.campaignId } : {}) });
  snapshotFor(deps, person, input.campaignId, approval.id, input.personalization);
  return {
    approvalId: approval.id,
    preview,
    charCount: [...(input.note ?? '')].length,
  };
}

export async function sendConnectionRequest(deps: Deps, input: { approvalId: string }) {
  return serialized(deps, 'sendConnectionRequest', () => sendConnectionRequestSerialized(deps, input));
}

async function sendConnectionRequestSerialized(deps: Deps, input: { approvalId: string }) {
  const approval = deps.store.getApproval(input.approvalId);
  if (approval.canceledAt) {
    throw new AppError('APPROVAL_CANCELED', `Approval ${approval.id} was canceled at ${approval.canceledAt}.`, 'Nothing was sent. Prepare a new approval if you change your mind.', { approvalId: approval.id });
  }
  if (approval.usedAt) {
    throw new AppError('APPROVAL_USED', `Approval ${approval.id} was already used at ${approval.usedAt}.`, 'Nothing was sent again. Prepare a new approval if you intend another action.', { approvalId: approval.id });
  }
  if (approval.kind !== 'invite') throw new AppError('INVALID_INPUT', 'this approval is not a connection request', 'Use send_message for message approvals.');
  const person = deps.store.getPerson(approval.payload.personId);
  if (person.relationship === 'connected') throw new AppError('ALREADY_CONNECTED', 'this person is already connected', 'No request was sent.');
  if (person.relationship === 'pending') throw new AppError('ALREADY_PENDING', 'a request is already pending', 'No request was sent.');
  const campaignOpts = pacingOpts(approval.payload.campaignId);
  // The same note rules as at prepare time: an approval can be older than a settings change.
  assertNoteValid(approval.payload.note, deps.store.getSettings());
  assertQuietHours(deps.store.getSettings(), deps.now());
  assertPacing('invite', deps.store, deps.store.getSettings(), deps.now(), campaignOpts);
  await awaitDelay(deps.store.getSettings(), deps.sleep, deps.random);
  // Time passed during the delay; the caps and quiet hours are checked again right before consuming.
  assertQuietHours(deps.store.getSettings(), deps.now());
  assertPacing('invite', deps.store, deps.store.getSettings(), deps.now(), campaignOpts);
  consumeApproval(deps.store, input.approvalId, deps.now());
  let outcome;
  try {
    outcome = await deps.browser.sendInvite(approval.payload.profileSlug, approval.payload.note);
  } catch (err) {
    if (isKnownNotSent(err)) {
      deps.store.settleApproval(approval.id, 'not_sent');
      // They only take invitations from people who know their email: park the target so batches skip it.
      if (err instanceof AppError && err.details.reason === 'email_required') settleTarget(deps, approval.payload.campaignId, person.id, 'email_required');
      throw err;
    }
    recordUnconfirmedWrite(deps, { tool: 'send_connection_request', interaction: 'invite_sent', person, approval, err, ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}) });
    throw new AppError('AMBIGUOUS_WRITE', 'the connection request could not be confirmed', 'Check LinkedIn manually, then run check_accepted_connections. Do not retry this approval.', { personId: person.id, cause: err instanceof AppError ? err.code : 'unknown' });
  }
  if (outcome.status === 'ambiguous') {
    deps.store.appendInteraction({
      type: 'invite_sent', personId: person.id, approvalId: approval.id, outcome: 'error', error: 'ambiguous',
      ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}),
    });
    deps.store.settleApproval(approval.id, 'unconfirmed');
    const warnings = settleTarget(deps, approval.payload.campaignId, person.id, 'unknown');
    appendActionLogSafe(actionLogPath(deps.config), {
      at: deps.now().toISOString(), tool: 'send_connection_request', outcome: 'error', code: 'AMBIGUOUS_WRITE',
      personId: person.id, approvalId: approval.id,
      ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}), detail: ['ambiguous', ...warnings].join('; '),
    });
    throw new AppError('AMBIGUOUS_WRITE', 'the connection request may or may not have been sent', 'Check LinkedIn manually, then run check_accepted_connections. Do not retry this approval.', { personId: person.id });
  }
  const warnings: string[] = [];
  // Nothing new went out for these two: the request was already pending or already accepted.
  if (outcome.status !== 'sent') deps.store.settleApproval(approval.id, 'not_sent');
  if (outcome.status === 'already_connected') deps.store.setPersonRelationship(person.id, 'connected', 1);
  if (outcome.status === 'already_pending') {
    deps.store.setPersonRelationship(person.id, 'pending');
    warnings.push(...settleTarget(deps, approval.payload.campaignId, person.id, 'requested'));
  }
  if (outcome.status === 'sent') {
    // The interaction first: it is the record that the invite went out.
    deps.store.appendInteraction({ type: 'invite_sent', personId: person.id, approvalId: approval.id, ...(approval.payload.note ? { text: approval.payload.note } : {}), ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}) });
    deps.store.settleApproval(approval.id, 'sent');
    deps.store.setPersonRelationship(person.id, 'pending');
    warnings.push(...settleTarget(deps, approval.payload.campaignId, person.id, 'requested'));
  }
  appendActionLogSafe(actionLogPath(deps.config), {
    at: deps.now().toISOString(), tool: 'send_connection_request', outcome: 'ok',
    personId: person.id, approvalId: approval.id,
    ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}), detail: [outcome.status, ...warnings].join('; '),
  });
  return { status: outcome.status, person: deps.store.getPerson(person.id), ...(warnings.length > 0 ? { warnings } : {}) };
}

/**
 * `skipHumanizerGate` is for callers whose text is not typed by an MCP client: the dashboard (the owner
 * typed or edited it, or used "Read thread and draft", where the owner reviews the draft in the dashboard)
 * and the scheduler. Scheduled drafts skip the gate, and the approval they create is a normal pending
 * approval that any connected client could send; the scheduler is off by default and this is a documented
 * known gap (README, "Known gaps"). The MCP tools never pass the option, so a client cannot skip the gate
 * through them.
 */
export interface PrepareOptions { skipHumanizerGate?: boolean }

export async function prepareMessage(deps: Deps, input: { personId: string; campaignId?: string; text: string; variantId?: string; stage?: 'follow_up'; personalization?: Personalization }, opts: PrepareOptions = {}) {
  const person = deps.store.getPerson(input.personId);
  assertCampaignTarget(deps, person.id, input.campaignId);
  if (person.relationship !== 'connected' && deps.store.inviteStateFor(person.id) !== 'accepted') {
    throw new AppError('NOT_CONNECTED', 'this person is not connected as a 1st-degree connection', 'Send a connection request first, then wait for acceptance.');
  }
  const settings = deps.store.getSettings();
  assertMessageValid({
    text: input.text,
    personId: person.id,
    settings,
    priorMessages: deps.store.messagesTo(person.id).map((interaction) => interaction.text ?? ''),
  });
  // The final text the agent supplied (a variant template is already filled in by now). Nothing is
  // written before this point, so a refusal leaves no approval, interaction or snapshot.
  if (!opts.skipHumanizerGate) assertHumanized(deps, input.text);
  assertQuietHours(settings, deps.now());
  assertPacing('message', deps.store, settings, deps.now(), pacingOpts(input.campaignId));
  const variantId = input.variantId ? resolveVariantId(deps.store, input.variantId) : undefined;
  const approval = prepareApproval(deps.store, {
    kind: 'message',
    payload: {
      personId: person.id,
      profileSlug: person.profileSlug,
      text: input.text,
      ...(input.campaignId ? { campaignId: input.campaignId } : {}),
      ...(input.stage ? { stage: input.stage } : {}),
    },
    preview: `Message ${person.name} (${[...input.text].length} chars):\n\n${input.text}`,
  }, deps.now());
  deps.store.appendInteraction({
    type: 'message_prepared', personId: person.id, approvalId: approval.id,
    ...(input.campaignId ? { campaignId: input.campaignId } : {}),
    ...(variantId ? { variant: variantId } : {}),
  });
  snapshotFor(deps, person, input.campaignId, approval.id, input.personalization);
  // Not a block: the duplicate check covers app sends only, and an outside message never stops an app send. But the owner may have
  // sent this very text on LinkedIn by hand, so the caller is told before anyone sends it a second time.
  const wanted = normaliseText(input.text);
  const sentOutside = wanted !== '' && deps.store.listInteractions({ personId: person.id, type: 'message_external' })
    .some((interaction) => interaction.text !== undefined && normaliseText(interaction.text) === wanted);
  return {
    approvalId: approval.id,
    preview: approval.preview,
    charCount: [...input.text].length,
    variantId,
    ...(sentOutside ? { warnings: [`You already sent this text on LinkedIn yourself (recorded as sent outside the app). Check the conversation before sending it to ${person.name} again.`] } : {}),
  };
}

/**
 * `guard.verify` (optional, used by the dashboard) runs on the very approval snapshot whose text and
 * slug are sent, before anything else happens; it throws to refuse. The AI client never passes it.
 */
export async function sendMessage(deps: Deps, input: { approvalId: string }, guard: { verify?: (approval: Approval) => void } = {}) {
  return serialized(deps, 'sendMessage', () => sendMessageSerialized(deps, input, guard));
}

async function sendMessageSerialized(deps: Deps, input: { approvalId: string }, guard: { verify?: (approval: Approval) => void }) {
  const approval = deps.store.getApproval(input.approvalId);
  guard.verify?.(approval);
  if (approval.canceledAt) {
    throw new AppError('APPROVAL_CANCELED', `Approval ${approval.id} was canceled at ${approval.canceledAt}.`, 'Nothing was sent. Prepare a new approval if you change your mind.', { approvalId: approval.id });
  }
  if (approval.usedAt) {
    throw new AppError('APPROVAL_USED', `Approval ${approval.id} was already used at ${approval.usedAt}.`, 'Nothing was sent again. Prepare a new approval if you intend another action.', { approvalId: approval.id });
  }
  if (approval.kind !== 'message' || !approval.payload.text) {
    throw new AppError('INVALID_INPUT', 'this approval is not a message', 'Use send_connection_request for invitation approvals.');
  }
  const person = deps.store.getPerson(approval.payload.personId);
  if (person.relationship !== 'connected' && deps.store.inviteStateFor(person.id) !== 'accepted') {
    throw new AppError('NOT_CONNECTED', 'this person is no longer a confirmed connection', 'Nothing was sent. Re-run check_accepted_connections before drafting.');
  }
  assertMessageValid({
    text: approval.payload.text,
    personId: person.id,
    settings: deps.store.getSettings(),
    priorMessages: deps.store.messagesTo(person.id).map((interaction) => interaction.text ?? ''),
  });
  const campaignOpts = pacingOpts(approval.payload.campaignId);
  assertQuietHours(deps.store.getSettings(), deps.now());
  assertPacing('message', deps.store, deps.store.getSettings(), deps.now(), campaignOpts);
  await awaitDelay(deps.store.getSettings(), deps.sleep, deps.random);
  // Time passed during the delay; the caps and quiet hours are checked again right before consuming.
  assertQuietHours(deps.store.getSettings(), deps.now());
  assertPacing('message', deps.store, deps.store.getSettings(), deps.now(), campaignOpts);
  consumeApproval(deps.store, input.approvalId, deps.now());
  // The text stays claimed until its outcome is recorded as a message_sent (or it is known not
  // sent), so a second approval with the same text cannot slip through meanwhile. If recording
  // itself fails the claim is kept: refusing a later duplicate is the safe side.
  let settled = false;
  try {
    const prepared = deps.store.listInteractions({ personId: person.id, type: 'message_prepared' })
      .find((interaction) => interaction.approvalId === approval.id);
    let outcome;
    try {
      outcome = await deps.browser.sendMessage(approval.payload.profileSlug, approval.payload.text, person.name);
    } catch (err) {
      if (isKnownNotSent(err)) { deps.store.settleApproval(approval.id, 'not_sent'); settled = true; throw err; }
      recordUnconfirmedWrite(deps, { tool: 'send_message', interaction: 'message_sent', person, approval, err, text: approval.payload.text, ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}) });
      settled = true;
      throw new AppError('AMBIGUOUS_WRITE', 'the message could not be confirmed', 'Check the LinkedIn thread manually, then run check_accepted_connections. Do not retry this approval.', { personId: person.id, cause: err instanceof AppError ? err.code : 'unknown' });
    }
    if (outcome.status === 'ambiguous') {
      deps.store.appendInteraction({
        type: 'message_sent', personId: person.id, approvalId: approval.id, text: approval.payload.text, outcome: 'error', error: 'ambiguous',
        ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}),
      });
      settled = true;
      deps.store.settleApproval(approval.id, 'unconfirmed');
      const warnings = settleTarget(deps, approval.payload.campaignId, person.id, 'unknown');
      appendActionLogSafe(actionLogPath(deps.config), {
        at: deps.now().toISOString(), tool: 'send_message', outcome: 'error', code: 'AMBIGUOUS_WRITE',
        personId: person.id, approvalId: approval.id,
        ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}), detail: ['ambiguous', ...warnings].join('; '),
      });
      throw new AppError('AMBIGUOUS_WRITE', 'the message may or may not have been sent', 'Check the LinkedIn thread manually, then run check_accepted_connections. Do not retry this approval.', { personId: person.id });
    }
    deps.store.appendInteraction({
      type: 'message_sent', personId: person.id, approvalId: approval.id, text: approval.payload.text,
      ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}),
      ...(prepared?.variant ? { variant: prepared.variant } : {}),
      ...(approval.payload.stage ? { stage: approval.payload.stage } : {}),
    });
    settled = true;
    deps.store.settleApproval(approval.id, 'sent');
    const warnings = settleTarget(deps, approval.payload.campaignId, person.id, 'messaged', prepared?.variant);
    appendActionLogSafe(actionLogPath(deps.config), {
      at: deps.now().toISOString(), tool: 'send_message', outcome: 'ok',
      personId: person.id, approvalId: approval.id,
      ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}), detail: [outcome.status, ...warnings].join('; '),
    });
    return { status: outcome.status, person: deps.store.getPerson(person.id), ...(warnings.length > 0 ? { warnings } : {}) };
  } finally {
    if (settled) releaseMessageClaim(approval.id);
  }
}

export type ApprovalStatus = 'pending' | 'used' | 'canceled';

function approvalStatus(approval: Approval): ApprovalStatus {
  if (approval.usedAt !== undefined) return 'used';
  if (approval.canceledAt !== undefined) return 'canceled';
  return 'pending';
}

/** The newest context snapshot recorded for each approval: what the drafter could see when it was prepared. */
function snapshotsByApproval(deps: Deps): Map<string, { facts: ContextFact[]; createdAt: string }> {
  const out = new Map<string, { facts: ContextFact[]; createdAt: string }>();
  for (const snap of deps.store.raw().draftContexts) {
    if (snap.draftApprovalId === undefined) continue;
    const prev = out.get(snap.draftApprovalId);
    if (prev === undefined || snap.createdAt >= prev.createdAt) out.set(snap.draftApprovalId, { facts: snap.facts, createdAt: snap.createdAt });
  }
  return out;
}

export async function listApprovals(deps: Deps, input: { status?: ApprovalStatus }) {
  const contexts = snapshotsByApproval(deps);
  const approvals = deps.store.listApprovals()
    .map((approval) => ({ ...approval, status: approvalStatus(approval), context: contexts.get(approval.id) ?? null }))
    .filter((approval) => input.status === undefined || approval.status === input.status);
  return { approvals };
}

export async function cancelApproval(deps: Deps, input: { approvalId: string }) {
  return { approval: deps.store.cancelApproval(input.approvalId) };
}

/**
 * A follow-up is only a normal message with a due check and a marker. The
 * approval still controls the send, so a due reminder can never become an
 * automatic one.
 */
export async function prepareFollowUp(deps: Deps, input: { personId: string; campaignId?: string; text: string; variantId?: string; personalization?: Personalization }, opts: PrepareOptions = {}) {
  const person = deps.store.getPerson(input.personId);
  const status = followUpStatus({
    person,
    ...(input.campaignId ? { campaignId: input.campaignId } : {}),
    interactions: deps.store.listInteractions({ personId: person.id }),
    settings: deps.store.getSettings(),
    now: deps.now(),
  });
  if (!status.due) {
    throw new AppError(
      'NOT_DUE',
      `a follow-up is not due for ${person.name} (${status.reason})`,
      status.dueAt === null
        ? 'Follow-ups need a connected person and a prior outbound message. Send a first message before following up.'
        : `The follow-up window opens at ${status.dueAt}. Do not nudge someone who has replied.`,
      { personId: person.id, reason: status.reason, dueAt: status.dueAt },
    );
  }
  const prepared = await prepareMessage(deps, { ...input, stage: 'follow_up' }, opts);
  return { ...prepared, followUp: { dueAt: status.dueAt, daysSinceLastMessage: status.daysSinceLastMessage } };
}

/** Pending (unused, uncanceled) message approvals for one person at one stage, newest last. */
function pendingMessageDrafts(deps: Deps, personId: string, stage: 'follow_up' | undefined): Approval[] {
  return deps.store.listApprovals().filter((approval) =>
    approval.kind === 'message'
    && approval.payload.personId === personId
    && approval.payload.stage === stage
    && approval.usedAt === undefined
    && approval.canceledAt === undefined);
}

type PrepareMessageInput = Parameters<typeof prepareMessage>[1] & { replaceExisting?: boolean };

/**
 * The MCP entry for a draft. A person with a pending draft at this stage gets that draft back (existing: true)
 * and nothing new is prepared, so two different drafts can never both be approved for one person. With
 * replaceExisting the new draft is prepared first and the old one canceled only once that worked. The pending
 * draft may have been made by the dashboard or a scheduled routine; it still needs the user's yes to send.
 */
async function withPendingGuard<R extends { approvalId: string }>(
  deps: Deps,
  input: { personId: string; text: string; replaceExisting?: boolean },
  stage: 'follow_up' | undefined,
  prepare: () => Promise<R>,
) {
  const existing = pendingMessageDrafts(deps, input.personId, stage);
  const latest = existing.at(-1);
  if (latest !== undefined && input.replaceExisting !== true) {
    return {
      existing: true as const,
      approvalId: latest.id,
      preview: latest.preview,
      charCount: [...(latest.payload.text ?? '')].length,
      submittedTextUsed: false,
      remedy: 'This person already has a pending draft. The text you passed was NOT prepared. Show this draft to the user, or pass replaceExisting: true to cancel it and prepare the new text instead.',
    };
  }
  const prepared = await prepare();
  const canceled: string[] = [];
  for (const approval of existing) {
    canceled.push(deps.store.cancelApproval(approval.id).id);
  }
  return { existing: false as const, ...prepared, ...(canceled.length > 0 ? { replacedApprovalIds: canceled } : {}) };
}

export async function prepareMessageTool(deps: Deps, input: PrepareMessageInput) {
  const { replaceExisting, ...rest } = input;
  return withPendingGuard(deps, input, undefined, () => prepareMessage(deps, rest));
}

export async function prepareFollowUpTool(deps: Deps, input: PrepareMessageInput) {
  const { replaceExisting, ...rest } = input;
  return withPendingGuard(deps, input, 'follow_up', () => prepareFollowUp(deps, rest));
}

const MAX_BATCH = 25;

/**
 * Prepare many connection requests at once. Each success still has its own
 * single-use approval; a failure for one person never prevents the rest.
 */
export async function prepareConnectionRequests(
  deps: Deps,
  input: { requests: Array<{ personId: string; campaignId?: string; note?: string; personalization?: Personalization }> },
) {
  if (input.requests.length === 0) {
    throw new AppError('INVALID_INPUT', 'the batch is empty', 'Pass at least one request.');
  }
  if (input.requests.length > MAX_BATCH) {
    throw new AppError('INVALID_INPUT', `a batch is limited to ${MAX_BATCH} requests`, `Split the batch into groups of ${MAX_BATCH} or fewer.`);
  }
  const seen = new Set<string>();
  const prepared: Array<{ personId: string; approvalId: string; preview: string }> = [];
  const failed: Array<{ personId: string; code: string; message: string }> = [];
  for (const request of input.requests) {
    if (seen.has(request.personId)) {
      failed.push({ personId: request.personId, code: 'INVALID_INPUT', message: 'duplicate person in the batch' });
      continue;
    }
    seen.add(request.personId);
    try {
      const result = await prepareConnectionRequest(deps, request);
      prepared.push({ personId: request.personId, approvalId: result.approvalId, preview: result.preview });
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      failed.push({ personId: request.personId, code: err.code, message: err.message });
    }
  }
  return { prepared, failed };
}

export async function clearMessageDraft(deps: Deps, input: { personId: string }) {
  const person = deps.store.getPerson(input.personId);
  if (person === undefined) throw new AppError('INVALID_INPUT', `no person with id ${input.personId}`, 'Check the person id and retry.');
  const slug = person.profileSlug;
  if (slug === undefined || slug === '') {
    throw new AppError('INVALID_INPUT', `${person.name} has no LinkedIn profile slug`, 'Nothing was cleared. Add the profile URL first.');
  }
  const result = await deps.browser.clearDraft(slug, person.name);
  return { ok: true, personId: person.id, ...result };
}

export async function setMessageDraft(deps: Deps, input: { personId: string; text: string }) {
  const person = deps.store.getPerson(input.personId);
  if (person === undefined) throw new AppError('INVALID_INPUT', `no person with id ${input.personId}`, 'Check the person id and retry.');
  const slug = person.profileSlug;
  if (slug === undefined || slug === '') {
    throw new AppError('INVALID_INPUT', `${person.name} has no LinkedIn profile slug`, 'Nothing was set. Add the profile URL first.');
  }
  const result = await deps.browser.setDraft(slug, person.name, input.text);
  return { personId: person.id, ...result };
}

export function registerActionTools(server: McpServer, deps: Deps): void {
  registerTool(server, deps, 'prepare_connection_request', 'Validate and preview a connection request. Nothing is sent.', z.object({
    personId: z.string(), campaignId: z.string().optional(), note: z.string().optional(), personalization: personalizationSchema.optional(),
  }), prepareConnectionRequest);
  registerTool(server, deps, 'prepare_connection_requests', 'Prepare up to 25 connection requests, each with its own approval. Nothing is sent.', z.object({
    requests: z.array(z.object({
      personId: z.string(), campaignId: z.string().optional(), note: z.string().optional(), personalization: personalizationSchema.optional(),
    })).min(1).max(25),
  }), prepareConnectionRequests);
  registerTool(server, deps, 'send_connection_request', 'Send the prepared connection request. Requires its approval id.', z.object({
    approvalId: z.string(),
  }), sendConnectionRequest);
  registerTool(server, deps, 'prepare_message', 'Validate and preview a message. Nothing is sent. If the person already has a pending message draft, that draft is returned with existing: true and nothing new is prepared (pass replaceExisting: true to cancel it and prepare this text). The exact text must already have been through the full humanizer skill and been recorded with record_humanized, or this fails with HUMANIZER_REQUIRED. When the same text was already sent to this person on LinkedIn outside the app, the result carries `warnings` (tell the user); it is still prepared.', z.object({
    personId: z.string(), campaignId: z.string().optional(), text: z.string(), variantId: z.string().optional().describe('A variant code such as M1, F1 or N1, or its id.'), personalization: personalizationSchema.optional(),
    replaceExisting: z.boolean().optional().describe('Cancel this person\'s pending draft and prepare this text instead. Without it, an existing pending draft is returned and nothing new is prepared.'),
  }), prepareMessageTool);
  registerTool(server, deps, 'prepare_follow_up', 'Prepare a follow-up for a connected person whose window is due. Nothing is sent. If the person already has a pending follow-up draft, that draft is returned with existing: true and nothing new is prepared (pass replaceExisting: true to cancel it and prepare this text). The exact text must already have been through the full humanizer skill and been recorded with record_humanized, or this fails with HUMANIZER_REQUIRED.', z.object({
    personId: z.string(), campaignId: z.string().optional(), text: z.string(), variantId: z.string().optional().describe('A variant code such as M1, F1 or N1, or its id.'), personalization: personalizationSchema.optional(),
    replaceExisting: z.boolean().optional().describe('Cancel this person\'s pending follow-up draft and prepare this text instead. Without it, an existing pending draft is returned and nothing new is prepared.'),
  }), prepareFollowUpTool);
  registerTool(server, deps, 'send_message', 'Send the prepared message. Requires its approval id.', z.object({
    approvalId: z.string(),
  }), sendMessage);
  registerTool(server, deps, 'clear_message_draft', 'Clear an unsent draft from one person\'s verified LinkedIn conversation. Sends nothing and never touches other conversations.', z.object({
    personId: z.string(),
  }), clearMessageDraft);
  registerTool(server, deps, 'set_message_draft', 'Put exact text into one person\'s verified LinkedIn conversation editor for repeatable draft-reuse testing. Sends nothing.', z.object({
    personId: z.string(), text: z.string().min(1),
  }), setMessageDraft);
  registerTool(server, deps, 'list_approvals', 'List prepared approvals by status (pending, used, canceled). Each carries `context`: the facts the drafter could see when it was prepared (with observedAt), or null when none was recorded.', z.object({
    status: z.enum(['pending', 'used', 'canceled']).optional(),
  }), listApprovals);
  registerTool(server, deps, 'cancel_approval', 'Cancel a pending approval. A canceled approval can never be sent.', z.object({
    approvalId: z.string(),
  }), cancelApproval);
}
