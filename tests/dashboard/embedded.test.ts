import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startDashboardServer, startDashboardServerNear, requireSameOrigin, type DashboardServer } from '../../src/dashboard/server.js';
import { loadConfig } from '../../src/config.js';
import { AppError } from '../../src/errors.js';
import type { DashboardActions } from '../../src/dashboard/actions.js';

let dir: string;
const running: DashboardServer[] = [];
const TOKEN = 'tok';
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emb-')); });
afterEach(async () => {
  await Promise.all(running.splice(0).map((s) => s.close()));
  fs.rmSync(dir, { recursive: true, force: true });
});

const cfg = () => ({ ...loadConfig({}), dataDir: dir, jobhuntDir: dir, requireHumanizer: false, statePath: path.join(dir, 'state.json'), dbPath: path.join(dir, 'state.db') });
const start = async (actions?: DashboardActions): Promise<DashboardServer> => {
  const s = await startDashboardServer({ config: cfg(), token: TOKEN, port: 0, actions });
  running.push(s);
  return s;
};
// Like the SPA: the token in a header, and the Origin a browser always sends with a POST.
const post = (s: DashboardServer, p: string, body: unknown, headers: Record<string, string> = {}, token: string | null = TOKEN) =>
  fetch(`http://127.0.0.1:${s.port}${p}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${s.port}`, ...(token ? { 'x-dashboard-token': token } : {}), ...headers },
    body: JSON.stringify(body),
  });

const ROUTES: Array<[string, unknown]> = [
  ['/api/person/p1/read-and-draft', {}],
  ['/api/person/p1/draft-check', { text: 'hi' }],
  ['/api/person/p1/review', { text: 'hi' }],
  ['/api/approval/a1/send', { personId: 'p1', textHash: 'h' }],
];

describe('dashboard without actions', () => {
  it('answers 503 DASHBOARD_READONLY with a token, 401 without', async () => {
    const s = await start();
    for (const [p, body] of ROUTES) {
      const r = await post(s, p, body);
      expect(r.status).toBe(503);
      expect(await r.json()).toEqual({ error: 'start the MCP to use this', code: 'DASHBOARD_READONLY' });
      expect((await post(s, p, body, {}, null)).status).toBe(401);
    }
  });
});

