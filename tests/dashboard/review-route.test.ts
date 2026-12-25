import { describe, expect, it, vi } from 'vitest';
import type { DashboardActions } from '../../src/dashboard/actions.js';
import { useTempDir } from '../helpers/temp.js';
import { useDashboardServer, postJson } from '../helpers/dashboard.js';

const tmp = useTempDir();

const startServer = useDashboardServer(tmp);
const start = (actions: DashboardActions) => startServer({ actions });

const stub = (): DashboardActions => ({
  readAndDraft: vi.fn(),
  checkDraft: vi.fn(() => ({ ok: true, problems: [], charCount: 2, limit: 300 })),
  review: vi.fn(async () => ({}) as never),
  send: vi.fn(),
  checkReplies: vi.fn(),
  checkAccepted: vi.fn(),
  checkInbox: vi.fn(),
  variantDraft: vi.fn(),
});
const ROUTE = '/api/person/p1/review';

describe('review route', () => {
  it('passes variantId through to the action', async () => {
    const a = stub();
    const s = await start(a);
    expect((await postJson(s, ROUTE, { text: 'Hi', variantId: 'M1' })).status).toBe(200);
    expect(a.review).toHaveBeenCalledWith('p1', 'Hi', 'M1');
  });

  it('without a variantId the action gets none', async () => {
    const a = stub();
    const s = await start(a);
    expect((await postJson(s, ROUTE, { text: 'Hi' })).status).toBe(200);
    expect(a.review).toHaveBeenCalledWith('p1', 'Hi', undefined);
  });

  it('rejects an empty or non-string variantId with 400 and never calls the action', async () => {
    const a = stub();
    const s = await start(a);
    for (const variantId of ['', 7, null]) {
      const r = await postJson(s, ROUTE, { text: 'Hi', variantId });
      expect([variantId, r.status]).toEqual([variantId, 400]);
      expect((await r.json()).code).toBe('INVALID_INPUT');
    }
    expect(a.review).not.toHaveBeenCalled();
  });

  it('draft-check still takes only text', async () => {
    const a = stub();
    const s = await start(a);
    expect((await postJson(s, '/api/person/p1/draft-check', { text: 'Hi' })).status).toBe(200);
    expect(a.checkDraft).toHaveBeenCalledWith('p1', 'Hi');
  });
});
