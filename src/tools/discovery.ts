import { personDetailPayload } from '../dashboard/api.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { AppError } from '../errors.js';
import { rankPerson } from '../domain/ranking.js';
import { awaitDelay, evaluatePacing } from '../domain/pacing.js';
import { isDatedContact } from '../domain/contact.js';
import { followUpStatus } from '../domain/followup.js';
import { matchConfirmedSends, matchInboxReplies } from '../domain/inbox.js';
import type { ConversationSyncSummary } from '../shared/api-contract.js';
import { confirmableSend, countNewMessages, mergeConversation } from '../domain/conversation.js';
import { settleTarget } from './actions.js';
import { actionLogPath, appendActionLogSafe } from './log.js';
import { todayRungs } from '../domain/analytics.js';
import { buildPersonContext } from '../domain/draft-context.js';
import { refreshPersonContext } from '../domain/context.js';
import { isSchedulerSkipNote } from '../shared/markers.js';
import type { InboxRow } from '../browser/parsers.js';
import type { Campaign, Interaction, Person, RawPerson, ThreadMessage } from '../types.js';

const unique = <T>(items: T[]): T[] => [...new Set(items)];

const ACCEPTED_TERMINAL_STATUSES = ['not_reached_out', 'messaged', 'replied', 'skipped'];

async function resolveCompanyId(deps: Deps, campaign: Campaign | undefined, input: { company: string; companyUrl?: string }): Promise<string> {
  if (campaign?.companyId) return campaign.companyId;
  const id = await deps.browser.resolveCompanyId(input);
  if (campaign) deps.store.updateCampaign(campaign.id, { companyId: id });
  return id;
}

export async function authStatus(deps: Deps, _input: Record<string, never>) {
  // accountName is best-effort: it stays undefined when the navigation bar cannot be parsed.
  return deps.browser.info();
}

export async function searchPeople(
  deps: Deps,
  input: { campaignId?: string; company?: string; roleTitle?: string; includeConnections?: boolean; includeSecondDegree?: boolean; includeThirdDegree?: boolean; limit?: number },
) {
  const campaign = input.campaignId ? deps.store.getCampaign(input.campaignId) : undefined;
  const company = (input.company ?? campaign?.company ?? '').trim();
  if (!company) throw new AppError('INVALID_INPUT', 'company is required when no campaignId is given', 'Pass the company you applied to, or a campaignId.');
  const roleTitle = campaign?.roleTitle ?? input.roleTitle ?? '';

  await deps.browser.ensure();
  const companyId = await resolveCompanyId(deps, campaign, { company, companyUrl: campaign?.companyUrl });
  const includeFirst = input.includeConnections ?? true;
  const includeSecond = input.includeSecondDegree ?? true;
  // On by default: a 3rd-degree profile hides Connect behind the More menu, which the invite flow falls back to.
  const includeThird = input.includeThirdDegree ?? true;
  const limit = input.limit ?? 30;
  const pace = async () => { await awaitDelay(deps.store.getSettings(), deps.sleep, deps.random); };

  // The faceted employee list is ordered by LinkedIn's own relevance and is
  // capped at a few pages, so a connection can fall outside it. The
  // network=["F"] query brings in connections outside the faceted page window,
  // up to the same limit/maxPages cap.
  const faceted = await deps.browser.searchPeople({ companyId, firstDegreeOnly: false, limit, maxPages: 3, pace });
  const connections = includeFirst
    ? await deps.browser.searchPeople({ companyId, firstDegreeOnly: true, limit, maxPages: 3, pace })
    : [];

  const wanted = (person: RawPerson) => person.degree === 1 ? includeFirst
    : person.degree === 2 ? includeSecond
      : person.degree === 3 ? includeThird
        : false;
  const seen = new Set<string>();
  const dropped = new Map<string, RawPerson['degree']>();
  // Filter by degree before de-duping so a filtered-away first occurrence cannot
  // shadow a later valid one with the same slug.
  const union = [...faceted, ...connections].filter((person) => {
    if (wanted(person)) return true;
    dropped.set(person.profileSlug, person.degree);
    return false;
  }).filter((person) => {
    if (seen.has(person.profileSlug)) return false;
    seen.add(person.profileSlug);
    return true;
  });
  // Report what the degree filter removed, so an empty list is explainable rather than silent.
  const droppedByDegree = { first: 0, second: 0, third: 0, unknown: 0 };
  for (const [slug, degree] of dropped) {
    if (seen.has(slug)) continue;
    droppedByDegree[degree === 1 ? 'first' : degree === 2 ? 'second' : degree === 3 ? 'third' : 'unknown'] += 1;
  }

  const ranked = union.map((person: RawPerson) => {
    const stored = deps.store.upsertPerson(person);
    const score = rankPerson({ headline: person.headline, degree: person.degree, mutualConnections: stored.mutualConnections, roleTitle });
    if (campaign) deps.store.upsertTarget(campaign.id, stored.id, score.total, score);
    return { person: stored, score };
  }).sort((a, b) => b.score.total - a.score.total);

  deps.store.appendInteraction({ type: 'search', ...(campaign ? { campaignId: campaign.id } : {}), text: `search: ${company}` });
  return { company, companyId, campaignId: campaign?.id, roleTitle, people: ranked, droppedByDegree };
}

