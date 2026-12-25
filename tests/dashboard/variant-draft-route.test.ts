import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../../src/errors.js';
import type { DashboardActions } from '../../src/dashboard/actions.js';
import { useTempDir } from '../helpers/temp.js';
import { TOKEN, useDashboardServer, postJson } from '../helpers/dashboard.js';

const tmp = useTempDir();

const startServer = useDashboardServer(tmp);
const start = (actions?: DashboardActions, runtime?: { isShuttingDown(): boolean }) => startServer({ actions, runtime });

const RESULT = {
  text: 'Hi Dana', variantId: 'var_1', code: 'M1', unfilled: [],
  check: { ok: true, problems: [], charCount: 7, limit: 300 },
};
const stub = (): DashboardActions => ({
  readAndDraft: vi.fn(),
  checkDraft: vi.fn(),
  review: vi.fn(),
  send: vi.fn(),
  checkReplies: vi.fn(),
  checkAccepted: vi.fn(),
  checkInbox: vi.fn(),
  variantDraft: vi.fn(async () => RESULT),
  personalize: vi.fn(),
});
const ROUTE = '/api/person/p1/variant-draft';

describe('variant-draft route', () => {
  it('answers 503 DASHBOARD_READONLY without actions', async () => {
    const s = await start();
    const r = await postJson(s, ROUTE, { variantId: 'M1' });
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
    const r = await postJson(s, ROUTE, { variantId: 'M1' });
    expect(r.status).toBe(503);
    expect((await r.json()).code).toBe('SHUTTING_DOWN');
    expect(a.variantDraft).not.toHaveBeenCalled();
  });

  it('answers 400 INVALID_INPUT when variantId is missing or not a non-empty string', async () => {
    const a = stub();
    const s = await start(a);
    for (const body of [{}, { variantId: '' }, { variantId: 5 }, { variantId: null }]) {
      const r = await postJson(s, ROUTE, body);
      expect([JSON.stringify(body), r.status]).toEqual([JSON.stringify(body), 400]);
      expect((await r.json()).code).toBe('INVALID_INPUT');
    }
    expect(a.variantDraft).not.toHaveBeenCalled();
  });

  it('passes the person and variant to the action and returns its result', async () => {
    const a = stub();
    const s = await start(a);
    const r = await postJson(s, ROUTE, { variantId: 'M1' });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual(RESULT);
    expect(a.variantDraft).toHaveBeenCalledWith('p1', 'M1');
  });

  it('maps NOT_FOUND to 404 and INVALID_INPUT to 400', async () => {
    const a = stub();
    const s = await start(a);
    vi.mocked(a.variantDraft).mockRejectedValueOnce(new AppError('NOT_FOUND', 'No variant', 'Call list_variants.'));
    expect((await postJson(s, ROUTE, { variantId: 'M9' })).status).toBe(404);
    vi.mocked(a.variantDraft).mockRejectedValueOnce(new AppError('INVALID_INPUT', 'not a first message', 'Pick an M code.'));
    expect((await postJson(s, ROUTE, { variantId: 'F1' })).status).toBe(400);
  });
});
