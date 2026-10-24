import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { AppError } from '../errors.js';
import { assertPacing, assertQuietHours, awaitDelay } from '../domain/pacing.js';
import { assertMessageValid, assertNoteValid } from '../domain/validation.js';
import { consumeApproval, prepareApproval } from '../domain/approvals.js';
import { actionLogPath, appendActionLog } from './log.js';
import type { Approval, Person } from '../types.js';

/**
 * Some failures prove nothing was sent: the session is verified (and the profile
 * pre-check parsed) before any click. Treating those as "unconfirmed" would wedge
 * the person and hide the real remedy (`npm run login`).
 */
function isKnownNotSent(err: unknown): boolean {
  if (!(err instanceof AppError)) return false;
  if (err.code === 'SESSION_EXPIRED') return true;
  // The adapter raised these before any click landed: nothing was sent.
  if (err.code === 'NOTE_UNAVAILABLE' || err.code === 'INVITE_UNAVAILABLE') return true;
  // The message guards fire before the composer is filled or Send is clicked.
  if (err.code === 'WRONG_PROFILE' || err.code === 'WRONG_RECIPIENT' || err.code === 'STALE_THREAD') return true;
  const step = err.details.step;
  return err.code === 'SELECTOR_FAILED' && typeof step === 'string' && step.endsWith('-precheck');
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
  if (campaignId) deps.store.updateTargetStatus(campaignId, person.id, 'unknown');
  deps.store.appendInteraction({
    type: args.interaction,
    personId: person.id,
    approvalId: approval.id,
    outcome: 'error',
    error: 'unconfirmed',
    ...(args.text ? { text: args.text } : {}),
    ...(campaignId ? { campaignId } : {}),
  });
  appendActionLog(actionLogPath(deps.config), {
    at: deps.now().toISOString(),
    tool: args.tool,
    outcome: 'error',
    code: args.err instanceof AppError ? args.err.code : 'AMBIGUOUS_WRITE',
    personId: person.id,
    approvalId: approval.id,
    ...(campaignId ? { campaignId } : {}),
    detail: 'the adapter threw after the approval was consumed',
  });
}

export async function prepareConnectionRequest(deps: Deps, input: { personId: string; campaignId?: string; note?: string }) {
  const person = deps.store.getPerson(input.personId);
  if (person.relationship === 'connected' || deps.store.inviteStateFor(person.id) === 'accepted') {
    throw new AppError('ALREADY_CONNECTED', 'this person is already connected as a 1st-degree connection', 'Send a message instead of a connection request.');
  }
  if (person.relationship === 'pending' || deps.store.inviteStateFor(person.id) === 'pending') {
    throw new AppError('ALREADY_PENDING', 'a connection request is already pending with this person', 'Wait for them to accept; check with check_accepted_connections.');
  }
  const settings = deps.store.getSettings();
  assertNoteValid(input.note, settings);
  assertQuietHours(settings, deps.now());
  assertPacing('invite', deps.store, settings, deps.now());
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
  return {
    approvalId: approval.id,
    preview,
    charCount: [...(input.note ?? '')].length,
    expiresAt: approval.expiresAt,
  };
}