export async function listTargets(deps: Deps, input: { campaignId: string; status?: 'new' | 'requested' | 'connected' | 'not_reached_out' | 'messaged' | 'replied' | 'skipped' | 'unknown' | 'email_required'; minScore?: number; limit?: number }) {
  deps.store.getCampaign(input.campaignId);
  return deps.store.listTargets({
    campaignId: input.campaignId,
    ...(input.status ? { status: input.status } : {}),
    ...(input.minScore !== undefined ? { minScore: input.minScore } : {}),
    ...(input.limit !== undefined ? { limit: input.limit } : {}),
  });
}

export async function listConnections(deps: Deps, input: { company: string; campaignId?: string }) {
  await deps.browser.ensure();
  const campaign = input.campaignId ? deps.store.getCampaign(input.campaignId) : undefined;
  const companyId = await resolveCompanyId(deps, campaign, { company: input.company, companyUrl: campaign?.companyUrl });
  const people = await deps.browser.searchPeople({ companyId, firstDegreeOnly: true });
  return people.map((person) => {
    const stored = deps.store.upsertPerson(person);
    // The scheduler's draft-skipped marker is bookkeeping, not contact.
    const last = deps.store.listInteractions({ personId: stored.id })
      .filter((i) => !isSchedulerSkipNote(i))
      // A message sent outside the app whose time is unknown carries only the sync time, which is not contact.
      .filter((i) => i.type !== 'message_external' || isDatedContact(i))
      .reduce<string | undefined>((latest, i) => (latest === undefined || i.at >= latest ? i.at : latest), undefined);
    return { person: stored, lastContactAt: last };
  });
}

/**
 * Batch order for relationship checks: never-verified targets form their own round and go first; once
 * every target has been verified, the least recently verified go first. Ties keep the store's order.
 */
function verificationBatch<T extends { person: Person }>(targets: T[], limit: number | undefined): T[] {
  if (limit === undefined || targets.length <= limit) return targets;
  const unverified = targets.filter((row) => row.person.lastVerifiedAt === undefined);
  if (unverified.length > 0) return unverified.slice(0, limit);
  return targets
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const x = a.row.person.lastVerifiedAt as string;
      const y = b.row.person.lastVerifiedAt as string;
      return x < y ? -1 : x > y ? 1 : a.index - b.index;
    })
    .slice(0, limit)
    .map(({ row }) => row);
}

export async function checkAcceptedConnections(deps: Deps, input: { campaignId?: string; since?: string; limit?: number; personId?: string }) {
  // `since` is compared with ISO timestamps, so anything that is not a real date would silently filter wrong.
  let since: string | undefined;
  if (input.since !== undefined && input.since !== '') {
    const ms = Date.parse(input.since);
    if (Number.isNaN(ms)) {
      throw new AppError('INVALID_INPUT', `since "${input.since}" is not a date`, 'Pass an ISO date such as 2026-10-19 or 2026-10-19T14:00:00-06:00.');
    }
    since = new Date(ms).toISOString();
  }
  // An explicit limit is for scheduled rounds; interactive checks cover all pending targets in one browser hold.
  const limit = input.limit;
  // `unknown` targets are exactly the ones an ambiguous send left behind: the
  // user has checked LinkedIn, so re-visiting them is how a person gets unstuck.
  const targets = deps.store.listTargets({ status: ['requested', 'unknown'], ...(input.campaignId ? { campaignId: input.campaignId } : {}) })
    .filter((row) => input.personId === undefined || row.person.id === input.personId)
    .filter((row) => {
      if (since === undefined) return true;
      const invite = deps.store.lastInteractionFor(row.person.id, ['invite_sent']);
      return invite !== undefined && invite.at >= since;
    });
  if (targets.length === 0) return { newlyConnected: [], stillPending: [], notChecked: 0 };
  // One checkRelationship call holds the browser for every target it checks, so a scheduled run passes a limit.
  const batch = verificationBatch(targets, limit);
  const states = await deps.browser.checkRelationship(batch.map((row) => row.person.profileSlug));
  deps.store.markPeopleVerified(
    unique(batch.filter((row) => states.some((state) => state.slug === row.person.profileSlug)).map((row) => row.person.id)),
    deps.now(),
  );
  const newlyConnected: Array<{ person: Person; campaign: Campaign; relationship: string }> = [];
  const stillPending: string[] = [];
  for (const state of states) {
    const row = batch.find((candidate) => candidate.person.profileSlug === state.slug);
    if (!row) continue;
    if (state.relationship === 'connected') {
      deps.store.setPersonRelationship(row.person.id, 'connected', 1);
      deps.store.updateTargetStatus(row.target.campaignId, row.person.id, 'connected');
      deps.store.appendInteraction({ type: 'accept_detected', campaignId: row.target.campaignId, personId: row.person.id });
      newlyConnected.push({
        person: deps.store.getPerson(row.person.id),
        campaign: deps.store.getCampaign(row.target.campaignId),
        relationship: 'connected',
      });
    } else {
      stillPending.push(state.slug);
    }
  }
  return { newlyConnected, stillPending, notChecked: targets.length - batch.length };
}

