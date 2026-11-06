import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startDashboardServer, type DashboardServer } from '../../src/dashboard/server.js';
import { loadConfig } from '../../src/config.js';
import { readTakeOverRequest, writeTakeOverRequest } from '../../src/runtime/instance-lock.js';
import type { DashboardActions } from '../../src/dashboard/actions.js';

let dir: string;
const running: DashboardServer[] = [];
const TOKEN = 'tok';
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-routes-')); });
afterEach(async () => {
  await Promise.all(running.splice(0).map((s) => s.close()));
  fs.rmSync(dir, { recursive: true, force: true });
});

const start = async (runtime?: { shutdown(): void | Promise<void>; isShuttingDown?: () => boolean }, actions?: DashboardActions) => {
  const s = await startDashboardServer({ config: { ...loadConfig({}), dataDir: dir, statePath: path.join(dir, 'state.json'), dbPath: path.join(dir, 'state.db') }, token: TOKEN, port: 0, runtime, actions });
  running.push(s);
  return s;
};
const url = (s: DashboardServer, p: string, token: string | null = TOKEN) => `http://127.0.0.1:${s.port}${p}${token ? `?t=${token}` : ''}`;
const get = (s: DashboardServer, token: string | null = TOKEN) => fetch(url(s, '/api/runtime', token));
const post = (s: DashboardServer, p: string, headers: Record<string, string> = {}, token: string | null = TOKEN) =>
  fetch(url(s, p, null), {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${s.port}`, ...(token ? { 'x-dashboard-token': token } : {}), ...headers },
    body: '{}',
  });
const writeBusyLock = (busy: boolean) =>
  fs.writeFileSync(path.join(dir, 'mcp.lock'), JSON.stringify({ pid: process.pid, startedAt: 'a', lastActivityAt: 'b', busy, dashboardUrl: null }));

describe('GET /api/runtime', () => {
  it('needs the token', async () => {
    const s = await start({ shutdown: vi.fn() });
    expect((await get(s, null)).status).toBe(401);
  });

  it('returns null with no request, and the request time (not the pid) when one exists', async () => {
    const s = await start({ shutdown: vi.fn() });
    expect(await (await get(s)).json()).toEqual({ takeOverRequest: null });
    writeTakeOverRequest(dir, { requesterPid: process.pid });
    const body = await (await get(s)).json() as { takeOverRequest: { requestedAt: string } };
    expect(Object.keys(body.takeOverRequest)).toEqual(['requestedAt']);
    expect(body.takeOverRequest.requestedAt).toBe(readTakeOverRequest(dir)!.requestedAt);
  });

  it('is null in a standalone dashboard even if a file exists', async () => {
    writeTakeOverRequest(dir, { requesterPid: process.pid });
    const s = await start();
    expect(await (await get(s)).json()).toEqual({ takeOverRequest: null });
  });
});

describe('POST /api/runtime/handover and keep', () => {
  it('handover answers 202 and then runs the injected shutdown once', async () => {
    const shutdown = vi.fn();
    const s = await start({ shutdown });
    writeTakeOverRequest(dir, { requesterPid: process.pid });
    const r = await post(s, '/api/runtime/handover');
    expect(r.status).toBe(202);
    await vi.waitFor(() => expect(shutdown).toHaveBeenCalledTimes(1));
    // The request stays, marked, for the waiting session.
    expect(readTakeOverRequest(dir)).toMatchObject({ requesterPid: process.pid, handedOver: true });
    await post(s, '/api/runtime/handover').catch(() => undefined);
    expect(shutdown).toHaveBeenCalledTimes(1);
  });

  it('handover is refused with 409 IN_FLIGHT while a send is running', async () => {
    const shutdown = vi.fn();
    const s = await start({ shutdown });
    writeTakeOverRequest(dir, { requesterPid: process.pid });
    writeBusyLock(true);
    const r = await post(s, '/api/runtime/handover');
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ code: 'IN_FLIGHT', error: 'a message is being sent; try again when it finishes' });
    await new Promise((res) => setTimeout(res, 50));
    expect(shutdown).not.toHaveBeenCalled();
    expect(readTakeOverRequest(dir)).not.toBeNull();
  });

  it('handover with no request does nothing', async () => {
    const shutdown = vi.fn();
    const s = await start({ shutdown });
    const r = await post(s, '/api/runtime/handover');
    expect(r.status).toBe(409);
    await new Promise((res) => setTimeout(res, 50));
    expect(shutdown).not.toHaveBeenCalled();
  });

  it('keep clears the request, does not shut down, and the route then returns null', async () => {
    const shutdown = vi.fn();
    const s = await start({ shutdown });
    writeTakeOverRequest(dir, { requesterPid: process.pid });
    const r = await post(s, '/api/runtime/keep');
    expect(r.status).toBe(200);
    expect(fs.existsSync(path.join(dir, 'takeover-request.json'))).toBe(false);
    expect(await (await get(s)).json()).toEqual({ takeOverRequest: null });
    expect(shutdown).not.toHaveBeenCalled();
  });

  it('are 503 DASHBOARD_READONLY without a runtime, 401 without a token, 403 cross-origin, 405 on GET', async () => {
    const bare = await start();
    for (const p of ['/api/runtime/handover', '/api/runtime/keep']) {
      const r = await post(bare, p);
      expect(r.status).toBe(503);
      expect(await r.json()).toMatchObject({ code: 'DASHBOARD_READONLY' });
    }
    const shutdown = vi.fn();
    const s = await start({ shutdown });
    writeTakeOverRequest(dir, { requesterPid: process.pid });
    expect((await post(s, '/api/runtime/handover', {}, null)).status).toBe(401);
    expect((await post(s, '/api/runtime/handover', { origin: 'http://evil.example' })).status).toBe(403);
    expect((await fetch(url(s, '/api/runtime/handover'))).status).toBe(405);
    expect(shutdown).not.toHaveBeenCalled();
    expect(readTakeOverRequest(dir)).not.toBeNull();
  });
});

describe('draining: after an accepted hand-over or once shutdown began', () => {
  const fakeActions = () => {
    const calls: string[] = [];
    const actions: DashboardActions = {
      readAndDraft: async () => { calls.push('read'); return {} as never; },
      checkDraft: () => { calls.push('check'); return { ok: true, problems: [], charCount: 2, limit: 8000 }; },
      review: async () => { calls.push('review'); return {} as never; },
      send: async () => { calls.push('send'); return { status: 'sent', interactionAt: 'x' }; },
    };
    return { actions, calls };
  };
  const actionPosts = (s: DashboardServer) => {
    const headers = { origin: `http://127.0.0.1:${s.port}`, 'x-dashboard-token': TOKEN };
    return [
      fetch(url(s, '/api/person/p1/read-and-draft', null), { method: 'POST', headers, body: '{}' }),
      fetch(url(s, '/api/person/p1/review', null), { method: 'POST', headers, body: JSON.stringify({ text: 'Hi' }) }),
      fetch(url(s, '/api/approval/a1/send', null), { method: 'POST', headers, body: JSON.stringify({ personId: 'p1', textHash: 'h' }) }),
    ];
  };

  it('keep after an accepted hand-over is refused 503 SHUTTING_DOWN and the handed-over request stays', async () => {
    let release!: () => void;
    const shutdown = vi.fn(() => new Promise<void>((r) => { release = r; }));
    const s = await start({ shutdown });
    writeTakeOverRequest(dir, { requesterPid: process.pid });
    expect((await post(s, '/api/runtime/handover')).status).toBe(202);
    const kept = await post(s, '/api/runtime/keep');
    expect(kept.status).toBe(503);
    expect(await kept.json()).toMatchObject({ code: 'SHUTTING_DOWN' });
    expect(readTakeOverRequest(dir)).toMatchObject({ handedOver: true });
    const again = await post(s, '/api/runtime/handover');
    expect(again.status).toBe(503);
    expect(await again.json()).toMatchObject({ code: 'SHUTTING_DOWN' });
    await vi.waitFor(() => expect(shutdown).toHaveBeenCalledTimes(1));
    release();
  });

  it('review, send and read-and-draft get 503 SHUTTING_DOWN after a hand-over; draft-check still answers', async () => {
    const { actions, calls } = fakeActions();
    const s = await start({ shutdown: () => new Promise<void>(() => undefined) }, actions);
    writeTakeOverRequest(dir, { requesterPid: process.pid });
    expect((await post(s, '/api/runtime/handover')).status).toBe(202);
    for (const r of await Promise.all(actionPosts(s))) {
      expect(r.status).toBe(503);
      expect(await r.json()).toMatchObject({ code: 'SHUTTING_DOWN' });
    }
    const check = await fetch(url(s, '/api/person/p1/draft-check', null), { method: 'POST', headers: { origin: `http://127.0.0.1:${s.port}`, 'x-dashboard-token': TOKEN }, body: JSON.stringify({ text: 'Hi' }) });
    expect(check.status).toBe(200);
    expect(calls).toEqual(['check']);
  });

  it('a signal-driven shutdown (isShuttingDown) refuses the same routes and both banner answers', async () => {
    const { actions, calls } = fakeActions();
    let down = false;
    const shutdown = vi.fn();
    const s = await start({ shutdown, isShuttingDown: () => down }, actions);
    writeTakeOverRequest(dir, { requesterPid: process.pid });
    down = true;
    for (const r of await Promise.all(actionPosts(s))) {
      expect(r.status).toBe(503);
      expect(await r.json()).toMatchObject({ code: 'SHUTTING_DOWN' });
    }
    for (const p of ['/api/runtime/handover', '/api/runtime/keep']) {
      const r = await post(s, p);
      expect(r.status).toBe(503);
      expect(await r.json()).toMatchObject({ code: 'SHUTTING_DOWN' });
    }
    expect(calls).toEqual([]);
    expect(shutdown).not.toHaveBeenCalled();
    expect(readTakeOverRequest(dir)).not.toBeNull();
  });
});
