import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveDashboardPort, startDashboardServer, type DashboardServer } from '../../src/dashboard/server.js';
import { loadConfig } from '../../src/config.js';

let dir: string;
let running: DashboardServer | undefined;
const TOKEN = 'test-token';

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-')); });
afterEach(async () => {
  await running?.close();
  running = undefined;
  fs.rmSync(dir, { recursive: true, force: true });
});

const start = async (): Promise<DashboardServer> => {
  running = await startDashboardServer({ config: { ...loadConfig({}), dataDir: dir, statePath: path.join(dir, 'state.json') }, token: TOKEN, port: 0 });
  return running;
};

describe('resolveDashboardPort', () => {
  it('defaults to 8787', () => {
    expect(resolveDashboardPort({})).toBe(8787);
  });

  it('accepts an override and rejects nonsense', () => {
    expect(resolveDashboardPort({ LINKEDIN_MCP_DASHBOARD_PORT: '9001' })).toBe(9001);
    expect(() => resolveDashboardPort({ LINKEDIN_MCP_DASHBOARD_PORT: 'seven' })).toThrow(/port number/);
    expect(() => resolveDashboardPort({ LINKEDIN_MCP_DASHBOARD_PORT: '70000' })).toThrow(/between 1 and 65535/);
  });
});

describe('startDashboardServer', () => {
  it('refuses a data route without the token', async () => {
    const server = await start();
    const response = await fetch(new URL('/api/summary', server.url).toString());
    expect(response.status).toBe(401);
  });

  it('serves the summary with the token and reports an empty store', async () => {
    const server = await start();
    const response = await fetch(new URL(`/api/summary?t=${TOKEN}`, server.url).toString());
    expect(response.status).toBe(200);
    const body = await response.json() as { counts: { people: number; acceptRate: number }; rungs: { groups: unknown[] } };
    expect(body.counts.people).toBe(0);
    expect(body.counts.acceptRate).toBe(0);
    expect(body.rungs.groups).toHaveLength(5);
  });

  it('serves variants, settings, and a 404 for a person that does not exist', async () => {
    const server = await start();
    const variants = await fetch(new URL(`/api/variants?t=${TOKEN}`, server.url).toString());
    expect(variants.status).toBe(200);
    expect(await variants.json()).toMatchObject({ variants: [] });

    const settings = await fetch(new URL(`/api/settings?t=${TOKEN}`, server.url).toString());
    expect(settings.status).toBe(200);
    const settingsBody = await settings.json() as { settings: { invitesPerDay: number } };
    expect(settingsBody.settings.invitesPerDay).toBe(10);

    const missingPerson = await fetch(new URL(`/api/person/per_missing?t=${TOKEN}`, server.url).toString());
    expect(missingPerson.status).toBe(404);
  });

  it('binds to localhost and fails loudly when the port is taken', async () => {
    const first = await start();
    expect(first.url).toContain('127.0.0.1');
    expect(first.url).toContain(`?t=${TOKEN}`);
    await expect(startDashboardServer({
      config: { ...loadConfig({}), dataDir: dir, statePath: path.join(dir, 'state.json') },
      token: TOKEN,
      port: first.port,
    })).rejects.toThrow(/already in use/);
  });
});