/** A hash of a message's label and text. It does not depend on where the message sits in a list. */
function inboundTextHash(message: ThreadMessage): string {
  return createHash('sha256').update(`${message.atText ?? ''}\u0000${message.text}`.normalize('NFC'), 'utf8').digest('hex').slice(0, 24);
}

/** Identifies one inbound message in a thread: its place among the inbound messages plus a hash of its label and text. */
export function inboundMessageKey(messages: ThreadMessage[], index: number): string {
  const message = messages[index] as ThreadMessage;
  const ordinal = messages.slice(0, index).filter((m) => m.direction === 'in').length;
  return `${ordinal}:${inboundTextHash(message)}`;
}

/**
 * The key a synced read logs a reply under: the message id from the conversation mirror plus the text hash. Unlike `inboundMessageKey`
 * it does not change when a later read scrolls further back, because the ordinal is not part of it.
 */
function syncedReplyKey(message: ThreadMessage): string {
  return `m:${message.id}:${inboundTextHash(message)}`;
}

/**
 * True when a reply logged earlier already accounts for this inbound message. Both key formats are understood: `m:<id>:<hash>` (this read's own
 * format, matched on the id or on the hash) and the older `<ordinal>:<hash>`, matched on the hash alone because the ordinal shifts with how far back a read
 * went. A second, identical reply with the same time label can therefore be suppressed; counting one reply twice is the worse mistake.
 */
function replyAlreadyLogged(logged: readonly Interaction[], message: ThreadMessage): boolean {
  const hash = inboundTextHash(message);
  return logged.some((entry) => {
    const parts = (entry.threadKey ?? '').split(':');
    if (parts.length === 3 && parts[0] === 'm') return parts[1] === message.id || parts[2] === hash;
    return parts.length === 2 && /^\d+$/.test(parts[0] as string) && parts[1] === hash;
  });
}

export const checkRepliesSchema = z.object({
  personId: z.string().min(1),
  campaignId: z.string().optional(),
});

/**
 * The history is repaired already, so a failure past this point must not turn it back into "unconfirmed": the target moves from `unknown`
 * to `messaged` (only from `unknown`; a missing target is not an error) and the repair is written to the action log.
 */
function settleConfirmedSend(deps: Deps, interaction: Interaction, tool: string, source: string): void {
  const warnings: string[] = [];
  try {
    const target = interaction.campaignId === undefined || interaction.personId === undefined ? undefined : deps.store.getTarget(interaction.campaignId, interaction.personId);
    if (target?.status === 'unknown' && interaction.campaignId !== undefined && interaction.personId !== undefined) {
      warnings.push(...settleTarget(deps, interaction.campaignId, interaction.personId, 'messaged', interaction.variant));
    }
  } catch (err) {
    warnings.push(`the target was not updated: ${err instanceof Error ? err.message : 'unknown error'}`);
  }
  appendActionLogSafe(actionLogPath(deps.config), {
    at: deps.now().toISOString(), tool, outcome: 'ok',
    ...(interaction.personId !== undefined ? { personId: interaction.personId } : {}),
    ...(interaction.approvalId !== undefined ? { approvalId: interaction.approvalId } : {}),
    ...(interaction.campaignId !== undefined ? { campaignId: interaction.campaignId } : {}),
    detail: [`confirmed unconfirmed send from the ${source}`, ...warnings].join('; '),
  });
}

/**
 * Reads exactly one conversation. Opening a thread marks it read on LinkedIn, so this is never a scan:
 * the person is required, and nothing else's thread is touched. It scrolls back to the start within the read caps, then makes that copy
 * match LinkedIn: messages sent outside the app are recorded as `message_external`, an unconfirmed
 * send that the conversation proves is confirmed, and the merged conversation is saved on that person so the dashboard can show it.
 * It never changes anything on LinkedIn, and never edits or deletes an app send. A scheduled routine's guarded store refuses the sync, so a
 * routine records and confirms nothing. It records a `reply_logged` for a new inbound message (once per message), which is what the reply stats count.
 */
