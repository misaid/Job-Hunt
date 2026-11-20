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
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-routes-')); });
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
const post = (s: DashboardServer, p: string, body: unknown = {}, headers: Record<string, string> = {}) =>
  fetch(`http://127.0.0.1:${s.port}${p}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${s.port}`, 'x-dashboard-token': TOKEN, ...headers },
    body: JSON.stringify(body),
  });

const ROUTES = ['/api/person/p1/check-replies', '/api/person/p1/check-accepted', '/api/check-accepted', '/api/check-inbox'];

const stub = (): DashboardActions => ({
  readAndDraft: vi.fn(),
  checkDraft: vi.fn(),
  review: vi.fn(),
  send: vi.fn(),
  checkReplies: vi.fn(async () => ({ newReply: true, messageCount: 3 })),
  checkAccepted: vi.fn(async () => ({ newlyConnected: 1, stillPending: 2, notChecked: 0 })),
  checkInbox: vi.fn(async () => ({ checked: 4, newReplies: [{ personId: 'p9', name: 'Ada' }], ambiguous: 1 })),
  variantDraft: vi.fn(),
  personalize: vi.fn(),
});

describe('check routes', () => {
  it('answers 503 DASHBOARD_READONLY without actions', async () => {
    const s = await start();
    for (const p of ROUTES) {
      const r = await post(s, p);
      expect([p, r.status]).toEqual([p, 503]);
      expect(await r.json()).toEqual({ error: 'start the MCP to use this', code: 'DASHBOARD_READONLY' });
    }
  });

  it('refuses GET with 405', async () => {
    const s = await start(stub());
    for (const p of ROUTES) {
      const r = await fetch(`http://127.0.0.1:${s.port}${p}`, { headers: { 'x-dashboard-token': TOKEN } });
      expect([p, r.status]).toEqual([p, 405]);
    }
  });

  it('refuses while draining', async () => {
    const a = stub();
    const s = await start(a, { isShuttingDown: () => true });
    for (const p of ROUTES) {
      const r = await post(s, p);
      expect([p, r.status]).toEqual([p, 503]);
      expect((await r.json()).code).toBe('SHUTTING_DOWN');
    }
    expect(a.checkReplies).not.toHaveBeenCalled();
    expect(a.checkAccepted).not.toHaveBeenCalled();
    expect(a.checkInbox).not.toHaveBeenCalled();
  });

  it('returns the action result as JSON', async () => {
    const a = stub();
    const s = await start(a);
    expect(await (await post(s, '/api/person/p1/check-replies')).json()).toEqual({ newReply: true, messageCount: 3 });
    expect(a.checkReplies).toHaveBeenCalledWith('p1');
    expect(await (await post(s, '/api/person/p1/check-accepted')).json()).toEqual({ newlyConnected: 1, stillPending: 2, notChecked: 0 });
    expect(a.checkAccepted).toHaveBeenLastCalledWith({ personId: 'p1' });
    expect(await (await post(s, '/api/check-accepted')).json()).toEqual({ newlyConnected: 1, stillPending: 2, notChecked: 0 });
    expect(a.checkAccepted).toHaveBeenLastCalledWith({});
    expect(await (await post(s, '/api/check-inbox')).json()).toEqual({ checked: 4, newReplies: [{ personId: 'p9', name: 'Ada' }], ambiguous: 1 });
    expect(a.checkInbox).toHaveBeenCalledTimes(1);
  });

  it('maps NOT_CONNECTED to its AppError status via actionErrorResponse', async () => {
    const a = stub();
    a.checkReplies = async () => { throw new AppError('NOT_CONNECTED', 'not connected yet', 'Wait for the invite to be accepted.'); };
    const s = await start(a);
    const r = await post(s, '/api/person/p1/check-replies');
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: 'not connected yet', code: 'NOT_CONNECTED', remedy: 'Wait for the invite to be accepted.' });
  });

  it('rejects a cross-origin POST with 403', async () => {
    const a = stub();
    const s = await start(a);
    for (const p of ROUTES) expect([p, (await post(s, p, {}, { origin: 'http://evil.example' })).status]).toEqual([p, 403]);
    expect(a.checkReplies).not.toHaveBeenCalled();
    expect(a.checkInbox).not.toHaveBeenCalled();
  });
});
