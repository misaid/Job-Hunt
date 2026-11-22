import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startDashboardServer, type DashboardServer } from '../../src/dashboard/server.js';
import { scheduledPayload, SCHEDULED_RECENT_RUNS } from '../../src/dashboard/api.js';
import { DEFAULT_SETTINGS, loadConfig } from '../../src/config.js';
import { StateFile, defaultState, type StateDoc } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { ScheduledPayload } from '../../src/shared/api-contract.js';

const TOKEN = 'tok';
const NOW = new Date('2026-11-20T12:00:00.000Z');

describe('scheduledPayload', () => {
  const task = (id: string, patch: Partial<StateDoc['scheduledTasks'][number]> = {}): StateDoc['scheduledTasks'][number] => ({
    id, routine: 'connection_review', schedule: { kind: 'daily', hour: 9, minute: 0 }, enabled: true,
    sideEffects: [], acknowledgedSideEffects: [], createdBy: 'claude', nextRunAt: '2026-11-21T09:00:00.000Z', ...patch,
  });
  const run = (n: number, taskId: string, patch: Partial<StateDoc['taskRuns'][number]> = {}): StateDoc['taskRuns'][number] => ({
    id: `run_${taskId}_${n}`, taskId, idempotencyKey: `${taskId}:${n}`, startedAt: new Date(NOW.getTime() - (100 - n) * 3_600_000).toISOString(),
    status: 'ok', attempt: 1, personIds: [], draftIds: [], ...patch,
  });
  const state = (patch: Partial<StateDoc>): StateDoc => ({ ...defaultState(), settings: { ...DEFAULT_SETTINGS }, ...patch });

  it('is empty with no tasks', () => {
    expect(scheduledPayload(defaultState(), NOW)).toEqual({ generatedAt: NOW.toISOString(), tasks: [] });
  });

  it('maps the newest run onto running, done, failed and waiting', () => {
    const payload = scheduledPayload(state({
      scheduledTasks: [task('t_run'), task('t_done', { routine: 'reply_review' }), task('t_fail', { routine: 'follow_up_review' }), task('t_new', { routine: 'daily_briefing' }), task('t_off', { routine: 'draft_generation', enabled: false }), task('t_delay', { routine: 'connection_review', enabled: true, id: 't_delay' })],
      taskRuns: [
        run(1, 't_run', { status: 'running' }),
        run(1, 't_done', { status: 'ok', summary: 'Checked 4 threads' }),
        run(1, 't_fail', { status: 'ok' }), run(2, 't_fail', { status: 'failed', error: 'Browser was busy' }),
        run(1, 't_off', { status: 'ok' }),
        run(1, 't_delay', { status: 'delayed', retryAt: '2026-11-20T12:30:00.000Z' }),
      ],
    }), NOW);
    const byId = Object.fromEntries(payload.tasks.map((row) => [row.id, row]));
    expect(byId['t_run']?.state).toBe('running');
    expect(byId['t_done']?.state).toBe('done');
    expect(byId['t_done']?.latest?.summary).toBe('Checked 4 threads');
    expect(byId['t_fail']?.state).toBe('failed');
    expect(byId['t_fail']?.latest?.error).toBe('Browser was busy');
    expect(byId['t_new']).toMatchObject({ state: 'waiting', latest: null, recent: { ok: 0, total: 0 } });
    expect(byId['t_off']).toMatchObject({ state: 'waiting', enabled: false });
    expect(byId['t_delay']?.state).toBe('waiting');
    expect(byId['t_delay']?.latest?.retryAt).toBe('2026-11-20T12:30:00.000Z');
  });

  it('counts ok runs among the newest window only, and skips runs still in flight', () => {
    const runs = Array.from({ length: 20 }, (_, i) => run(i, 't', { status: i % 5 === 4 ? 'failed' : 'ok' }));
    runs.push(run(30, 't', { status: 'running' }));
    const [row] = scheduledPayload(state({ scheduledTasks: [task('t')], taskRuns: runs }), NOW).tasks;
    // The newest 15 are the running one plus runs 6..19; running is not counted, so 14 finished.
    expect(row?.recent.window).toBe(SCHEDULED_RECENT_RUNS);
    expect(row?.recent.total).toBe(14);
    expect(row?.recent.ok).toBe(14 - [9, 14, 19].length);
  });

  it('lists enabled tasks first, soonest next run first, and flattens long run text to one short line', () => {
    const long = `a\n${'word '.repeat(80)}`;
    const payload = scheduledPayload(state({
      scheduledTasks: [task('late', { nextRunAt: '2026-11-23T09:00:00.000Z' }), task('off', { enabled: false, nextRunAt: '2026-11-20T13:00:00.000Z' }), task('soon', { nextRunAt: '2026-11-21T09:00:00.000Z' })],
      taskRuns: [run(1, 'late', { summary: long })],
    }), NOW);
    expect(payload.tasks.map((row) => row.id)).toEqual(['soon', 'late', 'off']);
    const summary = payload.tasks[1]?.latest?.summary ?? '';
    expect(summary.length).toBeLessThanOrEqual(160);
    expect(summary).not.toContain('\n');
  });
});