export async function checkReplies(deps: Deps, input: { personId: string; campaignId?: string }) {
  if (typeof input.personId !== 'string' || input.personId.trim() === '') {
    throw new AppError('INVALID_INPUT', 'check_replies reads one person at a time', 'Pass the personId of the conversation you want to open. Opening a thread marks it as read on LinkedIn, so there is no bulk mode.');
  }
  const person = deps.store.getPerson(input.personId);
  if (person.relationship !== 'connected') {
    throw new AppError('NOT_CONNECTED', 'this person is not a confirmed connection, so there is no conversation to read', 'Run check_accepted_connections to confirm the connection first. Nothing was opened.');
  }
  const lastOkSend = () => deps.store.listInteractions({
    personId: person.id,
    type: 'message_sent',
    ...(input.campaignId ? { campaignId: input.campaignId } : {}),
  }).filter((interaction) => interaction.outcome === 'ok')
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
    .at(-1);

  const threads: Array<Record<string, unknown>> = [];
  const failed: Array<{ personId: string; code: string; message: string }> = [];
  try {
    const stored = person.thread?.messages ?? [];
    // Taken before the read: a day heading read just before midnight must not be resolved after it.
    const now = deps.now();
    // Scroll back to the top within the existing caps. Stopping at the stored anchor hid messages sent outside the app that sat before it:
    // the merge never saw them, so they were never recorded. A store that cannot keep the sync (a scheduled routine's guarded store) still
    // reads the visible window alone, as the old single-window read did, instead of scrolling to the caps and discarding the result.
    const read = deps.store.canSyncThread === false
      ? await deps.browser.readThreadFull(person.profileSlug, person.name)
      : await deps.browser.readThreadFull(person.profileSlug, person.name, {});
    const merge = mergeConversation(
      stored,
      read.messages,
      deps.store.listInteractions({ personId: person.id, type: 'message_sent' }),
      { reachedTop: read.reachedTop },
    );
    const before = deps.store.raw();
    const confirmable = confirmableSend(person.id, merge.messages, read.messages, before.interactions, before.approvals, now, { messages: stored, readAt: person.thread?.readAt });

    // LinkedIn is the source for the mirror. A scheduled routine's guarded store refuses this write: the read still returns its
    // messages and logs the reply, but nothing is recorded, confirmed or kept, and the stored thread is left exactly as it was (a new
    // `readAt` would hide the reply the routine flagged). The routine only notes that it checked, so it does not reopen the thread every run.
    let recorded: number | undefined;
    let sync: ConversationSyncSummary | undefined;
    const counts = {
      anchored: merge.anchor.found,
      gap: merge.gap,
      newMessages: countNewMessages(stored.length, merge),
      removed: merge.removed.length,
    };
    try {
      recorded = deps.store.applyConversationSync(person.id, merge).recorded;
    } catch (err) {
      if (!(err instanceof AppError) || err.code !== 'SCHEDULER_CANNOT_SEND') throw err;
      try {
        deps.store.markThreadChecked(person.id);
      } catch {
        // Only a convenience for the routine's candidate list: the read does not fail over it.
      }
      sync = { refused: true as const, ...counts, externalSends: 0, confirmedSends: 0 };
    }

    let confirmedSends = 0;
    if (recorded !== undefined && confirmable !== undefined) {
      try {
        const interaction = deps.store.confirmUnconfirmedMessage(confirmable.id, 'conversation');
        confirmedSends = 1;
        settleConfirmedSend(deps, interaction, 'check_replies', 'conversation');
      } catch {
        // Left unconfirmed: the sync still stands and the read does not fail.
      }
    }
    if (recorded !== undefined) sync = { ...counts, externalSends: recorded, confirmedSends };

    // The merged mirror: what the person's thread now holds, or would hold when a guarded store refused to save it.
    const messages = merge.messages;
    const last = lastOkSend();
    const lastOut = messages.map((message) => message.direction).lastIndexOf('out');
    const newReplies = (lastOut === -1 ? messages : messages.slice(lastOut + 1))
      .filter((message) => message.direction === 'in');
    // A reply the user can see is a reply for the stats. Logged once per inbound message: reading the same
    // thread again finds the same latest message and its key, and logs nothing. The key does not depend on how far
    // back the read went, and a reply logged under the older ordinal key still counts as logged.
    let replyLogged = false;
    if (newReplies.length > 0) {
      const latestIn = messages.map((message) => message.direction).lastIndexOf('in');
      const latest = messages[latestIn] as ThreadMessage;
      const threadKey = latest.id !== undefined ? syncedReplyKey(latest) : inboundMessageKey(messages, latestIn);
      const already = replyAlreadyLogged(deps.store.listInteractions({ personId: person.id, type: 'reply_logged' }), latest);
      if (!already) {
        const logCampaignId = input.campaignId ?? last?.campaignId;
        deps.store.appendInteraction({ type: 'reply_logged', personId: person.id, threadKey, ...(logCampaignId ? { campaignId: logCampaignId } : {}) });
        if (logCampaignId && deps.store.getTarget(logCampaignId, person.id)) deps.store.updateTargetStatus(logCampaignId, person.id, 'replied');
        replyLogged = true;
      }
    }
    threads.push({
      personId: person.id,
      person: deps.store.getPerson(person.id),
      replyLogged,
      campaignId: input.campaignId ?? last?.campaignId ?? null,
      lastOutboundAt: last?.at ?? null,
      messages,
      newReplies,
      needsReply: newReplies.length > 0,
      ...(sync !== undefined ? { sync } : {}),
    });
  } catch (err) {
    failed.push({
      personId: person.id,
      code: err instanceof AppError ? err.code : 'SELECTOR_FAILED',
      message: err instanceof Error ? err.message : 'the thread could not be read',
    });
  }
  return { checked: 1, threads, failed };
}

