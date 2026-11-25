import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Deps } from '../../src/deps.js';
import { AppError } from '../../src/errors.js';
import { startScheduler, tickOnce, type Routine, type RoutineContext } from '../../src/scheduler/runner.js';
import { Store } from '../../src/store/repository.js';
import { StateFile } from '../../src/store/state.js';
import { prepareConnectionRequest, prepareMessage, sendConnectionRequest, sendMessage } from '../../src/tools/actions.js';
import type { RoutineName, ScheduledTask } from '../../src/types.js';

let dir: string;
let clock: Date;
let deps: Deps;
let sent: string[];

const set = (iso: string) => { clock = new Date(iso); };
const okRoutine = (): Routine => vi.fn(async () => ({ summary: 'done' }));
const routinesWith = (routine: Routine): Record<RoutineName, Routine> => ({
  connection_review: routine,
  reply_review: routine,
  follow_up_review: routine,
  daily_briefing: routine,
  draft_generation: routine,
});
const runsFor = (task: ScheduledTask) => deps.store.raw().taskRuns.filter((r) => r.taskId === task.id);
const taskById = (id: string) => deps.store.listTasks().find((t) => t.id === id)!;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-sched-'));
  sent = [];
  set('2026-11-05T08:00:00.000Z');
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock });
  deps = {
    store,
    browser: {
      ensure: async () => ({ valid: true }),
      sendInvite: async (slug: string) => { sent.push(`invite:${slug}`); return { status: 'sent' }; },
      sendMessage: async (slug: string) => { sent.push(`message:${slug}`); return { status: 'sent' }; },
    } as never,
    media: {} as never,
    config: { dataDir: dir, requireHumanizer: false } as never,
    now: () => clock,
    sleep: async () => undefined,
    random: () => 0.5,
  };
  deps.store.updateSettings({ timezone: 'UTC' });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const dailyAt9 = () => deps.store.createTask({ routine: 'daily_briefing', schedule: { kind: 'daily', hour: 9, minute: 0 }, createdBy: 'claude' });

