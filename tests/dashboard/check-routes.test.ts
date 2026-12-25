import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../../src/errors.js';
import type { DashboardActions } from '../../src/dashboard/actions.js';
import { useTempDir } from '../helpers/temp.js';
import { TOKEN, useDashboardServer, postJson } from '../helpers/dashboard.js';

const tmp = useTempDir();

const startServer = useDashboardServer(tmp);
const start = (actions?: DashboardActions, runtime?: { isShuttingDown(): boolean }) => startServer({ actions, runtime });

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
      const r = await postJson(s, p);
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
      const r = await postJson(s, p);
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
    expect(await (await postJson(s, '/api/person/p1/check-replies')).json()).toEqual({ newReply: true, messageCount: 3 });
    expect(a.checkReplies).toHaveBeenCalledWith('p1');
    expect(await (await postJson(s, '/api/person/p1/check-accepted')).json()).toEqual({ newlyConnected: 1, stillPending: 2, notChecked: 0 });
    expect(a.checkAccepted).toHaveBeenLastCalledWith({ personId: 'p1' });
    expect(await (await postJson(s, '/api/check-accepted')).json()).toEqual({ newlyConnected: 1, stillPending: 2, notChecked: 0 });
    expect(a.checkAccepted).toHaveBeenLastCalledWith({});
    expect(await (await postJson(s, '/api/check-inbox')).json()).toEqual({ checked: 4, newReplies: [{ personId: 'p9', name: 'Ada' }], ambiguous: 1 });
    expect(a.checkInbox).toHaveBeenCalledTimes(1);
  });

  it('maps NOT_CONNECTED to its AppError status via actionErrorResponse', async () => {
    const a = stub();
    a.checkReplies = async () => { throw new AppError('NOT_CONNECTED', 'not connected yet', 'Wait for the invite to be accepted.'); };
    const s = await start(a);
    const r = await postJson(s, '/api/person/p1/check-replies');
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: 'not connected yet', code: 'NOT_CONNECTED', remedy: 'Wait for the invite to be accepted.' });
  });

  it('rejects a cross-origin POST with 403', async () => {
    const a = stub();
    const s = await start(a);
    for (const p of ROUTES) expect([p, (await postJson(s, p, {}, { origin: 'http://evil.example' })).status]).toEqual([p, 403]);
    expect(a.checkReplies).not.toHaveBeenCalled();
    expect(a.checkInbox).not.toHaveBeenCalled();
  });
});