/**
 * Repair earlier message sends that ended unconfirmed, for the ones the Messaging list proves (see
 * `matchConfirmedSends`). A person whose repair fails stays unconfirmed (a scheduled routine's guarded store
 * refuses it, for one), and the rest carry on: nothing here may stop reply detection.
 */
function confirmUnconfirmedSends(deps: Deps, rows: InboxRow[]) {
  const state = deps.store.raw();
  const matched = matchConfirmedSends(rows, state.people, state.interactions, state.approvals);
  const confirmedSends: { personId: string; name: string }[] = [];
  const stillUnconfirmed = [...matched.stillUnconfirmed];
  for (const send of matched.confirmed) {
    let interaction: Interaction;
    try {
      interaction = deps.store.confirmUnconfirmedMessage(send.interactionId);
    } catch {
      stillUnconfirmed.push({ personId: send.personId, name: send.name });
      continue;
    }
    confirmedSends.push({ personId: send.personId, name: send.name });
    settleConfirmedSend(deps, interaction, 'check_inbox', 'inbox');
  }
  return { confirmedSends, stillUnconfirmed };
}

/**
 * Look at the Messaging list for new replies from people you track, without opening any conversation, so
 * nothing is marked as read. It also confirms unconfirmed message sends the list proves. Each new reply is saved as `reply_detected` with the snippet LinkedIn shows.
 * Conversations that do not match a connected person you have messaged are dropped, never stored or returned.
 */
export async function checkInbox(deps: Deps, _input: Record<string, never>) {
  const rows = await deps.browser.readInboxList();
  // An empty list is far more likely a page that did not render than an inbox with no conversations, and
  // reporting "nothing new" would hide that. Say so instead.
  if (rows.length === 0) {
    throw new AppError('SELECTOR_FAILED', 'no conversations were read from the Messaging list', 'Run check_inbox again. If it keeps coming back empty, open LinkedIn and check that the Messaging list under Focused shows conversations.');
  }
  const { confirmedSends, stillUnconfirmed } = confirmUnconfirmedSends(deps, rows);
  // Read after the repair, so reply matching never works from a snapshot the confirmation just changed.
  const state = deps.store.raw();
  const { detections, ambiguous } = matchInboxReplies(rows, state.people, state.interactions, state.targets);
  const newReplies = detections.map((detection) => {
    deps.store.appendInteraction({
      type: 'reply_detected', personId: detection.personId,
      ...(detection.campaignId !== undefined ? { campaignId: detection.campaignId } : {}),
      text: detection.snippet, dateLabel: detection.dateLabel,
    });
    return { personId: detection.personId, name: deps.store.getPerson(detection.personId).name, snippet: detection.snippet, dateLabel: detection.dateLabel };
  });
  return { checked: rows.length, newReplies, ambiguous, confirmedSends, stillUnconfirmed };
}

function rerankTargets(deps: Deps, person: Person): void {
  for (const row of deps.store.listTargets().filter((candidate) => candidate.person.id === person.id)) {
    const campaign = deps.store.getCampaign(row.target.campaignId);
    const score = rankPerson({ headline: person.headline, degree: person.degree, mutualConnections: person.mutualConnections, roleTitle: campaign.roleTitle });
    deps.store.upsertTarget(campaign.id, person.id, score.total, score);
  }
}

export async function refreshPeople(deps: Deps, input: { campaignId?: string; personIds?: string[]; limit?: number }) {
  const limit = Math.min(Math.max(input.limit ?? 10, 1), 50);
  const selected = input.personIds
    ? input.personIds.map((id) => deps.store.getPerson(id))
    : input.campaignId
      ? deps.store.listTargets({ campaignId: input.campaignId }).map((row) => row.person)
      : deps.store.listPeople();
  const unique = [...new Map(selected.map((person) => [person.id, person])).values()].slice(0, limit);

  const refreshed: Array<{ personId: string; company: string; companyChangedFrom: string | null }> = [];
  const failed: Array<{ personId: string; code: string; message: string }> = [];
  for (const [index, person] of unique.entries()) {
    if (index > 0) await awaitDelay(deps.store.getSettings(), deps.sleep, deps.random);
    try {
      const raw = await deps.browser.getProfile(person.profileSlug);
      const result = deps.store.applyProfileRefresh(person.id, raw, deps.now());
      // The refresh is where mutual connections (and a changed headline or degree) first become known:
      // score the person again so the ranking uses them, in every campaign they are a target of.
      rerankTargets(deps, result.person);
      if (result.companyChangedFrom !== null) {
        deps.store.appendInteraction({
          type: 'note', personId: person.id,
          text: `Company changed from ${result.companyChangedFrom} → ${result.person.company}`,
        });
      }
      refreshed.push({
        personId: person.id,
        company: result.person.company,
        companyChangedFrom: result.companyChangedFrom,
      });
    } catch (err) {
      failed.push({
        personId: person.id,
        code: err instanceof AppError ? err.code : 'SELECTOR_FAILED',
        message: err instanceof Error ? err.message : 'the profile could not be read',
      });
    }
  }
  return { checked: unique.length, refreshed, failed };
}

export type UnknownOutcome = 'requested' | 'connected' | 'not_sent' | 'not_reached_out' | 'email_required';

