import { randomUUID } from 'node:crypto';
import { AppError } from '../errors.js';
import type { ClientName } from '../http/clients.js';
import { computeNextRun } from '../scheduler/schedule.js';
import type {
  ContextFact, DraftContextSnapshot, Notification, RoutineName, ScheduledTask, SideEffect, TaskRun,
} from '../types.js';
import type { StateDoc } from './state.js';

export type TaskSchedule = ScheduledTask['schedule'];

export interface CreateTaskInput {
  routine: RoutineName;
  schedule: TaskSchedule;
  /** Defaults to true. A reply_review task must acknowledge its side effect first. */
  enabled?: boolean;
  acknowledgedSideEffects?: SideEffect[];
  createdBy: ClientName | 'dashboard';
}

export interface UpdateTaskPatch {
  schedule?: TaskSchedule;
  enabled?: boolean;
  acknowledgedSideEffects?: SideEffect[];
  lastRunAt?: string;
  nextRunAt?: string;
}

export interface StartRunInput {
  taskId: string;
  idempotencyKey: string;
  attempt?: number;
}

export interface FinishRunInput {
  status: Exclude<TaskRun['status'], 'running'>;
  summary?: string;
  error?: string;
  personIds?: string[];
  draftIds?: string[];
  /** With status 'delayed': when the scheduler should try this run again. */
  retryAt?: string;
  /** With status 'delayed': the next resume repeats this attempt instead of counting a new one. */
  resumeKeepsAttempt?: boolean;
}

export interface AddNotificationInput {
  message: string;
  taskRunId?: string;
  delivery?: Notification['delivery'];
}

export interface SaveContextSnapshotInput {
  personId: string;
  draftApprovalId?: string;
  facts: ContextFact[];
}

export const sideEffectsFor = (routine: RoutineName): SideEffect[] => (routine === 'reply_review' ? ['marks_thread_read'] : []);

function validateSchedule(schedule: TaskSchedule): void {
  const ok = schedule.kind === 'daily'
    && Number.isInteger(schedule.hour) && schedule.hour >= 0 && schedule.hour <= 23
    && Number.isInteger(schedule.minute) && schedule.minute >= 0 && schedule.minute <= 59;
  if (!ok) throw new AppError('INVALID_INPUT', 'Invalid task schedule.', 'Use a daily schedule with hour 0-23 and minute 0-59.');
}

function assertCanEnable(task: Pick<ScheduledTask, 'routine' | 'enabled' | 'sideEffects' | 'acknowledgedSideEffects'>): void {
  if (!task.enabled) return;
  const missing = task.sideEffects.filter((effect) => !task.acknowledgedSideEffects.includes(effect));
  if (missing.length > 0) {
    throw new AppError(
      'INVALID_INPUT',
      `A ${task.routine} task cannot be enabled until its side effects are acknowledged: ${missing.join(', ')}.`,
      `Acknowledge ${missing.join(', ')} (reply_review marks threads as read on LinkedIn), then enable the task.`,
      { missing },
    );
  }
}

/** One enabled task per routine: two would run the same routine twice a day and double its browser work. */
function assertNoEnabledDuplicate(doc: StateDoc, task: Pick<ScheduledTask, 'id' | 'routine' | 'enabled'>): void {
  if (!task.enabled) return;
  const existing = doc.scheduledTasks.find((t) => t.enabled && t.routine === task.routine && t.id !== task.id);
  if (!existing) return;
  throw new AppError(
    'INVALID_INPUT',
    `An enabled ${task.routine} task already exists (${existing.id}).`,
    `Cancel or disable the existing ${task.routine} task ${existing.id} first.`,
    { existingTaskId: existing.id },
  );
}

function findTask(doc: StateDoc, id: string): ScheduledTask {
  const found = doc.scheduledTasks.find((t) => t.id === id);
  if (!found) throw new AppError('NOT_FOUND', `No scheduled task with id ${id}`, 'Call list_tasks to see valid ids.');
  return found;
}

export function createTask(doc: StateDoc, input: CreateTaskInput, now: Date): ScheduledTask {
  validateSchedule(input.schedule);
  const task: ScheduledTask = {
    id: `task_${randomUUID()}`,
    routine: input.routine,
    schedule: { ...input.schedule },
    enabled: input.enabled ?? true,
    sideEffects: sideEffectsFor(input.routine),
    acknowledgedSideEffects: [...(input.acknowledgedSideEffects ?? [])],
    createdBy: input.createdBy,
    nextRunAt: computeNextRun(input.schedule, now, doc.settings.timezone).toISOString(),
  };
  assertCanEnable(task);
  assertNoEnabledDuplicate(doc, task);
  doc.scheduledTasks.push(task);
  return task;
}

export function updateTask(doc: StateDoc, id: string, patch: UpdateTaskPatch, now: Date): ScheduledTask {
  const task = findTask(doc, id);
  const next: ScheduledTask = { ...task };
  if (patch.schedule) {
    validateSchedule(patch.schedule);
    next.schedule = { ...patch.schedule };
    next.nextRunAt = computeNextRun(next.schedule, now, doc.settings.timezone).toISOString();
  }
  if (patch.enabled !== undefined) next.enabled = patch.enabled;
  const enabling = patch.enabled === true && !task.enabled;
  if (patch.acknowledgedSideEffects) next.acknowledgedSideEffects = [...patch.acknowledgedSideEffects];
  if (patch.lastRunAt !== undefined) next.lastRunAt = patch.lastRunAt;
  if (patch.nextRunAt !== undefined) next.nextRunAt = patch.nextRunAt;
  assertCanEnable(next);
  // Only turning a task on can create a duplicate. Bookkeeping patches (nextRunAt, lastRunAt, schedule)
  // must never fail because of a duplicate that state already held before the rule existed.
  if (enabling) assertNoEnabledDuplicate(doc, next);
  Object.assign(task, next);
  return task;
}

