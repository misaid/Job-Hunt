import type { Deps } from '../deps.js';
import type { Browser } from '../browser/adapter.js';
import { AppError } from '../errors.js';
import { runAsRoutine } from '../runtime/browser-mutex.js';
import type { Store } from '../store/repository.js';
import type { InteractionType, RoutineName, ScheduledTask, TaskRun } from '../types.js';
import { computeNextRun } from './schedule.js';

export interface RoutineContext {
  /** Send-guarded: every send path rejects with SCHEDULER_CANNOT_SEND. */
  deps: Deps;
  task: ScheduledTask;
  run: TaskRun;
  now: Date;
}

export interface RoutineResult {
  summary: string;
  personIds?: string[];
  draftIds?: string[];
  /** When set, a notification with this text is created and linked to the run. */
  notify?: string;
}

export type Routine = (ctx: RoutineContext) => Promise<RoutineResult>;

export interface SchedulerOptions {
  tickMs?: number;
  retryDelaysMs?: number[];
}

const DEFAULT_TICK_MS = 30_000;
const DEFAULT_RETRY_DELAYS_MS = [60_000, 300_000, 900_000];
/** A run still 'running' this long after it started, when the scheduler starts, was cut off by a crash. */
const INTERRUPTED_AFTER_MS = 10 * 60_000;

const SEND_INTERACTIONS: readonly InteractionType[] = ['invite_sent', 'message_sent'];
/** Store methods that consume, settle, confirm or cancel an approval (`update` is what `consumeApproval` locks through).
 * Creating an approval (a draft) stays allowed. */
const BLOCKED_STORE_METHODS = new Set<PropertyKey>(['update', 'settleApproval', 'cancelApproval', 'confirmUnconfirmedMessage', 'applyConversationSync', 'replaceAll']);

/** Ids of runs this process is executing right now. A stale-run sweep must never fail one of these. */
const executing = new Set<string>();

function cannotSend(what: string): AppError {
  return new AppError(
    'SCHEDULER_CANNOT_SEND',
    `scheduled routines cannot send: ${what} was refused`,
    'Routines only prepare drafts. Review the draft and send it yourself from the dashboard or a send tool.',
    { attempted: what },
  );
}