export async function resolveUnknown(deps: Deps, input: {
  personId: string; campaignId?: string; outcome: UnknownOutcome; note?: string;
}) {
  const person = deps.store.getPerson(input.personId);
  const target = input.campaignId
    ? deps.store.getTarget(input.campaignId, person.id)
    : deps.store.listTargets().find((row) => row.person.id === person.id)?.target;
  if (!target) {
    throw new AppError('NOT_FOUND', `no target exists for ${person.name}`, 'Add this person to a campaign first.');
  }
  if (target.status !== 'unknown') {
    throw new AppError(
      'INVALID_INPUT',
      `this target is "${target.status}", not "unknown"`,
      'resolve_unknown is only for targets left ambiguous by an unconfirmed write. Use check_accepted_connections for pending invitations.',
      { targetStatus: target.status },
    );
  }
  const next = input.outcome === 'not_sent' ? 'not_reached_out' : input.outcome;
  deps.store.updateTargetStatus(target.campaignId, person.id, next);
  if (input.outcome === 'connected') {
    deps.store.setPersonRelationship(person.id, 'connected', 1);
    deps.store.appendInteraction({ type: 'accept_detected', personId: person.id, campaignId: target.campaignId });
  } else if (input.outcome === 'requested') {
    deps.store.setPersonRelationship(person.id, 'pending');
  }
  deps.store.appendInteraction({
    type: 'note', personId: person.id, campaignId: target.campaignId,
    text: `Resolved unknown as ${input.outcome}${input.note ? `: ${input.note}` : ''}`,
  });
  return {
    target: deps.store.getTarget(target.campaignId, person.id),
    person: deps.store.getPerson(person.id),
  };
}

/**
 * The conversation to write a reply from: the whole thread as last read, its overall sentiment, and any reply seen
 * in the inbox list after that. Null when there is nothing to go on. With only a preview it says to read the thread
 * first, so a reply is never written from a snippet alone.
 */
function conversationFor(deps: Deps, person: Person) {
  const detected = deps.store.listInteractions({ personId: person.id, type: ['reply_detected'] })
    .filter((interaction) => interaction.text !== undefined)
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))[0];
  const thread = person.thread;
  const newer = detected !== undefined && (thread === undefined || detected.at > thread.readAt) ? detected : undefined;
  if (thread === undefined && newer === undefined) return null;
  return {
    threadRead: thread !== undefined,
    readAt: thread?.readAt ?? null,
    sentiment: thread?.sentiment ?? null,
    messages: thread?.messages ?? [],
    newerPreview: newer === undefined ? null : { text: newer.text ?? '', dateLabel: newer.dateLabel ?? null, at: newer.at },
    ...(thread === undefined ? { advice: 'Only a preview of the latest message is known. Run check_replies for this person to read the whole thread before drafting.' } : {}),
  };
}

export const REFRESH_MODES = ['auto', 'force', 'never'] as const;

/**
 * `refresh` defaults to 'never' (pure, stored data only, no browser). 'auto' re-reads the person's
 * profile only when stored context is stale; 'force' always does. A failed read leaves stored context as is.
 * The packet's `person` carries no raw employment/posts: that text appears only in `personContext`.
 */
export async function getOutreachContext(deps: Deps, input: { personId: string; campaignId?: string; refresh?: (typeof REFRESH_MODES)[number] }) {
  const mode = input.refresh ?? 'never';
  const stored = mode === 'never'
    ? deps.store.getPerson(input.personId)
    : await refreshPersonContext(deps, input.personId, mode === 'force' ? { force: true } : {});
  const { employment: _e, recentPosts: _p, contextRefreshedAt: _c, contextAttemptedAt: _a, ...person } = stored;
  const campaign = input.campaignId
    ? deps.store.getCampaign(input.campaignId)
    : (() => {
      const mine = deps.store.listCampaigns().filter((candidate) => deps.store.getTarget(candidate.id, person.id));
      return mine.find((candidate) => candidate.archivedAt === undefined) ?? mine[0];
    })();
  const target = campaign ? deps.store.getTarget(campaign.id, person.id) : undefined;
  const settings = deps.store.getSettings();
  const now = deps.now();
  return {
    person,
    personContext: buildPersonContext(stored, now),
    campaign: campaign ?? null,
    target: target ?? null,
    profile: deps.store.getProfile(),
    followUp: followUpStatus({
      person,
      ...(campaign ? { campaignId: campaign.id } : {}),
      interactions: deps.store.listInteractions({ personId: person.id }),
      settings,
      now,
    }),
    conversation: conversationFor(deps, person),
    priorMessages: deps.store.listInteractions({ personId: person.id, type: ['invite_sent', 'message_sent', 'message_external'] })
      .map((interaction) => ({ type: interaction.type, text: interaction.text, at: interaction.at, variant: interaction.variant })),
    variants: deps.store.listVariants(),
    limits: { noteMaxChars: settings.noteMaxChars, messageMaxChars: settings.messageMaxChars },
    relationship: person.relationship,
    pacing: {
      invite: evaluatePacing('invite', deps.store, settings, now, campaign ? { campaignId: campaign.id } : {}),
      message: evaluatePacing('message', deps.store, settings, now, campaign ? { campaignId: campaign.id } : {}),
    },
  };
}