export async function sendConnectionRequest(deps: Deps, input: { approvalId: string }) {
  const approval = deps.store.getApproval(input.approvalId);
  if (approval.usedAt) {
    throw new AppError('APPROVAL_USED', `Approval ${approval.id} was already used at ${approval.usedAt}.`, 'Nothing was sent again. Prepare a new approval if you intend another action.', { approvalId: approval.id });
  }
  if (approval.kind !== 'invite') throw new AppError('INVALID_INPUT', 'this approval is not a connection request', 'Use send_message for message approvals.');
  const person = deps.store.getPerson(approval.payload.personId);
  if (person.relationship === 'connected') throw new AppError('ALREADY_CONNECTED', 'this person is already connected', 'No request was sent.');
  if (person.relationship === 'pending') throw new AppError('ALREADY_PENDING', 'a request is already pending', 'No request was sent.');
  assertQuietHours(deps.store.getSettings(), deps.now());
  assertPacing('invite', deps.store, deps.store.getSettings(), deps.now());
  await awaitDelay(deps.store.getSettings(), deps.sleep, deps.random);
  consumeApproval(deps.store, input.approvalId, deps.now());
  let outcome;
  try {
    outcome = await deps.browser.sendInvite(approval.payload.profileSlug, approval.payload.note);
  } catch (err) {
    if (isKnownNotSent(err)) throw err;
    recordUnconfirmedWrite(deps, { tool: 'send_connection_request', interaction: 'invite_sent', person, approval, err, ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}) });
    throw new AppError('AMBIGUOUS_WRITE', 'the connection request could not be confirmed', 'Check LinkedIn manually, then run check_accepted_connections. Do not retry this approval.', { personId: person.id, cause: err instanceof AppError ? err.code : 'unknown' });
  }
  if (outcome.status === 'ambiguous') {
    if (approval.payload.campaignId) deps.store.updateTargetStatus(approval.payload.campaignId, person.id, 'unknown');
    deps.store.appendInteraction({ type: 'invite_sent', personId: person.id, approvalId: approval.id, outcome: 'error', error: 'ambiguous' });
    appendActionLog(actionLogPath(deps.config), {
      at: deps.now().toISOString(), tool: 'send_connection_request', outcome: 'error', code: 'AMBIGUOUS_WRITE',
      personId: person.id, approvalId: approval.id,
      ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}), detail: 'ambiguous',
    });
    throw new AppError('AMBIGUOUS_WRITE', 'the connection request may or may not have been sent', 'Check LinkedIn manually, then run check_accepted_connections. Do not retry this approval.', { personId: person.id });
  }
  if (outcome.status === 'already_connected') deps.store.setPersonRelationship(person.id, 'connected', 1);
  if (outcome.status === 'already_pending') deps.store.setPersonRelationship(person.id, 'pending');
  if (outcome.status === 'sent') {
    deps.store.appendInteraction({ type: 'invite_sent', personId: person.id, approvalId: approval.id, ...(approval.payload.note ? { text: approval.payload.note } : {}), ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}) });
    deps.store.setPersonRelationship(person.id, 'pending');
    if (approval.payload.campaignId) deps.store.updateTargetStatus(approval.payload.campaignId, person.id, 'requested');
  }
  appendActionLog(actionLogPath(deps.config), {
    at: deps.now().toISOString(), tool: 'send_connection_request', outcome: 'ok',
    personId: person.id, approvalId: approval.id,
    ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}), detail: outcome.status,
  });
  return { status: outcome.status, person: deps.store.getPerson(person.id) };
}

export async function prepareMessage(deps: Deps, input: { personId: string; campaignId?: string; text: string; variantId?: string }) {
  const person = deps.store.getPerson(input.personId);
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
  assertQuietHours(settings, deps.now());
  assertPacing('message', deps.store, settings, deps.now());
  const variant = input.variantId
    ? deps.store.listVariants().find((candidate) => candidate.id === input.variantId)
    : undefined;
  if (input.variantId && !variant) throw new AppError('NOT_FOUND', `No variant with id ${input.variantId}`, 'Call list_variants for valid ids.');
  const approval = prepareApproval(deps.store, {
    kind: 'message',
    payload: {
      personId: person.id,
      profileSlug: person.profileSlug,
      text: input.text,
      ...(input.campaignId ? { campaignId: input.campaignId } : {}),
    },
    preview: `Message ${person.name} (${[...input.text].length} chars):\n\n${input.text}`,
  }, deps.now());
  deps.store.appendInteraction({
    type: 'message_prepared', personId: person.id, approvalId: approval.id,
    ...(input.campaignId ? { campaignId: input.campaignId } : {}),
    ...(variant ? { variant: variant.id } : {}),
  });
  return {
    approvalId: approval.id,
    preview: approval.preview,
    charCount: [...input.text].length,
    expiresAt: approval.expiresAt,
    variantId: variant?.id,
  };
}

