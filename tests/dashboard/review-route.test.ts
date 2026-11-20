import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startDashboardServer, type DashboardServer } from '../../src/dashboard/server.js';
import { loadConfig } from '../../src/config.js';
import type { DashboardActions } from '../../src/dashboard/actions.js';

let dir: string;
const running: DashboardServer[] = [];
const TOKEN = 'tok';
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-route-')); });
afterEach(async () => {
  await Promise.all(running.splice(0).map((s) => s.close()));
  fs.rmSync(dir, { recursive: true, force: true });
});

const start = async (actions: DashboardActions): Promise<DashboardServer> => {
  const s = await startDashboardServer({
    config: { ...loadConfig({}), dataDir: dir, jobhuntDir: dir, requireHumanizer: false, statePath: path.join(dir, 'state.json'), dbPath: path.join(dir, 'state.db') },
    token: TOKEN, port: 0, actions,
  });
  running.push(s);
  return s;
};
const post = (s: DashboardServer, p: string, body: unknown) =>
  fetch(`http://127.0.0.1:${s.port}${p}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${s.port}`, 'x-dashboard-token': TOKEN },
    body: JSON.stringify(body),
  });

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
    expect((await post(s, ROUTE, { text: 'Hi', variantId: 'M1' })).status).toBe(200);
    expect(a.review).toHaveBeenCalledWith('p1', 'Hi', 'M1');
  });

  it('without a variantId the action gets none', async () => {
    const a = stub();
    const s = await start(a);
    expect((await post(s, ROUTE, { text: 'Hi' })).status).toBe(200);
    expect(a.review).toHaveBeenCalledWith('p1', 'Hi', undefined);
  });

  it('rejects an empty or non-string variantId with 400 and never calls the action', async () => {
    const a = stub();
    const s = await start(a);
    for (const variantId of ['', 7, null]) {
      const r = await post(s, ROUTE, { text: 'Hi', variantId });
      expect([variantId, r.status]).toEqual([variantId, 400]);
      expect((await r.json()).code).toBe('INVALID_INPUT');
    }
    expect(a.review).not.toHaveBeenCalled();
  });

  it('draft-check still takes only text', async () => {
    const a = stub();
    const s = await start(a);
    expect((await post(s, '/api/person/p1/draft-check', { text: 'Hi' })).status).toBe(200);
    expect(a.checkDraft).toHaveBeenCalledWith('p1', 'Hi');
  });
});
