import type { Deps } from '../deps.js';
import { AppError } from '../errors.js';
import { pacingStatus, todayRungs, unsentPreparedDraft } from '../domain/analytics.js';
import { awaitDelay } from '../domain/pacing.js';
import { DAY_MS } from '../config.js';
import { checkAcceptedConnections, checkInbox, checkReplies } from '../tools/discovery.js';
import { prepareFollowUp, prepareMessage } from '../tools/actions.js';
import type { Interaction, RoutineName, VariantStage } from '../types.js';
import type { Routine } from './runner.js';
import { isSchedulerSkipNote, SCHEDULER_SKIP_MARKER } from '../shared/markers.js';

/** Produces draft text for one person at one stage. Injected so the routines never depend on a model client. */
export type DraftFn = (personId: string, stage: VariantStage) => Promise<string>;

const MAX_THREADS_PER_RUN = 10;
/** Each relationship check is a profile visit under one browser hold, so a run checks at most this many. */
const MAX_CONNECTION_CHECKS_PER_RUN = 10;
const MAX_DRAFTS_PER_RUN = 5;
/** Drafting calls a model, so failures are bounded too: a run never makes more than this many attempts. */
const MAX_DRAFT_ATTEMPTS = 10;
const MAX_PERSON_IDS = 25;

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);
const unique = (ids: string[]): string[] => [...new Set(ids)];

function dueFollowUps(deps: Deps, now: Date) {
  return todayRungs(deps.store.raw(), now).groups.find((group) => group.rung === 'followups_due')?.entries ?? [];
}

function acceptedEntries(deps: Deps, now: Date) {
  return todayRungs(deps.store.raw(), now).groups.find((group) => group.rung === 'accepted_not_messaged')?.entries ?? [];
}

/**
 * Person ids that already have a current message draft (prepared, never sent, never cleared), by the same rule
 * the dashboard uses. A draft waits on the owner until it is sent or cleared, and
 * re-drafting it every run would pile up drafts for the same people.
 */
function peopleWithCurrentDraft(deps: Deps): Set<string> {
  const byPerson = new Map<string, Interaction[]>();
  for (const i of deps.store.raw().interactions) {
    if (i.personId === undefined) continue;
    const list = byPerson.get(i.personId);
    if (list) list.push(i); else byPerson.set(i.personId, [i]);
  }
  const ids = new Set<string>();
  for (const [personId, history] of byPerson) if (unsentPreparedDraft(history, 'message')) ids.add(personId);
  return ids;
}

const connectionReview: Routine = async ({ deps }) => {
  const result = await checkAcceptedConnections(deps, { limit: MAX_CONNECTION_CHECKS_PER_RUN });
  const people = result.newlyConnected.map((entry) => entry.person.id);
  const n = people.length;
  return {
    summary: `${n} new ${plural(n, 'acceptance', 'acceptances')}; ${result.stillPending.length} still pending`
      + `${result.notChecked > 0 ? `; ${result.notChecked} not checked this run` : ''}`,
    personIds: people.slice(0, MAX_PERSON_IDS),
    ...(n > 0 ? { notify: `${n} new ${plural(n, 'connection', 'connections')} accepted` } : {}),
  };
};

const replyReview: Routine = async ({ deps, task }) => {
  if (!task.acknowledgedSideEffects.includes('marks_thread_read')) {
    throw new AppError(
      'INVALID_INPUT',
      'reply_review opens conversations, which marks them read on LinkedIn, and this task has not acknowledged marks_thread_read',
      'Acknowledge the marks_thread_read side effect on the task, then run it again. Nothing was opened.',
    );
  }
  // The inbox list is read-only. checkInbox records every new reply as reply_detected, so the candidates
  // come from persisted state: connected people whose latest detection is newer than their last thread read.
  // Whatever is beyond this run's cap stays a candidate for the next run.
  await checkInbox(deps, {});
  const latestDetected = new Map<string, string>();
  for (const i of deps.store.raw().interactions) {
    if (i.type !== 'reply_detected' || i.outcome !== 'ok' || i.personId === undefined) continue;
    const prev = latestDetected.get(i.personId);
    if (prev === undefined || i.at > prev) latestDetected.set(i.personId, i.at);
  }
  const candidates = [...latestDetected.entries()]
    .filter(([personId, at]) => {
      const person = deps.store.getPerson(personId);
      // A thread a routine could not keep (its guarded store refuses the sync) is noted in `threadCheckedAt`, so it is not reopened every run.
      const checkedAt = [person.thread?.readAt, person.threadCheckedAt].filter((value): value is string => value !== undefined).sort().at(-1);
      return person.relationship === 'connected' && (checkedAt === undefined || checkedAt < at);
    })
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
    .map(([personId]) => personId);
  const toRead = candidates.slice(0, MAX_THREADS_PER_RUN);
  const needReview: string[] = [];
  let failed = 0;
  for (const [index, personId] of toRead.entries()) {
    if (index > 0) await awaitDelay(deps.store.getSettings(), deps.sleep, deps.random);
    const read = await checkReplies(deps, { personId });
    failed += read.failed.length;
    if (read.threads.some((thread) => thread.needsReply === true)) needReview.push(personId);
  }
  const n = needReview.length;
  const deferred = candidates.length - toRead.length;
  return {
    summary: `${n} ${plural(n, 'reply needs', 'replies need')} review; read ${toRead.length} ${plural(toRead.length, 'thread', 'threads')}`
      + `${failed > 0 ? `, ${failed} unreadable` : ''}${deferred > 0 ? `, ${deferred} left for the next run` : ''}`,
    personIds: needReview,
    ...(n > 0 ? { notify: `${n} ${plural(n, 'reply needs', 'replies need')} your review` } : {}),
  };
};