describe('GET /api/scheduled', () => {
  let dir: string;
  const running: DashboardServer[] = [];
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sched-route-')); });
  afterEach(async () => {
    await Promise.all(running.splice(0).map((s) => s.close()));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const start = async (): Promise<DashboardServer> => {
    const s = await startDashboardServer({
      config: { ...loadConfig({}), dataDir: dir, jobhuntDir: dir, profileDir: path.join(dir, 'profile'), requireHumanizer: false, statePath: path.join(dir, 'state.json'), dbPath: path.join(dir, 'state.db') },
      token: TOKEN, port: 0, now: () => NOW,
    });
    running.push(s);
    return s;
  };
  const get = (s: DashboardServer, token: string | null = TOKEN) =>
    fetch(`http://127.0.0.1:${s.port}/api/scheduled`, { headers: token === null ? {} : { 'x-dashboard-token': token } });

  it('needs the dashboard token', async () => {
    const s = await start();
    expect((await get(s, null)).status).toBe(401);
    expect((await get(s, 'wrong')).status).toBe(401);
  });

  it('returns an empty list for a fresh store', async () => {
    const s = await start();
    const r = await get(s);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ generatedAt: NOW.toISOString(), tasks: [] });
  });

  it('returns stored tasks with their run state', async () => {
    const seed = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => NOW });
    const created = seed.createTask({ routine: 'daily_briefing', schedule: { kind: 'daily', hour: 8, minute: 30 }, createdBy: 'claude' });
    const started = seed.startRun({ taskId: created.id, idempotencyKey: 'k1' });
    seed.finishRun(started.id, { status: 'failed', error: 'No browser' });
    const s = await start();
    const body = await (await get(s)).json() as ScheduledPayload;
    expect(body.tasks).toHaveLength(1);
    expect(body.tasks[0]).toMatchObject({
      id: created.id, routine: 'daily_briefing', schedule: { kind: 'daily', hour: 8, minute: 30 }, enabled: true, state: 'failed',
      latest: { status: 'failed', error: 'No browser', summary: null }, recent: { ok: 0, total: 1 },
    });
  });

  it('is read-only: every other method is refused and changes nothing', async () => {
    const seed = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => NOW });
    const created = seed.createTask({ routine: 'daily_briefing', schedule: { kind: 'daily', hour: 8, minute: 30 }, createdBy: 'claude' });
    const s = await start();
    const headers = { origin: `http://127.0.0.1:${s.port}`, 'x-dashboard-token': TOKEN, 'content-type': 'application/json' };
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const r = await fetch(`http://127.0.0.1:${s.port}/api/scheduled`, { method, headers, body: method === 'DELETE' ? undefined : '{"enabled":false}' });
      expect(r.status, method).toBe(405);
    }
    const body = await (await get(s)).json() as ScheduledPayload;
    expect(body.tasks.map((row) => row.id)).toEqual([created.id]);
    expect(body.tasks[0]?.enabled).toBe(true);
  });
});
