import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startDashboardServer, type DashboardServer } from '../../src/dashboard/server.js';
import { loadConfig } from '../../src/config.js';
import { AppError } from '../../src/errors.js';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { DashboardActions } from '../../src/dashboard/actions.js';

let dir: string;
const running: DashboardServer[] = [];
const TOKEN = 'tok';
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-events-')); });
afterEach(async () => {
  await Promise.all(running.splice(0).map((s) => s.close()));
  fs.rmSync(dir, { recursive: true, force: true });
});

const seedPerson = (): string => new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => new Date() }).upsertPerson({
  profileSlug: 'dana', name: 'Dana Secretname', headline: 'Engineer', company: 'Acme',
  profileUrl: 'https://www.linkedin.com/in/dana', degree: 1,
}).id;

const start = async (actions?: DashboardActions): Promise<DashboardServer> => {
  const s = await startDashboardServer({
    config: { ...loadConfig({}), dataDir: dir, jobhuntDir: dir, requireHumanizer: false, statePath: path.join(dir, 'state.json'), dbPath: path.join(dir, 'state.db') },
    token: TOKEN, port: 0, actions,
  });
  running.push(s);
  return s;
};
const post = (s: DashboardServer, p: string, body: unknown = {}) =>
  fetch(`http://127.0.0.1:${s.port}${p}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${s.port}`, 'x-dashboard-token': TOKEN },
    body: JSON.stringify(body),
  });
const events = (): Record<string, unknown>[] => {
  const file = path.join(dir, 'usage.log');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as Record<string, unknown>);
};
const dashboardEvents = (): Record<string, unknown>[] => events().filter((e) => e.kind === 'dashboard_action');

const stub = (): DashboardActions => ({
  readAndDraft: vi.fn(async () => ({ ok: true }) as never),
  checkDraft: vi.fn(() => ({ ok: true }) as never),
  review: vi.fn(async () => ({ ok: true }) as never),
  send: vi.fn(async () => ({ ok: true }) as never),
  checkReplies: vi.fn(async () => ({ newReply: false, messageCount: 0 }) as never),
  checkAccepted: vi.fn(async () => ({ newlyConnected: 0, stillPending: 0, notChecked: 0 }) as never),
  checkInbox: vi.fn(async () => ({ checked: 0, newReplies: [], ambiguous: 0 }) as never),
  variantDraft: vi.fn(async () => ({ ok: true }) as never),
  personalize: vi.fn(async () => ({ ok: true }) as never),
});

describe('dashboard_action usage events', () => {
  it('read-and-draft success records dashboard_action with status 200', async () => {
    const s = await start(stub());
    expect((await post(s, '/api/person/p1/read-and-draft')).status).toBe(200);
    const [e, ...rest] = dashboardEvents();
    expect(rest).toEqual([]);
    expect(e).toMatchObject({ kind: 'dashboard_action', action: 'read-and-draft', status: 200, outcome: 'ok' });
    expect(typeof e!.durationMs).toBe('number');
    expect(e).not.toHaveProperty('variantId');
  });

  it('a refused action records its error status', async () => {
    const a = stub();
    a.readAndDraft = vi.fn(async () => { throw new AppError('BROWSER_BUSY', 'busy', 'wait'); });
    const s = await start(a);
    expect((await post(s, '/api/person/p1/read-and-draft')).status).toBe(409);
    expect(dashboardEvents()).toMatchObject([{ action: 'read-and-draft', status: 409, outcome: 'error' }]);
  });

  it('records a 503 DASHBOARD_READONLY answer', async () => {
    const s = await start();
    expect((await post(s, '/api/check-inbox')).status).toBe(503);
    expect(dashboardEvents()).toMatchObject([{ action: 'check-inbox', status: 503, outcome: 'error' }]);
  });

  it('records each write action by name, with variantId only where the request carried one', async () => {
    const s = await start(stub());
    await post(s, '/api/person/p1/review', { text: 'hello', variantId: 'v-review' });
    await post(s, '/api/person/p1/review', { text: 'hello' });
    await post(s, '/api/approval/a1/send', { personId: 'p1', textHash: 'h' });
    await post(s, '/api/person/p1/check-replies');
    await post(s, '/api/person/p1/check-accepted');
    await post(s, '/api/check-accepted');
    await post(s, '/api/check-inbox');
    await post(s, '/api/person/p1/variant-draft', { variantId: 'v1' });
    await post(s, '/api/person/p1/personalize', { variantId: 'v2' });
    expect(dashboardEvents().map((e) => [e.action, e.status, e.variantId])).toEqual([
      ['review', 200, 'v-review'],
      ['review', 200, undefined],
      ['send', 200, undefined],
      ['check-replies', 200, undefined],
      ['check-accepted', 200, undefined],
      ['check-accepted', 200, undefined],
      ['check-inbox', 200, undefined],
      ['variant-draft', 200, 'v1'],
      ['personalize', 200, 'v2'],
    ]);
  });

  it('a note save and a snooze are recorded', async () => {
    const id = seedPerson();
    const s = await start();
    expect((await post(s, `/api/person/${id}/note`, { note: 'private words' })).status).toBe(200);
    expect((await post(s, '/api/today/snooze', { personId: id, days: 3 })).status).toBe(200);
    expect((await post(s, '/api/today/unsnooze', { personId: id })).status).toBe(200);
    expect((await post(s, '/api/today/snooze', { personId: 'nobody', days: 3 })).status).toBe(404);
    expect(dashboardEvents().map((e) => [e.action, e.status, e.outcome])).toEqual([
      ['note', 200, 'ok'], ['snooze', 200, 'ok'], ['snooze', 200, 'ok'], ['snooze', 404, 'error'],
    ]);
  });

  it('read routes record nothing', async () => {
    const id = seedPerson();
    const s = await start(stub());
    for (const p of ['/api/runtime', '/api/summary', '/api/people', `/api/person/${id}`]) {
      await fetch(`http://127.0.0.1:${s.port}${p}`, { headers: { 'x-dashboard-token': TOKEN } });
    }
    expect(events()).toEqual([]);
  });

  it('does not record draft-check or requests rejected before routing', async () => {
    const s = await start(stub());
    expect((await post(s, '/api/person/p1/draft-check', { text: 'typing' })).status).toBe(200);
    const noToken = await fetch(`http://127.0.0.1:${s.port}/api/check-inbox`, { method: 'POST', headers: { origin: `http://127.0.0.1:${s.port}` } });
    expect(noToken.status).toBe(401);
    const noOrigin = await fetch(`http://127.0.0.1:${s.port}/api/check-inbox`, { method: 'POST', headers: { 'x-dashboard-token': TOKEN } });
    expect(noOrigin.status).toBe(403);
    expect(events()).toEqual([]);
  });

  it('the log has no message text', async () => {
    const SECRET = 'SECRET-MESSAGE-TEXT-4711';
    const id = seedPerson();
    const s = await start(stub());
    await post(s, `/api/person/${id}/review`, { text: SECRET, variantId: 'v1' });
    await post(s, `/api/person/${id}/note`, { note: SECRET });
    await post(s, `/api/person/${id}/personalize`, { variantId: 'v1' });
    const raw = fs.readFileSync(path.join(dir, 'usage.log'), 'utf8');
    expect(raw).not.toContain(SECRET);
    expect(raw).not.toContain('Secretname');
    expect(raw).not.toContain(TOKEN);
    for (const e of dashboardEvents()) {
      expect(Object.keys(e).sort().filter((k) => !['variantId'].includes(k))).toEqual(['action', 'at', 'durationMs', 'kind', 'outcome', 'status']);
    }
  });
});
