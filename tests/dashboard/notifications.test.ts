import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startDashboardServer, type DashboardServer } from '../../src/dashboard/server.js';
import { loadConfig } from '../../src/config.js';
import { Store } from '../../src/store/repository.js';
import { StateFile } from '../../src/store/state.js';

const TOKEN = 'tok';
let dir: string;
let server: DashboardServer | undefined;
let seed: Store;
let tick = 0;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-notif-'));
  const statePath = path.join(dir, 'state.json');
  seed = new Store({ stateFile: new StateFile(statePath), now: () => new Date(Date.UTC(2026, 10, 1, 0, 0, tick++)) });
});
afterEach(async () => {
  await server?.close();
  server = undefined;
  fs.rmSync(dir, { recursive: true, force: true });
});

const start = async (): Promise<DashboardServer> => {
  server = await startDashboardServer({
    config: { ...loadConfig({}), dataDir: dir, jobhuntDir: dir, requireHumanizer: false, statePath: path.join(dir, 'state.json'), dbPath: path.join(dir, 'state.db') },
    token: TOKEN, port: 0,
  });
  return server;
};
const get = (s: DashboardServer) => fetch(new URL(`/api/notifications?t=${TOKEN}`, s.url));
const dismiss = (s: DashboardServer, id: string, headers: Record<string, string> = {}) =>
  fetch(new URL(`/api/notifications/${id}/dismiss`, s.url), {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${s.port}`, 'x-dashboard-token': TOKEN, ...headers },
    body: '{}',
  });

describe('notifications API', () => {
  it('notifications endpoint lists unread and dismiss persists', async () => {
    const a = seed.addNotification({ message: 'older' });
    const b = seed.addNotification({ message: 'newer' });
    const s = await start();
    const first = await (await get(s)).json() as { notifications: Array<{ id: string }>; counts: { unread: number; total: number } };
    expect(first.notifications.map((n) => n.id)).toEqual([b.id, a.id]);
    expect(first.counts).toEqual({ unread: 2, total: 2 });

    const res = await dismiss(s, a.id);
    expect(res.status).toBe(200);
    const after = await (await get(s)).json() as { notifications: Array<{ id: string; dismissedAt?: string }>; counts: { unread: number } };
    expect(after.counts.unread).toBe(1);
    expect(after.notifications.find((n) => n.id === a.id)?.dismissedAt).toEqual(expect.any(String));
    expect(seed.listNotifications({ unreadOnly: true }).map((n) => n.id)).toEqual([b.id]);
  });

  it('keeps every unread notification and only the 20 most recent others', async () => {
    const old = seed.addNotification({ message: 'old unread' });
    for (let i = 0; i < 25; i += 1) seed.markNotification(seed.addNotification({ message: `n${i}` }).id, 'read');
    const s = await start();
    const body = await (await get(s)).json() as { notifications: Array<{ id: string }>; counts: { unread: number; total: number } };
    expect(body.notifications).toHaveLength(21);
    expect(body.notifications.at(-1)?.id).toBe(old.id);
    expect(body.counts).toEqual({ unread: 1, total: 26 });
  });

  it('dashboard write without same-origin is 403', async () => {
    const n = seed.addNotification({ message: 'x' });
    const s = await start();
    const res = await dismiss(s, n.id, { origin: 'http://evil.example' });
    expect(res.status).toBe(403);
    expect(seed.listNotifications({ unreadOnly: true })).toHaveLength(1);
  });

  it('a dismiss without the token is 401', async () => {
    const n = seed.addNotification({ message: 'x' });
    const s = await start();
    const res = await dismiss(s, n.id, { 'x-dashboard-token': 'wrong' });
    expect(res.status).toBe(401);
  });

  it('answers 404 for an unknown id', async () => {
    const s = await start();
    expect((await dismiss(s, 'ntf_missing')).status).toBe(404);
  });
});
