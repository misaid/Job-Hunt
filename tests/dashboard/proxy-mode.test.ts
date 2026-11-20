import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hostAllowed, requireSameOrigin, startDashboardServer, type DashboardServer } from '../../src/dashboard/server.js';
import { loadConfig } from '../../src/config.js';

let dir: string;
let running: DashboardServer | undefined;
const TOKEN = 'test-token';
const TAILNET = 'box.tail1234.ts.net';

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-')); });
afterEach(async () => {
  await running?.close();
  running = undefined;
  fs.rmSync(dir, { recursive: true, force: true });
});

const reqWith = (headers: Record<string, string>): http.IncomingMessage => ({ headers }) as unknown as http.IncomingMessage;

const start = async (extraHosts?: string[]): Promise<DashboardServer> => {
  running = await startDashboardServer({
    config: { ...loadConfig({}), dataDir: dir, jobhuntDir: dir, requireHumanizer: false, statePath: path.join(dir, 'state.json'), dbPath: path.join(dir, 'state.db') },
    token: TOKEN,
    port: 0,
    extraHosts,
  });
  return running;
};

/** fetch() cannot override Host, so use node:http. */
const rawFetch = (server: DashboardServer, method: string, p: string, headers: Record<string, string>): Promise<{ status: number }> =>
  new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: server.port, method, path: p, headers }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode ?? 0 }));
    });
    r.on('error', reject);
    r.end();
  });

describe('loopback-only behaviour is unchanged without extra hosts', () => {
  it('hostAllowed accepts only loopback with the listening port', () => {
    expect(hostAllowed('127.0.0.1:8787', 8787)).toBe(true);
    expect(hostAllowed('localhost:8787', 8787)).toBe(true);
    expect(hostAllowed('127.0.0.1:1', 8787)).toBe(false);
    expect(hostAllowed(TAILNET, 8787)).toBe(false);
    expect(hostAllowed(undefined, 8787)).toBe(false);
  });

  it('requireSameOrigin accepts only the http origin of the Host', () => {
    expect(requireSameOrigin(reqWith({ host: '127.0.0.1:8787', origin: 'http://127.0.0.1:8787' }))).toBe(true);
    expect(requireSameOrigin(reqWith({ host: TAILNET, origin: `https://${TAILNET}` }))).toBe(false);
    expect(requireSameOrigin(reqWith({ host: '127.0.0.1:8787' }))).toBe(false);
  });
});

describe('proxy mode', () => {
  it('tailnet host accepted only when configured', async () => {
    expect(hostAllowed(TAILNET, 8787, [TAILNET])).toBe(true);
    expect(hostAllowed(TAILNET.toUpperCase(), 8787, [TAILNET])).toBe(true);
    expect(hostAllowed('evil.example', 8787, [TAILNET])).toBe(false);
    expect(hostAllowed(TAILNET, 8787, [])).toBe(false);
    const plain = await start();
    expect((await rawFetch(plain, 'GET', '/api/health', { host: TAILNET, 'x-dashboard-token': TOKEN })).status).toBe(403);
    await plain.close();
    const proxied = await start([TAILNET]);
    expect((await rawFetch(proxied, 'GET', '/api/health', { host: TAILNET, 'x-dashboard-token': TOKEN })).status).not.toBe(403);
  });

  it('https origin of a configured host passes; anything else is refused', () => {
    const ok = reqWith({ host: TAILNET, origin: `https://${TAILNET}` });
    expect(requireSameOrigin(ok, [TAILNET])).toBe(true);
    expect(requireSameOrigin(reqWith({ host: TAILNET, origin: 'https://evil.example' }), [TAILNET])).toBe(false);
    expect(requireSameOrigin(reqWith({ host: TAILNET, origin: `http://${TAILNET}x` }), [TAILNET])).toBe(false);
    expect(requireSameOrigin(reqWith({ host: 'evil.example', origin: 'https://evil.example' }), [TAILNET])).toBe(false);
    expect(requireSameOrigin(reqWith({ host: TAILNET }), [TAILNET])).toBe(false);
  });

  it('cross-origin POST still 403 in proxy mode', async () => {
    const proxied = await start([TAILNET]);
    const res = await rawFetch(proxied, 'POST', '/api/settings', {
      host: TAILNET, 'x-dashboard-token': TOKEN, origin: 'https://evil.example', 'content-type': 'application/json',
    });
    expect(res.status).toBe(403);
  });
});
