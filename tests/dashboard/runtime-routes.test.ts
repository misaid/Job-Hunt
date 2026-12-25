import { describe, expect, it } from 'vitest';
import { type DashboardServer } from '../../src/dashboard/server.js';
import type { DashboardActions } from '../../src/dashboard/actions.js';
import { useTempDir } from '../helpers/temp.js';
import { TOKEN, useDashboardServer } from '../helpers/dashboard.js';

const tmp = useTempDir();
const startServer = useDashboardServer(tmp);
const start = (runtime?: { isShuttingDown(): boolean }, actions?: DashboardActions) => startServer({ runtime, actions });
const url = (s: DashboardServer, p: string, token: string | null = TOKEN) => `http://127.0.0.1:${s.port}${p}${token ? `?t=${token}` : ''}`;
const get = (s: DashboardServer, token: string | null = TOKEN) => fetch(url(s, '/api/runtime', token));

describe('GET /api/runtime', () => {
  it('needs the token', async () => {
    const s = await start({ isShuttingDown: () => false });
    expect((await get(s, null)).status).toBe(401);
  });

  it('answers liveness and says the actions are off on a standalone dashboard', async () => {
    const s = await start({ isShuttingDown: () => false });
    expect(await (await get(s)).json()).toEqual({ ok: true, actions: false });
    const bare = await start();
    expect(await (await get(bare)).json()).toEqual({ ok: true, actions: false });
  });

  it('says the actions are on when the server was started with them', async () => {
    const s = await start({ isShuttingDown: () => false }, {} as DashboardActions);
    expect(await (await get(s)).json()).toEqual({ ok: true, actions: true });
  });

  it('only answers GET, and the old hand-over routes are gone', async () => {
    const s = await start({ isShuttingDown: () => false });
    const headers = { origin: `http://127.0.0.1:${s.port}`, 'x-dashboard-token': TOKEN };
    expect((await fetch(url(s, '/api/runtime', null), { method: 'POST', headers, body: '{}' })).status).toBe(405);
    for (const p of ['/api/runtime/handover', '/api/runtime/keep']) {
      expect((await fetch(url(s, p, null), { method: 'POST', headers, body: '{}' })).status).toBe(404);
    }
  });
});

describe('draining: once shutdown began', () => {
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

  it('review, send and read-and-draft get 503 SHUTTING_DOWN once isShuttingDown is true; draft-check still answers', async () => {
    const { actions, calls } = fakeActions();
    const s = await start({ isShuttingDown: () => true }, actions);
    for (const r of await Promise.all(actionPosts(s))) {
      expect(r.status).toBe(503);
      expect(await r.json()).toMatchObject({ code: 'SHUTTING_DOWN' });
    }
    const check = await fetch(url(s, '/api/person/p1/draft-check', null), { method: 'POST', headers: { origin: `http://127.0.0.1:${s.port}`, 'x-dashboard-token': TOKEN }, body: JSON.stringify({ text: 'Hi' }) });
    expect(check.status).toBe(200);
    expect(calls).toEqual(['check']);
  });
});