/** One stored person with their campaigns, notes, interaction timeline and saved thread. Stored data only: no browser. */
export async function getPerson(deps: Deps, input: { personId: string }) {
  deps.store.getPerson(input.personId);
  return personDetailPayload(deps.store.raw(), input.personId);
}

export async function setPersonNote(deps: Deps, input: { personId: string; note: string }) {
  return deps.store.setPersonNote(input.personId, input.note);
}

/**
 * Omit personId to list who is currently sitting on the "Accepted, say hi"
 * panel. Pass personId to clear one of them off it: this moves their target
 * to not_reached_out, the same status the dashboard's own clear action uses,
 * so they stop being asked about in that panel without a message ever
 * having been sent.
 */
export async function clearAcceptedConnection(deps: Deps, input: { personId?: string; campaignId?: string; note?: string }) {
  if (input.personId === undefined) {
    const entries = todayRungs(deps.store.raw(), deps.now()).groups
      .find((group) => group.rung === 'accepted_not_messaged')?.entries ?? [];
    return { accepted: entries };
  }

  const person = deps.store.getPerson(input.personId);
  const target = input.campaignId
    ? deps.store.getTarget(input.campaignId, person.id)
    : deps.store.listTargets().find((row) => row.person.id === person.id)?.target;
  if (!target) {
    throw new AppError('NOT_FOUND', `no target exists for ${person.name}`, 'Add this person to a campaign first.');
  }
  if (ACCEPTED_TERMINAL_STATUSES.includes(target.status)) {
    throw new AppError(
      'INVALID_INPUT',
      `this target is already "${target.status}", so it is not on the Accepted, say hi panel`,
      'clear_accepted_connection is only for a target still open on the Accepted, say hi panel.',
      { targetStatus: target.status },
    );
  }
  deps.store.updateTargetStatus(target.campaignId, person.id, 'not_reached_out');
  deps.store.appendInteraction({
    type: 'note', personId: person.id, campaignId: target.campaignId,
    text: `Cleared from Accepted, say hi${input.note ? `: ${input.note}` : ''}`,
  });
  return {
    target: deps.store.getTarget(target.campaignId, person.id),
    person: deps.store.getPerson(person.id),
  };
}

/**
 * Omit personId to list who is currently due on the "Follow-ups due" panel.
 * Pass personId to clear one of them off it for this due cycle: this writes
 * a followup_cleared interaction, the same marker the dashboard's own clear
 * action uses. Nothing is sent and no status moves, since a follow-up is
 * derived, not stored; the person reappears once another follow-up becomes due.
 */
export async function clearFollowUp(deps: Deps, input: { personId?: string; campaignId?: string }) {
  if (input.personId === undefined) {
    const entries = todayRungs(deps.store.raw(), deps.now()).groups
      .find((group) => group.rung === 'followups_due')?.entries ?? [];
    return { due: entries };
  }

  const person = deps.store.getPerson(input.personId);
  const target = input.campaignId
    ? deps.store.getTarget(input.campaignId, person.id)
    : deps.store.listTargets().find((row) => row.person.id === person.id)?.target;
  if (!target) {
    throw new AppError('NOT_FOUND', `no target exists for ${person.name}`, 'Add this person to a campaign first.');
  }
  const status = followUpStatus({
    person, campaignId: target.campaignId,
    interactions: deps.store.listInteractions({ personId: person.id }),
    settings: deps.store.getSettings(), now: deps.now(),
  });
  if (!status.due) {
    throw new AppError(
      'INVALID_INPUT',
      `no follow-up is due for ${person.name}`,
      'clear_follow_up is only for a target currently due on the Follow-ups due panel.',
      { reason: status.reason },
    );
  }
  deps.store.appendInteraction({ type: 'followup_cleared', personId: person.id, campaignId: target.campaignId });
  // followUpStatus itself is unaware of the clear (the suppression lives in the rung filter),
  // so it would still report "due" right after this call — returning it here would read as
  // the clear having failed. The person's absence from the next list() is the real signal.
  return { person: deps.store.getPerson(person.id), campaignId: target.campaignId };
}

