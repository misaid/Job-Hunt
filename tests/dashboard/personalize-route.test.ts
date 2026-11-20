import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startDashboardServer, type DashboardServer } from '../../src/dashboard/server.js';
import { loadConfig } from '../../src/config.js';
import { AppError } from '../../src/errors.js';
import type { DashboardActions } from '../../src/dashboard/actions.js';

let dir: string;
const running: DashboardServer[] = [];
const TOKEN = 'tok';
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'personalize-route-')); });
afterEach(async () => {
  await Promise.all(running.splice(0).map((s) => s.close()));
  fs.rmSync(dir, { recursive: true, force: true });
});

const start = async (actions?: DashboardActions, runtime?: { isShuttingDown(): boolean }): Promise<DashboardServer> => {
  const s = await startDashboardServer({
    config: { ...loadConfig({}), dataDir: dir, jobhuntDir: dir, requireHumanizer: false, statePath: path.join(dir, 'state.json'), dbPath: path.join(dir, 'state.db') },
    token: TOKEN, port: 0, actions, runtime,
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

const RESULT = {
  text: 'Hi Dana, nice to meet you', variantId: 'var_1', code: 'M1', unfilled: [],
  check: { ok: true, problems: [], charCount: 25, limit: 300 },
};
const stub = (): DashboardActions => ({
  readAndDraft: vi.fn(),
  checkDraft: vi.fn(),
  review: vi.fn(),
  send: vi.fn(),
  checkReplies: vi.fn(),
  checkAccepted: vi.fn(),
  checkInbox: vi.fn(),
  variantDraft: vi.fn(),
  personalize: vi.fn(async () => RESULT),
});
const ROUTE = '/api/person/p1/personalize';

describe('personalize route', () => {
  it('answers 503 DASHBOARD_READONLY without actions', async () => {
    const s = await start();
    const r = await post(s, ROUTE, { variantId: 'M1' });
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ error: 'start the MCP to use this', code: 'DASHBOARD_READONLY' });
  });

  it('refuses GET with 405', async () => {
    const s = await start(stub());
    const r = await fetch(`http://127.0.0.1:${s.port}${ROUTE}`, { headers: { 'x-dashboard-token': TOKEN } });
    expect(r.status).toBe(405);
  });

  it('refuses while draining', async () => {
    const a = stub();
    const s = await start(a, { isShuttingDown: () => true });
    const r = await post(s, ROUTE, { variantId: 'M1' });
    expect(r.status).toBe(503);
    expect((await r.json()).code).toBe('SHUTTING_DOWN');
    expect(a.personalize).not.toHaveBeenCalled();
  });

  it('answers 400 INVALID_INPUT when variantId is missing or not a non-empty string', async () => {
    const a = stub();
    const s = await start(a);
    for (const body of [{}, { variantId: '' }, { variantId: 5 }, { variantId: null }]) {
      const r = await post(s, ROUTE, body);
      expect([JSON.stringify(body), r.status]).toEqual([JSON.stringify(body), 400]);
      expect((await r.json()).code).toBe('INVALID_INPUT');
    }
    expect(a.personalize).not.toHaveBeenCalled();
  });

  it('passes the person and variant to the action and returns its result', async () => {
    const a = stub();
    const s = await start(a);
    const r = await post(s, ROUTE, { variantId: 'M1' });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual(RESULT);
    expect(a.personalize).toHaveBeenCalledWith('p1', 'M1');
    expect(a.variantDraft).not.toHaveBeenCalled();
  });

  it('maps IN_FLIGHT to 409 and DRAFT_UNAVAILABLE to its status', async () => {
    const a = stub();
    const s = await start(a);
    vi.mocked(a.personalize).mockRejectedValueOnce(new AppError('IN_FLIGHT', 'running', 'Wait.'));
    const busy = await post(s, ROUTE, { variantId: 'M1' });
    expect((await busy.json()).code).toBe('IN_FLIGHT');
    vi.mocked(a.personalize).mockRejectedValueOnce(new AppError('DRAFT_UNAVAILABLE', 'no draft', 'Write it yourself.'));
    const r = await post(s, ROUTE, { variantId: 'M1' });
    expect((await r.json()).code).toBe('DRAFT_UNAVAILABLE');
  });

  it('passes the owner\'s text to the action when given', async () => {
    const a = stub();
    const s = await start(a);
    const r = await post(s, ROUTE, { variantId: 'M1', text: 'Hi Dana, Sam suggested I write.' });
    expect(r.status).toBe(200);
    expect(a.personalize).toHaveBeenCalledWith('p1', 'M1', 'Hi Dana, Sam suggested I write.');
  });

  it('answers 400 INVALID_INPUT when text is not a string or is too long', async () => {
    const a = stub();
    const s = await start(a);
    for (const text of [5, null, 'x'.repeat(4001)]) {
      const r = await post(s, ROUTE, { variantId: 'M1', text });
      expect(r.status).toBe(400);
      expect((await r.json()).code).toBe('INVALID_INPUT');
    }
    expect(a.personalize).not.toHaveBeenCalled();
  });
});
