import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../../src/errors.js';
import { migrateState } from '../../src/store/migrate.js';
import { Store } from '../../src/store/repository.js';
import { SqliteStateStore } from '../../src/store/sqlite-state.js';
import { sanitizeImport } from '../../src/store/import.js';
import { StateFile, defaultState, type StateStore } from '../../src/store/state.js';

const backends: { name: string; file: string; make: (p: string) => StateStore }[] = [
  { name: 'StateFile', file: 'state.json', make: (p) => new StateFile(p) },
  { name: 'SqliteStateStore', file: 'state.db', make: (p) => new SqliteStateStore(p) },
];

const daily = { kind: 'daily' as const, hour: 9, minute: 30 };

describe('v3 migration', () => {
  it('v2 doc migrates to v3 with empty collections', () => {
    const doc = migrateState({ version: 2, campaigns: [] });
    expect(doc.version).toBe(3);
    expect(doc.scheduledTasks).toEqual([]);
    expect(doc.taskRuns).toEqual([]);
    expect(doc.notifications).toEqual([]);
    expect(doc.draftContexts).toEqual([]);
  });

  it('refuses a future version', () => {
    expect(() => migrateState({ version: 4, campaigns: [] })).toThrow(/schema version 4/);
  });
});

describe.each(backends)('tasks on $name', ({ file, make }) => {
  let dir: string;
  let filePath: string;
  let clock: Date;
  let store: Store;
  const open = () => new Store({ stateFile: make(filePath), now: () => clock });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-tasks-'));
    filePath = path.join(dir, file);
    clock = new Date('2026-11-05T08:00:00.000Z');
    store = open();
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('creates, lists, updates and cancels a task, keeping runs', () => {
    const task = store.createTask({ routine: 'daily_briefing', schedule: daily, createdBy: 'claude' });
    expect(task.id).toMatch(/^task_/);
    expect(task).toMatchObject({ enabled: true, sideEffects: [], acknowledgedSideEffects: [] });
    expect(Date.parse(task.nextRunAt)).toBeGreaterThan(clock.getTime());
    const run = store.startRun({ taskId: task.id, idempotencyKey: 'k1' });
    const updated = store.updateTask(task.id, { schedule: { kind: 'daily', hour: 7, minute: 0 } });
    expect(updated.schedule.hour).toBe(7);
    const canceled = store.cancelTask(task.id);
    expect(canceled.enabled).toBe(false);
    expect(open().listTasks().map((t) => t.id)).toEqual([task.id]);
    expect(open().raw().taskRuns.map((r) => r.id)).toEqual([run.id]);
  });

  it('duplicate idempotency key is rejected', () => {
    const task = store.createTask({ routine: 'daily_briefing', schedule: daily, createdBy: 'dashboard' });
    const run = store.startRun({ taskId: task.id, idempotencyKey: 'k1' });
    expect(run).toMatchObject({ status: 'running', attempt: 1, personIds: [], draftIds: [] });
    expect(() => store.startRun({ taskId: task.id, idempotencyKey: 'k1' })).toThrow(AppError);
    expect(open().raw().taskRuns).toHaveLength(1);
    clock = new Date('2026-11-05T08:05:00.000Z');
    const done = store.finishRun(run.id, { status: 'ok', summary: 'fine', personIds: ['per_1'] });
    expect(done).toMatchObject({ status: 'ok', endedAt: clock.toISOString(), personIds: ['per_1'] });
    expect(open().listTasks()[0]!.lastRunAt).toBe(clock.toISOString());
  });

  it('nextRunAt follows the settings timezone', () => {
    store.updateSettings({ timezone: 'Asia/Tokyo' });
    const task = store.createTask({ routine: 'daily_briefing', schedule: daily, createdBy: 'claude' });
    // 08:00 UTC is 17:00 in Tokyo, so 09:30 JST tomorrow.
    expect(task.nextRunAt).toBe('2026-11-06T00:30:00.000Z');
    store.updateSettings({ timezone: 'UTC' });
    expect(store.updateTask(task.id, { schedule: daily }).nextRunAt).toBe('2026-11-05T09:30:00.000Z');
  });

  it('a delayed run keeps retryAt across a reopen and resumeRun starts the next attempt', () => {
    const task = store.createTask({ routine: 'daily_briefing', schedule: daily, createdBy: 'claude' });
    const run = store.startRun({ taskId: task.id, idempotencyKey: 'k1' });
    store.finishRun(run.id, { status: 'delayed', error: 'busy', retryAt: '2026-11-05T08:01:00.000Z' });
    expect(open().raw().taskRuns[0]).toMatchObject({ status: 'delayed', retryAt: '2026-11-05T08:01:00.000Z' });
    const resumed = open().resumeRun(run.id);
    expect(resumed).toMatchObject({ status: 'running', attempt: 2 });
    expect(resumed.retryAt).toBeUndefined();
    expect(() => open().resumeRun(run.id)).toThrow(AppError);
  });

  it('reply_review cannot be enabled until marks_thread_read is acknowledged', () => {
    expect(() => store.createTask({ routine: 'reply_review', schedule: daily, createdBy: 'claude' })).toThrow(AppError);
    const task = store.createTask({ routine: 'reply_review', schedule: daily, createdBy: 'claude', enabled: false });
    expect(task).toMatchObject({ enabled: false, sideEffects: ['marks_thread_read'] });
    expect(() => store.updateTask(task.id, { enabled: true })).toThrow(AppError);
    const on = store.updateTask(task.id, { enabled: true, acknowledgedSideEffects: ['marks_thread_read'] });
    expect(on.enabled).toBe(true);
    store.cancelTask(task.id);
    const direct = store.createTask({
      routine: 'reply_review', schedule: daily, createdBy: 'dashboard', acknowledgedSideEffects: ['marks_thread_read'],
    });
    expect(direct.enabled).toBe(true);
  });

  it('rejects a second enabled task for the same routine, naming the existing one', () => {
    const first = store.createTask({ routine: 'daily_briefing', schedule: daily, createdBy: 'claude' });
    let err: unknown;
    try { store.createTask({ routine: 'daily_briefing', schedule: { kind: 'daily', hour: 7, minute: 0 }, createdBy: 'muse' }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('INVALID_INPUT');
    expect((err as AppError).remedy).toBe(`Cancel or disable the existing daily_briefing task ${first.id} first.`);
    expect(open().listTasks()).toHaveLength(1);
    // A disabled duplicate may be created; a different routine is unaffected.
    const off = store.createTask({ routine: 'daily_briefing', schedule: daily, createdBy: 'muse', enabled: false });
    store.createTask({ routine: 'follow_up_review', schedule: daily, createdBy: 'muse' });
    // Re-enabling the disabled duplicate is rejected while the first is enabled.
    expect(() => store.updateTask(off.id, { enabled: true })).toThrow(/enabled daily_briefing task already exists/);
    // Editing the enabled task itself is fine.
    expect(store.updateTask(first.id, { schedule: { kind: 'daily', hour: 6, minute: 0 } }).enabled).toBe(true);
    store.cancelTask(first.id);
    expect(store.updateTask(off.id, { enabled: true }).enabled).toBe(true);
    store.cancelTask(off.id);
    expect(store.createTask({ routine: 'daily_briefing', schedule: daily, createdBy: 'claude' }).enabled).toBe(true);
  });

  it('notification read/dismiss state persists', () => {
    const a = store.addNotification({ message: 'one' });
    const b = store.addNotification({ message: 'two', delivery: { channel: 'push', ok: true, at: clock.toISOString() } });
    store.markNotification(a.id, 'read');
    store.markNotification(b.id, 'dismissed');
    const fresh = open();
    expect(fresh.listNotifications().map((n) => [n.id, !!n.readAt, !!n.dismissedAt])).toEqual([
      [a.id, true, false], [b.id, false, true],
    ]);
    expect(fresh.listNotifications({ unreadOnly: true })).toEqual([]);
    const c = store.addNotification({ message: 'three' });
    expect(open().listNotifications({ unreadOnly: true }).map((n) => n.id)).toEqual([c.id]);
    expect(() => store.markNotification('ntf_missing', 'read')).toThrow(AppError);
  });

  it('round-trips context snapshots and the new collections', () => {
    const snap = store.saveContextSnapshot({
      personId: 'per_1',
      facts: [{ label: 'role', value: 'Eng', observedAt: clock.toISOString(), source: 'person' }],
    });
    expect(snap.id).toMatch(/^ctx_/);
    const doc = open().raw();
    expect(doc.draftContexts).toEqual([snap]);
    expect(doc.version).toBe(3);
    expect(defaultState().draftContexts).toEqual([]);
  });
});

describe('import of v3 collections', () => {
  it('keeps valid records, drops malformed ones and never imports an enabled unacknowledged reply_review', () => {
    const doc = defaultState();
    const task = { id: 'task_1', routine: 'reply_review', schedule: daily, enabled: true, sideEffects: ['marks_thread_read'],
      acknowledgedSideEffects: [], createdBy: 'claude', nextRunAt: '2026-11-06T09:30:00.000Z' };
    doc.scheduledTasks = [task as never, { id: 5 } as never];
    doc.notifications = [{ id: 'ntf_1', message: 'hi', createdAt: '2026-11-05T00:00:00.000Z' }];
    const { state, dropped } = sanitizeImport(doc, new Date('2026-11-05T00:00:00Z'));
    expect(state.scheduledTasks).toEqual([{ ...task, enabled: false }]);
    expect(state.notifications).toHaveLength(1);
    expect(dropped.scheduledTasks).toBe(1);
  });

  it('keeps the first enabled task per routine and disables the other duplicates, counting them', () => {
    const doc = defaultState();
    const base = { schedule: daily, sideEffects: [], acknowledgedSideEffects: [], createdBy: 'claude', nextRunAt: '2026-11-06T09:30:00.000Z' };
    doc.scheduledTasks = [
      { ...base, id: 'task_a', routine: 'daily_briefing', enabled: true },
      { ...base, id: 'task_b', routine: 'daily_briefing', enabled: true },
      { ...base, id: 'task_c', routine: 'daily_briefing', enabled: false },
      { ...base, id: 'task_d', routine: 'daily_briefing', enabled: true },
      { ...base, id: 'task_e', routine: 'follow_up_review', enabled: true },
    ] as never;
    const { state, dropped, normalized } = sanitizeImport(doc, new Date('2026-11-05T00:00:00Z'));
    expect(state.scheduledTasks.map((t) => [t.id, t.enabled])).toEqual([
      ['task_a', true], ['task_b', false], ['task_c', false], ['task_d', false], ['task_e', true],
    ]);
    expect(normalized.scheduledTasks).toBe(2);
    expect(dropped.scheduledTasks).toBeUndefined();
  });
});