export async function sendMessage(deps: Deps, input: { approvalId: string }) {
  const approval = deps.store.getApproval(input.approvalId);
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
  assertQuietHours(deps.store.getSettings(), deps.now());
  assertPacing('message', deps.store, deps.store.getSettings(), deps.now());
  await awaitDelay(deps.store.getSettings(), deps.sleep, deps.random);
  consumeApproval(deps.store, input.approvalId, deps.now());
  const prepared = deps.store.listInteractions({ personId: person.id, type: 'message_prepared' })
    .find((interaction) => interaction.approvalId === approval.id);
  let outcome;
  try {
    outcome = await deps.browser.sendMessage(approval.payload.profileSlug, approval.payload.text, person.name);
  } catch (err) {
    if (isKnownNotSent(err)) throw err;
    recordUnconfirmedWrite(deps, { tool: 'send_message', interaction: 'message_sent', person, approval, err, text: approval.payload.text, ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}) });
    throw new AppError('AMBIGUOUS_WRITE', 'the message could not be confirmed', 'Check the LinkedIn thread manually, then run check_accepted_connections. Do not retry this approval.', { personId: person.id, cause: err instanceof AppError ? err.code : 'unknown' });
  }
  if (outcome.status === 'ambiguous') {
    if (approval.payload.campaignId) deps.store.updateTargetStatus(approval.payload.campaignId, person.id, 'unknown');
    deps.store.appendInteraction({ type: 'message_sent', personId: person.id, approvalId: approval.id, text: approval.payload.text, outcome: 'error', error: 'ambiguous' });
    appendActionLog(actionLogPath(deps.config), {
      at: deps.now().toISOString(), tool: 'send_message', outcome: 'error', code: 'AMBIGUOUS_WRITE',
      personId: person.id, approvalId: approval.id,
      ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}), detail: 'ambiguous',
    });
    throw new AppError('AMBIGUOUS_WRITE', 'the message may or may not have been sent', 'Check the LinkedIn thread manually, then run check_accepted_connections. Do not retry this approval.', { personId: person.id });
  }
  deps.store.appendInteraction({
    type: 'message_sent', personId: person.id, approvalId: approval.id, text: approval.payload.text,
    ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}),
    ...(prepared?.variant ? { variant: prepared.variant } : {}),
  });
  if (approval.payload.campaignId) deps.store.updateTargetStatus(approval.payload.campaignId, person.id, 'messaged', prepared?.variant);
  appendActionLog(actionLogPath(deps.config), {
    at: deps.now().toISOString(), tool: 'send_message', outcome: 'ok',
    personId: person.id, approvalId: approval.id,
    ...(approval.payload.campaignId ? { campaignId: approval.payload.campaignId } : {}), detail: outcome.status,
  });
  return { status: outcome.status, person: deps.store.getPerson(person.id) };
}

export function registerActionTools(server: McpServer, deps: Deps): void {
  registerTool(server, deps, 'prepare_connection_request', 'Validate and preview a connection request. Nothing is sent.', z.object({
    personId: z.string(), campaignId: z.string().optional(), note: z.string().optional(),
  }), prepareConnectionRequest);
  registerTool(server, deps, 'send_connection_request', 'Send the prepared connection request. Requires its approval id.', z.object({
    approvalId: z.string(),
  }), sendConnectionRequest);
  registerTool(server, deps, 'prepare_message', 'Validate and preview a message. Nothing is sent.', z.object({
    personId: z.string(), campaignId: z.string().optional(), text: z.string(), variantId: z.string().optional(),
  }), prepareMessage);
  registerTool(server, deps, 'send_message', 'Send the prepared message. Requires its approval id.', z.object({
    approvalId: z.string(),
  }), sendMessage);
}