/** Remove a task and its run history. Refused while a run is in flight; notifications it wrote are kept. */
export function deleteTask(doc: StateDoc, id: string): ScheduledTask {
  const task = findTask(doc, id);
  if (doc.taskRuns.some((run) => run.taskId === id && run.status === 'running')) {
    throw new AppError('IN_FLIGHT', 'That task is running right now.', 'Wait for the run to finish, then delete it.');
  }
  doc.scheduledTasks = doc.scheduledTasks.filter((t) => t.id !== id);
  doc.taskRuns = doc.taskRuns.filter((run) => run.taskId !== id);
  return task;
}

export function startRun(doc: StateDoc, input: StartRunInput, now: Date): TaskRun {
  findTask(doc, input.taskId);
  if (doc.taskRuns.some((r) => r.idempotencyKey === input.idempotencyKey)) {
    throw new AppError(
      'IN_FLIGHT',
      `A run with idempotency key ${input.idempotencyKey} already exists.`,
      'This occurrence was already started; do not run it again.',
      { idempotencyKey: input.idempotencyKey },
    );
  }
  const run: TaskRun = {
    id: `run_${randomUUID()}`,
    taskId: input.taskId,
    idempotencyKey: input.idempotencyKey,
    startedAt: now.toISOString(),
    status: 'running',
    attempt: input.attempt ?? 1,
    personIds: [],
    draftIds: [],
  };
  doc.taskRuns.push(run);
  return run;
}

export function finishRun(doc: StateDoc, id: string, input: FinishRunInput, now: Date): TaskRun {
  const run = doc.taskRuns.find((r) => r.id === id);
  if (!run) throw new AppError('NOT_FOUND', `No task run with id ${id}`, 'Start a run before finishing it.');
  run.status = input.status;
  run.endedAt = now.toISOString();
  if (input.status === 'delayed' && input.retryAt !== undefined) run.retryAt = input.retryAt;
  else delete run.retryAt;
  if (input.status === 'delayed' && input.resumeKeepsAttempt === true) run.resumeKeepsAttempt = true;
  else delete run.resumeKeepsAttempt;
  if (input.summary !== undefined) run.summary = input.summary;
  if (input.error !== undefined) run.error = input.error;
  if (input.personIds) run.personIds = [...input.personIds];
  if (input.draftIds) run.draftIds = [...input.draftIds];
  const task = doc.scheduledTasks.find((t) => t.id === run.taskId);
  if (task) task.lastRunAt = run.endedAt;
  return run;
}

/** Put a delayed run back to 'running' for its next attempt (same run, same idempotency key). */
export function resumeRun(doc: StateDoc, id: string, now: Date): TaskRun {
  const run = doc.taskRuns.find((r) => r.id === id);
  if (!run) throw new AppError('NOT_FOUND', `No task run with id ${id}`, 'Start a run before resuming it.');
  if (run.status !== 'delayed') {
    throw new AppError('IN_FLIGHT', `Task run ${id} is ${run.status}, not delayed.`, 'Only a delayed run can be retried.', { runId: id });
  }
  run.status = 'running';
  if (run.resumeKeepsAttempt !== true) run.attempt += 1;
  delete run.resumeKeepsAttempt;
  run.startedAt = now.toISOString();
  delete run.retryAt;
  delete run.endedAt;
  delete run.error;
  return run;
}

export function addNotification(doc: StateDoc, input: AddNotificationInput, now: Date): Notification {
  const notification: Notification = {
    id: `ntf_${randomUUID()}`,
    message: input.message,
    createdAt: now.toISOString(),
    ...(input.taskRunId !== undefined ? { taskRunId: input.taskRunId } : {}),
    ...(input.delivery ? { delivery: input.delivery } : {}),
  };
  doc.notifications.push(notification);
  return notification;
}

export function markNotification(doc: StateDoc, id: string, as: 'read' | 'dismissed', now: Date): Notification {
  const found = doc.notifications.find((n) => n.id === id);
  if (!found) throw new AppError('NOT_FOUND', `No notification with id ${id}`, 'Call list_notifications to see valid ids.');
  const stamp = now.toISOString();
  if (as === 'read') found.readAt ??= stamp;
  else found.dismissedAt ??= stamp;
  return found;
}

export function saveContextSnapshot(doc: StateDoc, input: SaveContextSnapshotInput, now: Date): DraftContextSnapshot {
  const snapshot: DraftContextSnapshot = {
    id: `ctx_${randomUUID()}`,
    personId: input.personId,
    ...(input.draftApprovalId !== undefined ? { draftApprovalId: input.draftApprovalId } : {}),
    createdAt: now.toISOString(),
    facts: input.facts.map((fact) => ({ ...fact })),
  };
  doc.draftContexts.push(snapshot);
  return snapshot;
}