describe('scheduler runner', () => {
  it('due task runs once and advances nextRunAt', async () => {
    const task = dailyAt9();
    expect(task.nextRunAt).toBe('2026-11-05T09:00:00.000Z');
    const routine = okRoutine();
    await tickOnce(deps, routinesWith(routine));
    expect(routine).not.toHaveBeenCalled();

    set('2026-11-05T09:00:10.000Z');
    await tickOnce(deps, routinesWith(routine));
    expect(routine).toHaveBeenCalledTimes(1);
    const ctx = (routine as ReturnType<typeof vi.fn>).mock.calls[0]![0] as RoutineContext;
    expect(ctx.task.id).toBe(task.id);
    expect(ctx.now).toEqual(clock);
    const runs = runsFor(task);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ idempotencyKey: `${task.id}:2026-11-05T09:00:00.000Z`, status: 'ok', summary: 'done', attempt: 1 });
    expect(ctx.run.id).toBe(runs[0]!.id);
    expect(taskById(task.id)).toMatchObject({ nextRunAt: '2026-11-06T09:00:00.000Z', lastRunAt: '2026-11-05T09:00:10.000Z' });

    await tickOnce(deps, routinesWith(routine));
    expect(routine).toHaveBeenCalledTimes(1);
  });

  it('records personIds and draftIds from the result', async () => {
    const task = dailyAt9();
    set('2026-11-05T09:00:00.000Z');
    await tickOnce(deps, routinesWith(async () => ({ summary: 's', personIds: ['per_1'], draftIds: ['apr_1'] })));
    expect(runsFor(task)[0]).toMatchObject({ personIds: ['per_1'], draftIds: ['apr_1'] });
  });

  it('three missed slots produce exactly one run', async () => {
    const task = dailyAt9();
    const routine = okRoutine();
    set('2026-11-08T12:00:00.000Z');
    await tickOnce(deps, routinesWith(routine));
    await tickOnce(deps, routinesWith(routine));
    expect(routine).toHaveBeenCalledTimes(1);
    expect(runsFor(task)).toHaveLength(1);
    expect(taskById(task.id).nextRunAt).toBe('2026-11-09T09:00:00.000Z');
  });

  it('same idempotency key never runs twice', async () => {
    const task = dailyAt9();
    const prior = deps.store.startRun({ taskId: task.id, idempotencyKey: `${task.id}:${task.nextRunAt}` });
    deps.store.finishRun(prior.id, { status: 'ok', summary: 'another process ran it' });
    const routine = okRoutine();
    set('2026-11-05T09:00:00.000Z');
    await tickOnce(deps, routinesWith(routine));
    expect(routine).not.toHaveBeenCalled();
    expect(runsFor(task)).toHaveLength(1);
    // The finished occurrence is not retried forever: the task moves to its next slot.
    expect(taskById(task.id).nextRunAt).toBe('2026-11-06T09:00:00.000Z');
  });

  it('BROWSER_BUSY marks delayed then retries then fails', async () => {
    const task = dailyAt9();
    const routine = vi.fn(async (): Promise<never> => {
      throw new AppError('BROWSER_BUSY', 'browser busy: send is running', 'Wait.');
    });
    const opts = { retryDelaysMs: [60_000, 300_000] };
    set('2026-11-05T09:00:00.000Z');
    await tickOnce(deps, routinesWith(routine), opts);
    expect(routine).toHaveBeenCalledTimes(1);
    expect(runsFor(task)).toEqual([expect.objectContaining({ status: 'delayed', attempt: 1, retryAt: '2026-11-05T09:01:00.000Z' })]);
    expect(taskById(task.id).nextRunAt).toBe('2026-11-05T09:00:00.000Z');

    set('2026-11-05T09:00:30.000Z');
    await tickOnce(deps, routinesWith(routine), opts);
    expect(routine).toHaveBeenCalledTimes(1);

    set('2026-11-05T09:01:00.000Z');
    await tickOnce(deps, routinesWith(routine), opts);
    expect(routine).toHaveBeenCalledTimes(2);
    expect(runsFor(task)).toEqual([expect.objectContaining({ status: 'delayed', attempt: 2, retryAt: '2026-11-05T09:06:00.000Z' })]);

    set('2026-11-05T09:06:00.000Z');
    await tickOnce(deps, routinesWith(routine), opts);
    expect(routine).toHaveBeenCalledTimes(3);
    const runs = runsFor(task);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: 'failed', attempt: 3 });
    expect(runs[0]!.error).toMatch(/busy/i);
    expect(runs[0]!.retryAt).toBeUndefined();
    expect(taskById(task.id).nextRunAt).toBe('2026-11-06T09:00:00.000Z');

    set('2026-11-05T10:00:00.000Z');
    await tickOnce(deps, routinesWith(routine), opts);
    expect(routine).toHaveBeenCalledTimes(3);
  });

  it('a retry after BROWSER_BUSY that succeeds finishes ok, and survives a restart', async () => {
    const task = dailyAt9();
    let calls = 0;
    const routine: Routine = async () => {
      calls += 1;
      if (calls === 1) throw new AppError('BROWSER_BUSY', 'busy', 'Wait.');
      return { summary: 'second time' };
    };
    set('2026-11-05T09:00:00.000Z');
    await tickOnce(deps, routinesWith(routine));
    // A fresh Store over the same file stands in for a restarted process.
    deps = { ...deps, store: new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock }) };
    set('2026-11-05T09:01:00.000Z');
    await tickOnce(deps, routinesWith(routine));
    expect(calls).toBe(2);
    expect(runsFor(task)).toEqual([expect.objectContaining({ status: 'ok', attempt: 2, summary: 'second time' })]);
  });

  it('SHUTTING_DOWN leaves the run delayed for the next start without using a retry or advancing the slot', async () => {
    const task = dailyAt9();
    let calls = 0;
    const routine: Routine = async () => {
      calls += 1;
      if (calls <= 2) throw new AppError('SHUTTING_DOWN', 'This MCP is shutting down', 'Wait.');
      return { summary: 'after restart' };
    };
    // One retry delay only: if shutdowns consumed attempts, the second one would fail the run.
    const opts = { retryDelaysMs: [60_000] };
    set('2026-11-05T09:00:00.000Z');
    await tickOnce(deps, routinesWith(routine), opts);
    expect(runsFor(task)).toEqual([expect.objectContaining({ status: 'delayed', attempt: 1, retryAt: '2026-11-05T09:00:00.000Z' })]);
    expect(taskById(task.id).nextRunAt).toBe('2026-11-05T09:00:00.000Z');

    // Restarted process: a fresh Store over the same file retries straight away.
    deps = { ...deps, store: new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => clock }) };
    set('2026-11-05T09:02:00.000Z');
    await tickOnce(deps, routinesWith(routine), opts);
    expect(calls).toBe(2);
    expect(runsFor(task)).toEqual([expect.objectContaining({ status: 'delayed', attempt: 1, retryAt: '2026-11-05T09:02:00.000Z' })]);
    expect(taskById(task.id).nextRunAt).toBe('2026-11-05T09:00:00.000Z');

    set('2026-11-05T09:03:00.000Z');
    await tickOnce(deps, routinesWith(routine), opts);
    expect(calls).toBe(3);
    expect(runsFor(task)).toEqual([expect.objectContaining({ status: 'ok', attempt: 1, summary: 'after restart' })]);
    expect(taskById(task.id).nextRunAt).toBe('2026-11-06T09:00:00.000Z');
  });

  it('a task disabled while a retry is pending does not run', async () => {
    const task = dailyAt9();
    const routine = vi.fn(async (): Promise<never> => { throw new AppError('BROWSER_BUSY', 'busy', 'Wait.'); });
    set('2026-11-05T09:00:00.000Z');
    await tickOnce(deps, routinesWith(routine));
    deps.store.cancelTask(task.id);
    set('2026-11-05T09:05:00.000Z');
    await tickOnce(deps, routinesWith(routine));
    expect(routine).toHaveBeenCalledTimes(1);
    expect(runsFor(task)[0]).toMatchObject({ status: 'failed', error: 'task disabled' });
  });

  it('disabled task never runs', async () => {
    const task = deps.store.createTask({ routine: 'daily_briefing', schedule: { kind: 'daily', hour: 9, minute: 0 }, enabled: false, createdBy: 'claude' });
    const routine = okRoutine();
    set('2026-11-07T09:00:00.000Z');
    await tickOnce(deps, routinesWith(routine));
    expect(routine).not.toHaveBeenCalled();
    expect(runsFor(task)).toEqual([]);
  });

  it('other errors mark failed and still advance', async () => {
    const task = dailyAt9();
    set('2026-11-05T09:00:00.000Z');
    await expect(tickOnce(deps, routinesWith(async () => { throw new Error('boom'); }))).resolves.toBeUndefined();
    expect(runsFor(task)).toEqual([expect.objectContaining({ status: 'failed', error: 'boom' })]);
    expect(taskById(task.id).nextRunAt).toBe('2026-11-06T09:00:00.000Z');
  });

  it('tasks run sequentially within a tick', async () => {
    dailyAt9();
    deps.store.createTask({ routine: 'connection_review', schedule: { kind: 'daily', hour: 9, minute: 0 }, createdBy: 'claude' });
    const log: string[] = [];
    const routine: Routine = async (ctx) => {
      log.push(`start:${ctx.task.routine}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      log.push(`end:${ctx.task.routine}`);
      return { summary: 'ok' };
    };
    set('2026-11-05T09:00:00.000Z');
    await tickOnce(deps, routinesWith(routine));
    expect(log).toEqual(['start:daily_briefing', 'end:daily_briefing', 'start:connection_review', 'end:connection_review']);
  });

  it('routine calling send throws SCHEDULER_CANNOT_SEND and creates no approval consumption', async () => {
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
    const stranger = deps.store.upsertPerson({ profileSlug: 'dana', name: 'Dana', headline: 'Staff Engineer at Acme', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/dana/', degree: 2 });
    const friend = deps.store.upsertPerson({ profileSlug: 'eli', name: 'Eli', headline: 'Engineer at Acme', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/eli/', degree: 1 });
    deps.store.setPersonRelationship(friend.id, 'connected', 1);
    const breakdown = { functionRelevance: 40, persona: 18, personaKind: 'peer' as const, degreeBonus: 8, mutualBonus: 4, unknownTitlePenalty: 0, total: 70 };
    deps.store.upsertTarget(campaign.id, stranger.id, 70, breakdown);
    deps.store.upsertTarget(campaign.id, friend.id, 70, breakdown);
    // Prepared five minutes before the slot, so both approvals are still live when the routine runs:
    // without the guard they would be consumed and sent.
    set('2026-11-05T08:55:00.000Z');
    const invite = await prepareConnectionRequest(deps, { personId: stranger.id, campaignId: campaign.id, note: 'Hi Dana' });
    const message = await prepareMessage(deps, { personId: friend.id, campaignId: campaign.id, text: 'Hi Eli, would you be open to a short chat?' });
    const task = dailyAt9();
    set('2026-11-05T09:00:00.000Z');

    const codes: string[] = [];
    const capture = async (p: Promise<unknown>) => {
      try { await p; codes.push('resolved'); } catch (err) { codes.push(err instanceof AppError ? err.code : String(err)); }
    };
    const routine: Routine = async (ctx) => {
      await capture(sendConnectionRequest(ctx.deps, { approvalId: invite.approvalId }));
      await capture(sendMessage(ctx.deps, { approvalId: message.approvalId }));
      await capture(ctx.deps.browser.sendInvite('dana'));
      await capture(ctx.deps.browser.sendMessage('eli', 'hi', 'Eli'));
      await capture(Promise.resolve().then(() => ctx.deps.store.appendInteraction({ type: 'message_sent', personId: friend.id, text: 'hi' })));
      await capture(Promise.resolve().then(() => ctx.deps.store.settleApproval(invite.approvalId, 'sent')));
      await capture(Promise.resolve().then(() => ctx.deps.store.cancelApproval(message.approvalId)));
      // Draft-side work still goes through the guarded store.
      ctx.deps.store.appendInteraction({ type: 'note', personId: friend.id, text: 'reviewed' });
      ctx.deps.store.saveContextSnapshot({ personId: friend.id, facts: [] });
      return { summary: 'tried to send' };
    };
    await tickOnce(deps, routinesWith(routine));

    expect(codes).toEqual(Array(7).fill('SCHEDULER_CANNOT_SEND'));
    expect(sent).toEqual([]);
    for (const id of [invite.approvalId, message.approvalId]) {
      const approval = deps.store.getApproval(id);
      expect(approval.usedAt).toBeUndefined();
      expect(approval.settledAt).toBeUndefined();
      expect(approval.canceledAt).toBeUndefined();
    }
    expect(deps.store.listInteractions({ type: 'message_sent' })).toEqual([]);
    expect(deps.store.listInteractions({ type: 'invite_sent' })).toEqual([]);
    expect(deps.store.listInteractions({ type: 'note' })).toHaveLength(1);
    expect(runsFor(task)[0]).toMatchObject({ status: 'ok', summary: 'tried to send' });
  });

  it('a routine cannot confirm an unconfirmed send: the guarded store refuses it', async () => {
    dailyAt9();
    set('2026-11-05T09:00:00.000Z');
    const codes: string[] = [];
    const routine: Routine = async (ctx) => {
      try { ctx.deps.store.confirmUnconfirmedMessage('int_anything'); codes.push('resolved'); } catch (err) { codes.push(err instanceof AppError ? err.code : String(err)); }
      return { summary: 'tried to confirm' };
    };
    await tickOnce(deps, routinesWith(routine));
    expect(codes).toEqual(['SCHEDULER_CANNOT_SEND']);
  });

  it('result.notify creates a linked notification', async () => {
    const task = dailyAt9();
    set('2026-11-05T09:00:00.000Z');
    await tickOnce(deps, routinesWith(async () => ({ summary: 's', notify: '3 replies need you' })));
    const run = runsFor(task)[0]!;
    expect(deps.store.listNotifications()).toEqual([expect.objectContaining({ message: '3 replies need you', taskRunId: run.id })]);
  });

  it('a failing notification does not fail a finished run', async () => {
    const task = dailyAt9();
    vi.spyOn(deps.store, 'addNotification').mockImplementation(() => { throw new Error('disk full'); });
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    set('2026-11-05T09:00:00.000Z');
    await tickOnce(deps, routinesWith(async () => ({ summary: 's', notify: 'hello' })));
    expect(runsFor(task)).toEqual([expect.objectContaining({ status: 'ok', summary: 's' })]);
    expect(taskById(task.id).nextRunAt).toBe('2026-11-06T09:00:00.000Z');
    expect(err).toHaveBeenCalledWith(expect.stringMatching(/notification failed: disk full/));
  });

  it('no notify, no notification', async () => {
    dailyAt9();
    set('2026-11-05T09:00:00.000Z');
    await tickOnce(deps, routinesWith(async () => ({ summary: 's' })));
    expect(deps.store.listNotifications()).toEqual([]);
  });

  it('stop() stops ticking', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const task = dailyAt9();
    const routine = okRoutine();
    set('2026-11-05T09:00:00.000Z');
    const stop = startScheduler(deps, routinesWith(routine), { tickMs: 1_000 });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(routine).toHaveBeenCalledTimes(1);
    stop();
    deps.store.updateTask(task.id, { nextRunAt: '2026-11-05T08:30:00.000Z' });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(routine).toHaveBeenCalledTimes(1);
  });

  it('crashed running run is marked failed at start', () => {
    const task = dailyAt9();
    const stale = deps.store.startRun({ taskId: task.id, idempotencyKey: `${task.id}:old` });
    set('2026-11-05T08:15:00.000Z');
    const fresh = deps.store.startRun({ taskId: task.id, idempotencyKey: `${task.id}:recent` });
    set('2026-11-05T08:20:00.000Z');
    const stop = startScheduler(deps, routinesWith(okRoutine()), { tickMs: 60_000 });
    stop();
    const runs = deps.store.raw().taskRuns;
    expect(runs.find((r) => r.id === stale.id)).toMatchObject({ status: 'failed', error: 'interrupted' });
    expect(runs.find((r) => r.id === fresh.id)).toMatchObject({ status: 'running' });
  });

  it('startScheduler never throws synchronously', () => {
    vi.spyOn(deps.store, 'raw').mockImplementation(() => { throw new Error('db locked'); });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let stop: (() => void) | undefined;
    expect(() => { stop = startScheduler(deps, routinesWith(okRoutine()), { tickMs: 60_000 }); }).not.toThrow();
    stop?.();
  });

  it('a run cut off just before a quick restart is failed once 10 minutes pass, and the task advances', async () => {
    const task = dailyAt9();
    set('2026-11-05T09:00:00.000Z');
    // The previous process started the current slot, then died.
    const stuck = deps.store.startRun({ taskId: task.id, idempotencyKey: `${task.id}:2026-11-05T09:00:00.000Z` });
    set('2026-11-05T09:02:00.000Z');
    const stop = startScheduler(deps, routinesWith(okRoutine()), { tickMs: 60_000 });
    stop();
    expect(runsFor(task)[0]).toMatchObject({ id: stuck.id, status: 'running' });

    const routine = okRoutine();
    await tickOnce(deps, routinesWith(routine));
    expect(runsFor(task)[0]).toMatchObject({ status: 'running' });
    expect(taskById(task.id).nextRunAt).toBe('2026-11-05T09:00:00.000Z');

    set('2026-11-05T09:10:01.000Z');
    await tickOnce(deps, routinesWith(routine));
    expect(runsFor(task)).toEqual([expect.objectContaining({ id: stuck.id, status: 'failed', error: 'interrupted' })]);
    expect(taskById(task.id).nextRunAt).toBe('2026-11-06T09:00:00.000Z');
    expect(routine).not.toHaveBeenCalled();

    set('2026-11-06T09:00:00.000Z');
    await tickOnce(deps, routinesWith(routine));
    expect(routine).toHaveBeenCalledTimes(1);
  });

  it('a run this process is executing is not failed by a later tick, even after 10 minutes', async () => {
    const task = dailyAt9();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let started = false;
    const slow: Routine = async () => { started = true; await gate; return { summary: 'slow but fine' }; };
    set('2026-11-05T09:00:00.000Z');
    const first = tickOnce(deps, routinesWith(slow));
    await vi.waitFor(() => { expect(started).toBe(true); });

    set('2026-11-05T09:25:00.000Z');
    const other = okRoutine();
    await tickOnce(deps, routinesWith(other));
    expect(other).not.toHaveBeenCalled();
    expect(runsFor(task)).toEqual([expect.objectContaining({ status: 'running' })]);

    release();
    await first;
    expect(runsFor(task)).toEqual([expect.objectContaining({ status: 'ok', summary: 'slow but fine' })]);
  });
});