const followUpReview: Routine = async ({ deps, now }) => {
  const people = unique(dueFollowUps(deps, now).map((entry) => entry.personId).filter((id): id is string => typeof id === 'string'));
  const n = people.length;
  return {
    summary: `${n} ${plural(n, 'follow-up is', 'follow-ups are')} due`,
    personIds: people.slice(0, MAX_PERSON_IDS),
    ...(n > 0 ? { notify: `${n} ${plural(n, 'follow-up is', 'follow-ups are')} due` } : {}),
  };
};

const dailyBriefing: Routine = async ({ deps, now }) => {
  const { rows } = pacingStatus(deps.store.raw(), now);
  const invites = rows.find((row) => row.kind === 'invite');
  const messages = rows.find((row) => row.kind === 'message');
  const pending = deps.store.listApprovals()
    .filter((a) => a.usedAt === undefined && a.canceledAt === undefined).length;
  const active = deps.store.listTasks().filter((t) => t.enabled).length;
  const since = now.getTime() - DAY_MS;
  const problems = deps.store.raw().taskRuns
    .filter((r) => (r.status === 'failed' || r.status === 'delayed') && Date.parse(r.startedAt) >= since).length;
  const message = [
    `Today: ${invites?.today ?? 0}/${invites?.dailyCap ?? 0} invites, ${messages?.today ?? 0}/${messages?.dailyCap ?? 0} messages used`,
    `${pending} ${plural(pending, 'approval', 'approvals')} pending`,
    `${active} active scheduled ${plural(active, 'task', 'tasks')}`,
    `${problems} failed or delayed ${plural(problems, 'run', 'runs')} in the last 24h`,
  ].join('; ');
  return { summary: message, notify: message };
};

const SKIP_MARKER = SCHEDULER_SKIP_MARKER;

/** People a scheduled draft failed for within the last 24 hours; they are not retried until the marker ages out. */
function recentlySkipped(deps: Deps, now: Date): Set<string> {
  const since = new Date(now.getTime() - DAY_MS).toISOString();
  const ids = new Set<string>();
  for (const i of deps.store.raw().interactions) {
    if (i.personId !== undefined && i.at >= since && isSchedulerSkipNote(i)) ids.add(i.personId);
  }
  return ids;
}

function makeDraftGeneration(draft: DraftFn): Routine {
  return async ({ deps, now }) => {
    const haveDraft = peopleWithCurrentDraft(deps);
    const skippedRecently = recentlySkipped(deps, now);
    const work: Array<{ personId: string; campaignId?: string; stage: 'first_message' | 'follow_up' }> = [];
    for (const entry of acceptedEntries(deps, now)) {
      if (entry.personId && !skippedRecently.has(entry.personId) && !haveDraft.has(entry.personId)) work.push({ personId: entry.personId, ...(entry.campaignId ? { campaignId: entry.campaignId } : {}), stage: 'first_message' });
    }
    for (const entry of dueFollowUps(deps, now)) {
      if (entry.personId && !skippedRecently.has(entry.personId) && !haveDraft.has(entry.personId)) work.push({ personId: entry.personId, ...(entry.campaignId ? { campaignId: entry.campaignId } : {}), stage: 'follow_up' });
    }

    const draftIds: string[] = [];
    const personIds: string[] = [];
    const skipReasons = new Map<string, number>();
    let attempts = 0;
    for (const item of work) {
      if (draftIds.length >= MAX_DRAFTS_PER_RUN || attempts >= MAX_DRAFT_ATTEMPTS) break;
      attempts += 1;
      try {
        const text = await draft(item.personId, item.stage);
        const input = { personId: item.personId, text, ...(item.campaignId ? { campaignId: item.campaignId } : {}) };
        // The humanizer gate applies: the draft function runs the humanizer pass, and text that did not pass is refused here (HUMANIZER_REQUIRED), so no sendable approval exists for it.
        const saved = item.stage === 'follow_up' ? await prepareFollowUp(deps, input) : await prepareMessage(deps, input);
        draftIds.push(saved.approvalId);
        personIds.push(item.personId);
      } catch (err) {
        const code = err instanceof AppError ? err.code : 'DRAFT_FAILED';
        skipReasons.set(code, (skipReasons.get(code) ?? 0) + 1);
        // Marker only: the code, never the draft text or the error message.
        deps.store.appendInteraction({
          type: 'note', personId: item.personId, ...(item.campaignId ? { campaignId: item.campaignId } : {}),
          text: `${SKIP_MARKER} (${code})`,
        });
      }
    }
    const n = draftIds.length;
    const skipped = [...skipReasons.values()].reduce((a, b) => a + b, 0);
    const reasons = [...skipReasons.entries()].map(([code, count]) => `${code} x${count}`).join(', ');
    return {
      summary: `${n} ${plural(n, 'draft', 'drafts')} saved for review${skipped > 0 ? `, ${skipped} skipped (${reasons})` : ''}`,
      personIds: personIds.slice(0, MAX_PERSON_IDS),
      draftIds,
      ...(n > 0 ? { notify: `${n} ${plural(n, 'draft is', 'drafts are')} ready for your review` } : {}),
    };
  };
}

/**
 * The five scheduled routines. `deps` is the unguarded process deps, accepted for typing only: every
 * routine works through `ctx.deps`, the send-guarded copy. No routine calls a send tool.
 */
export function buildRoutines(_deps: Deps, draft: DraftFn): Record<RoutineName, Routine> {
  return {
    connection_review: connectionReview,
    reply_review: replyReview,
    follow_up_review: followUpReview,
    daily_briefing: dailyBriefing,
    draft_generation: makeDraftGeneration(draft),
  };
}