export function registerDiscoveryTools(server: McpServer, deps: Deps): void {
  registerTool(server, deps, 'auth_status', 'Check whether the stored LinkedIn session is usable.', z.object({}), authStatus);
  registerTool(server, deps, 'search_people', 'Search LinkedIn for people at a company and rank them. Read-only. 1st, 2nd and 3rd-degree people are kept by default; pass includeConnections, includeSecondDegree or includeThirdDegree as false to drop a degree. droppedByDegree counts who the filter removed.', z.object({
    campaignId: z.string().optional(), company: z.string().optional(), roleTitle: z.string().optional(),
    includeConnections: z.boolean().optional(), includeSecondDegree: z.boolean().optional(), includeThirdDegree: z.boolean().optional(), limit: z.number().int().min(1).max(100).optional(),
  }), searchPeople);
  registerTool(server, deps, 'list_targets', 'List ranked targets for a campaign.', z.object({
    campaignId: z.string(), status: z.enum(['new', 'requested', 'connected', 'not_reached_out', 'messaged', 'replied', 'skipped', 'unknown', 'email_required']).optional(),
    minScore: z.number().optional(), limit: z.number().int().min(1).optional(),
  }), listTargets);
  registerTool(server, deps, 'list_connections', 'Run a live LinkedIn people search through the shared browser for your 1st-degree connections at a company, save the people it finds, and return them with when you last had contact. This is not a read of stored data (use list_targets or get_person for that); it takes a turn in the browser queue. Read-only on LinkedIn.', z.object({
    company: z.string(), campaignId: z.string().optional(),
  }), listConnections);
  registerTool(server, deps, 'check_accepted_connections', 'Refresh pending invitations and report who accepted. Without limit, every pending target is checked in one browser hold. An optional limit caps the targets checked (least recently verified first) and notChecked says how many were left for later. since is an ISO date that keeps only invitations sent on or after it.', z.object({
    campaignId: z.string().optional(), since: z.string().optional(), limit: z.number().int().min(1).max(100).optional(),
  }), checkAcceptedConnections);
  registerTool(server, deps, 'get_outreach_context', 'Everything needed to draft: person, campaign JD, profile, follow-up state, the conversation (whole saved thread, overall sentiment, any newer preview), your sent messages, variants, limits, and pacing.', z.object({
    personId: z.string(), campaignId: z.string().optional(),
    refreshContext: z.enum(REFRESH_MODES).default('auto').describe("Default 'auto': may read the person's profile and recent activity from LinkedIn (read-only) when stored context is stale. 'force' always re-reads; 'never' uses stored data only."),
  }), (d, input) => getOutreachContext(d, { personId: input.personId, ...(input.campaignId ? { campaignId: input.campaignId } : {}), refresh: input.refreshContext }));
  registerTool(server, deps, 'check_inbox', 'Look at the LinkedIn Messaging list (the Focused inbox only) for new replies from connected people you track (messaged, or a campaign target). Read-only and does NOT open any conversation, so nothing is marked as read. Returns who replied and the latest snippet only; it also repairs an earlier message send left unconfirmed when the list proves the message is there (the latest message in that one-to-one conversation is yours and matches the text), and reports it in confirmedSends, with stillUnconfirmed listing sends it could not prove, which it never marks as not sent; conversations that do not match a tracked person are discarded. Follow up with check_replies for ONE person when the user wants to read and answer.', z.object({}), checkInbox);
  registerTool(server, deps, 'check_replies', 'Open ONE connected person\'s conversation, read it back to the start within the read caps, sync it to the shared history (messages sent outside the app are recorded as sent from outside), and return the inbound messages since your last message. Opening the thread marks it as read on LinkedIn, so personId is required and there is no bulk mode: only call this for a person the user wants to answer now. It sends nothing. It saves the merged conversation on that person so the dashboard shows the whole conversation, and it records the reply (reply_logged, once per inbound message, so re-reading does not double count; replyLogged says whether it just did), so you do not need log_reply for the same message. Rate the whole thread with rate_thread.', checkRepliesSchema, checkReplies);
  registerTool(server, deps, 'get_person', 'Read one stored person by their internal id: profile, notes, the campaigns they are a target in, the interaction timeline and the saved conversation from the last check_replies. Reads stored data only and never opens LinkedIn (get_outreach_context is the drafting view and may browse).', z.object({ personId: z.string() }), getPerson);
  registerTool(server, deps, 'set_person_note', 'Store a personalization hook about a person.', z.object({
    personId: z.string(), note: z.string(),
  }), setPersonNote);
  registerTool(server, deps, 'refresh_people', 'Re-read stored profiles and record job/company changes. Paced and read-only.', z.object({
    campaignId: z.string().optional(), personIds: z.array(z.string()).optional(),
    limit: z.number().int().min(1).max(50).optional(),
  }), refreshPeople);
  registerTool(server, deps, 'resolve_unknown', 'Resolve a target left "unknown" by an unconfirmed send, after checking LinkedIn yourself.', z.object({
    personId: z.string(), campaignId: z.string().optional(),
    outcome: z.enum(['requested', 'connected', 'not_sent', 'not_reached_out', 'email_required']),
    note: z.string().optional(),
  }), resolveUnknown);
  registerTool(server, deps, 'clear_accepted_connection', 'Omit personId to list everyone on the "Accepted, say hi" dashboard panel. Pass personId to clear one of them off it (moves their target to not_reached_out), for when you have decided not to message them.', z.object({
    personId: z.string().optional(), campaignId: z.string().optional(), note: z.string().optional(),
  }), clearAcceptedConnection);
  registerTool(server, deps, 'clear_follow_up', 'Omit personId to list everyone currently due on the "Follow-ups due" dashboard panel. Pass personId to clear one of them off it for this due cycle, without sending anything.', z.object({
    personId: z.string().optional(), campaignId: z.string().optional(),
  }), clearFollowUp);
}