function guardBrowser(browser: Browser): Browser {
  return new Proxy(browser, {
    get(target, prop) {
      if (prop === 'sendInvite' || prop === 'sendMessage') {
        return async () => { throw cannotSend(`browser.${prop}`); };
      }
      const value: unknown = Reflect.get(target, prop, target);
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
}

function guardStore(store: Store): Store {
  return new Proxy(store, {
    get(target, prop) {
      if (BLOCKED_STORE_METHODS.has(prop)) {
        return () => { throw cannotSend(`store.${String(prop)}`); };
      }
      // Derived from the same list, so it can never claim a sync this store would refuse: a caller (check_replies) skips the long scroll
      // whose only purpose is a sync that would be thrown away.
      if (prop === 'canSyncThread') return !BLOCKED_STORE_METHODS.has('applyConversationSync');
      if (prop === 'appendInteraction') {
        return (input: Parameters<Store['appendInteraction']>[0]) => {
          if (SEND_INTERACTIONS.includes(input.type)) throw cannotSend(`recording ${input.type}`);
          return target.appendInteraction(input);
        };
      }
      const value: unknown = Reflect.get(target, prop, target);
      // Bound to the real store, so its own methods still reach `update` internally.
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
}

/** A shallow copy of `deps` whose browser and store refuse every send path. `browser` is read live,
 * since activation replaces it in place on the original deps. */
export function sendGuardedDeps(deps: Deps): Deps {
  const store = guardStore(deps.store);
  const guarded = { ...deps, store };
  Object.defineProperty(guarded, 'browser', {
    enumerable: true,
    get: () => guardBrowser(deps.browser),
  });
  return guarded;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function advance(deps: Deps, task: ScheduledTask, now: Date): void {
  const tz = deps.store.getSettings().timezone;
  deps.store.updateTask(task.id, { nextRunAt: computeNextRun(task.schedule, now, tz).toISOString() });
}

async function execute(
  deps: Deps,
  routines: Record<RoutineName, Routine>,
  task: ScheduledTask,
  run: TaskRun,
  now: Date,
  retryDelaysMs: number[],
): Promise<void> {
  const routine = routines[task.routine];
  executing.add(run.id);
  try {
    if (!routine) throw new Error(`no routine registered for ${task.routine}`);
    const result = await runAsRoutine(() => routine({ deps: sendGuardedDeps(deps), task: { ...task }, run: { ...run }, now }));
    deps.store.finishRun(run.id, {
      status: 'ok',
      summary: result.summary,
      ...(result.personIds ? { personIds: result.personIds } : {}),
      ...(result.draftIds ? { draftIds: result.draftIds } : {}),
    });
    // Best effort: a failed notification must not turn a finished run into a failed one.
    if (result.notify) {
      try {
        deps.store.addNotification({ message: result.notify, taskRunId: run.id });
      } catch (err) {
        console.error(`[scheduler] run ${run.id} finished but its notification failed: ${errorText(err)}`);
      }
    }
  } catch (err) {
    if (err instanceof AppError && err.code === 'SHUTTING_DOWN') {
      // Cut off by shutdown, not by anything the routine did: retry on the next start (retryAt = now),
      // keep the slot, and do not count it against the BROWSER_BUSY retries.
      deps.store.finishRun(run.id, { status: 'delayed', error: errorText(err), retryAt: now.toISOString(), resumeKeepsAttempt: true });
      return;
    }
    if (err instanceof AppError && err.code === 'BROWSER_BUSY') {
      const delay = retryDelaysMs[run.attempt - 1];
      if (delay !== undefined) {
        deps.store.finishRun(run.id, { status: 'delayed', error: errorText(err), retryAt: new Date(now.getTime() + delay).toISOString() });
        return; // the slot stays current until the retries conclude
      }
    }
    deps.store.finishRun(run.id, { status: 'failed', error: errorText(err) });
  } finally {
    executing.delete(run.id);
  }
  advance(deps, task, now);
}

async function runTask(
  deps: Deps,
  routines: Record<RoutineName, Routine>,
  taskId: string,
  now: Date,
  retryDelaysMs: number[],
): Promise<void> {
  // Re-read: an earlier task in this tick, or a user, may have changed it.
  const task = deps.store.listTasks().find((t) => t.id === taskId);
  if (!task) return;
  const delayed = deps.store.raw().taskRuns.find((r) => r.taskId === task.id && r.status === 'delayed');
  if (!task.enabled) {
    if (delayed) deps.store.finishRun(delayed.id, { status: 'failed', error: 'task disabled' });
    return;
  }
  if (delayed) {
    if (delayed.retryAt !== undefined && Date.parse(delayed.retryAt) > now.getTime()) return;
    const run = deps.store.resumeRun(delayed.id);
    await execute(deps, routines, task, run, now, retryDelaysMs);
    return;
  }
  if (Date.parse(task.nextRunAt) > now.getTime()) return;
  const idempotencyKey = `${task.id}:${new Date(task.nextRunAt).toISOString()}`;
  let run: TaskRun;
  try {
    run = deps.store.startRun({ taskId: task.id, idempotencyKey });
  } catch (err) {
    if (err instanceof AppError && err.code === 'IN_FLIGHT') {
      // Already started elsewhere. Once that run has concluded, move on so the slot is not retried forever.
      const existing = deps.store.raw().taskRuns.find((r) => r.idempotencyKey === idempotencyKey);
      if (existing && (existing.status === 'ok' || existing.status === 'failed')) advance(deps, task, now);
      return;
    }
    throw err;
  }
  await execute(deps, routines, task, run, now, retryDelaysMs);
}

/** One scheduler pass: runs every due, enabled task in turn. Never throws. */
export function tickOnce(
  deps: Deps,
  routines: Record<RoutineName, Routine>,
  opts: SchedulerOptions = {},
  now: Date = deps.now(),
): Promise<void> {
  return tick(deps, routines, opts, now, () => false);
}

async function tick(
  deps: Deps,
  routines: Record<RoutineName, Routine>,
  opts: SchedulerOptions,
  now: Date,
  stopped: () => boolean,
): Promise<void> {
  const retryDelaysMs = opts.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  failInterruptedRuns(deps, now);
  let ids: string[];
  try {
    ids = deps.store.listTasks().map((t) => t.id);
  } catch (err) {
    console.error(`[scheduler] could not list tasks: ${errorText(err)}`);
    return;
  }
  for (const id of ids) {
    if (stopped()) return;
    try {
      await runTask(deps, routines, id, now, retryDelaysMs);
    } catch (err) {
      console.error(`[scheduler] task ${id} failed outside its routine: ${errorText(err)}`);
    }
  }
}

/**
 * Runs left 'running' by a crashed process (started over 10 minutes ago and not executing in this
 * process) are marked failed, and their task moves past that slot. Called at start and every tick,
 * so a crash shortly before a restart cannot leave a task stuck on its slot key. Never throws.
 */
function failInterruptedRuns(deps: Deps, now: Date): void {
  let stale: TaskRun[];
  try {
    stale = deps.store.raw().taskRuns.filter(
      (r) => r.status === 'running' && !executing.has(r.id) && now.getTime() - Date.parse(r.startedAt) > INTERRUPTED_AFTER_MS,
    );
  } catch (err) {
    console.error(`[scheduler] could not check for interrupted runs: ${errorText(err)}`);
    return;
  }
  for (const run of stale) {
    try {
      deps.store.finishRun(run.id, { status: 'failed', error: 'interrupted' });
      const task = deps.store.listTasks().find((t) => t.id === run.taskId);
      if (task && run.idempotencyKey === `${task.id}:${new Date(task.nextRunAt).toISOString()}`) advance(deps, task, now);
    } catch (err) {
      console.error(`[scheduler] could not mark run ${run.id} interrupted: ${errorText(err)}`);
    }
  }
}

/** Starts the durable scheduler. Returns `stop`. Ticks never overlap; after `stop` a tick in progress finishes its current task and starts no other. */
export function startScheduler(
  deps: Deps,
  routines: Record<RoutineName, Routine>,
  opts: SchedulerOptions = {},
): () => void {
  failInterruptedRuns(deps, deps.now());
  let stopped = false;
  let ticking = false;
  const timer = setInterval(() => {
    if (stopped || ticking) return;
    ticking = true;
    void tick(deps, routines, opts, deps.now(), () => stopped).finally(() => { ticking = false; });
  }, opts.tickMs ?? DEFAULT_TICK_MS);
  timer.unref?.();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