describe('dashboard with actions', () => {
  const stub = (): DashboardActions & { calls: unknown[] } => {
    const calls: unknown[] = [];
    return {
      calls,
      readAndDraft: vi.fn(async (id: string) => { calls.push(['rad', id]); return { messages: [], sentiment: 'neutral', draft: 'd', check: { ok: true, problems: [], charCount: 1, limit: 300 } }; }),
      checkDraft: vi.fn((id: string, text: string) => { calls.push(['chk', id, text]); return { ok: true, problems: [], charCount: text.length, limit: 300 }; }),
      review: vi.fn(async (id: string, text: string) => { calls.push(['rev', id, text]); return { approvalId: 'a' } as never; }),
      send: vi.fn(async (input) => { calls.push(['send', input]); return { status: 'sent', interactionAt: 'now' } as const; }),
    };
  };

  it('routes to the actions', async () => {
    const a = stub();
    const s = await start(a);
    expect((await (await post(s, '/api/person/p1/read-and-draft', {})).json()).draft).toBe('d');
    expect((await (await post(s, '/api/person/p1/draft-check', { text: 'hey' })).json()).charCount).toBe(3);
    expect((await post(s, '/api/person/p1/review', { text: 'hey' })).status).toBe(200);
    const sent = await post(s, '/api/approval/a1/send', { personId: 'p1', textHash: 'h' });
    expect(await sent.json()).toEqual({ status: 'sent', interactionAt: 'now' });
    expect(a.calls).toEqual([['rad', 'p1'], ['chk', 'p1', 'hey'], ['rev', 'p1', 'hey'], ['send', { approvalId: 'a1', personId: 'p1', textHash: 'h' }]]);
  });

  it('validates bodies with 400', async () => {
    const s = await start(stub());
    expect((await post(s, '/api/person/p1/draft-check', {})).status).toBe(400);
    expect((await post(s, '/api/person/p1/review', { text: 5 })).status).toBe(400);
    expect((await post(s, '/api/approval/a1/send', { personId: 'p1' })).status).toBe(400);
  });

  it('maps AppError codes to statuses with error, code and remedy', async () => {
    const cases: Array<[string, number]> = [
      ['INVALID_INPUT', 400], ['FORBIDDEN_CHARACTERS', 400], ['UNRESOLVED_PLACEHOLDER', 400],
      ['IN_FLIGHT', 409], ['APPROVAL_USED', 409], ['APPROVAL_CANCELED', 409], ['APPROVAL_EXPIRED', 409], ['REVIEW_STALE', 409], ['BROWSER_BUSY', 409],
      ['DRAFT_UNAVAILABLE', 503], ['MCP_STANDBY', 503],
    ];
    for (const [code, status] of cases) {
      const a = stub();
      a.readAndDraft = async () => { throw new AppError(code as never, 'boom', 'fix it'); };
      const s = await start(a);
      const r = await post(s, '/api/person/p1/read-and-draft', {});
      expect([code, r.status]).toEqual([code, status]);
      expect(await r.json()).toEqual({ error: 'boom', code, remedy: 'fix it' });
    }
  });

  it('rejects a cross-origin request with 403 but allows same-origin and no Origin', async () => {
    const s = await start(stub());
    expect((await post(s, '/api/person/p1/read-and-draft', {}, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await post(s, '/api/person/p1/read-and-draft', {}, { origin: `http://127.0.0.1:${s.port}` })).status).toBe(200);
    // A write with no Origin at all is a hand-rolled client, not the page: refused too.
    const noOrigin = await fetch(`http://127.0.0.1:${s.port}/api/person/p1/read-and-draft`, { method: 'POST', headers: { 'x-dashboard-token': TOKEN }, body: '{}' });
    expect(noOrigin.status).toBe(403);
    expect((await post(s, '/api/person/p1/read-and-draft', {})).status).toBe(200);
  });
});

describe('every write route', () => {
  it('rejects a cross-origin request with 403', async () => {
    const s = await start(undefined);
    const evil = { origin: 'http://127.0.0.1:1' };
    const routes: Array<[string, unknown]> = [
      ['/api/today/clear', { rung: 'drafted_unsent' }],
      ['/api/today/snooze', { personId: 'p1', days: 1 }],
      ['/api/today/unsnooze', { personId: 'p1' }],
      ['/api/settings', { invitesPerDay: 5 }],
      ['/api/jobs', { title: 'a', company: 'b' }],
      ...ROUTES,
    ];
    for (const [p, body] of routes) expect([p, (await post(s, p, body, evil)).status]).toEqual([p, 403]);
  });
  it('answers 400 with code INVALID_INPUT for invalid JSON on an action route', async () => {
    const s = await start();
    const a = { readAndDraft: async () => ({}) } as never;
    const t = await startDashboardServer({ config: cfg(), token: TOKEN, port: 0, actions: a });
    running.push(t);
    const bad = await fetch(`http://127.0.0.1:${t.port}/api/person/p1/review`, {
      method: 'POST', headers: { origin: `http://127.0.0.1:${t.port}`, 'x-dashboard-token': TOKEN }, body: '{nope',
    });
    expect(bad.status).toBe(400);
    expect((await bad.json()).code).toBe('INVALID_INPUT');
    void s;
  });
});

describe('requireSameOrigin', () => {
  const req = (origin: string | undefined, host = '127.0.0.1:8787') => ({ headers: { origin, host } }) as unknown as http.IncomingMessage;
  it('needs an Origin, and it must match the Host', () => {
    expect(requireSameOrigin(req(undefined))).toBe(false);
    expect(requireSameOrigin(req('http://127.0.0.1:8787'))).toBe(true);
    expect(requireSameOrigin(req('http://localhost:8787'))).toBe(false);
    expect(requireSameOrigin(req('null'))).toBe(false);
  });
});

describe('startDashboardServerNear', () => {
  it('uses the next free port when the first is taken', async () => {
    const blocker = http.createServer();
    await new Promise<void>((r) => blocker.listen(0, '127.0.0.1', () => r()));
    const taken = (blocker.address() as { port: number }).port;
    try {
      const s = await startDashboardServerNear({ config: cfg(), token: TOKEN, port: taken });
      running.push(s);
      expect(s.port).toBeGreaterThan(taken);
      expect(s.port).toBeLessThanOrEqual(taken + 10);
    } finally {
      await new Promise<void>((r) => blocker.close(() => r()));
    }
  });
});
