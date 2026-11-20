import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startDashboardServer, type DashboardServer } from '../../src/dashboard/server.js';
import { loadConfig } from '../../src/config.js';
import { recordUsage } from '../../src/usage/log.js';

let dir: string;
const running: DashboardServer[] = [];
const TOKEN = 'tok';
const NOW = new Date('2026-11-19T15:00:00.000Z');
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-route-')); });
afterEach(async () => {
  await Promise.all(running.splice(0).map((s) => s.close()));
  fs.rmSync(dir, { recursive: true, force: true });
});

const start = async (): Promise<DashboardServer> => {
  const s = await startDashboardServer({
    config: { ...loadConfig({}), dataDir: dir, jobhuntDir: dir, requireHumanizer: false, statePath: path.join(dir, 'state.json'), dbPath: path.join(dir, 'state.db') },
    token: TOKEN, port: 0, now: () => NOW,
  });
  running.push(s);
  return s;
};
const get = (s: DashboardServer, p: string, token: string | null = TOKEN) =>
  fetch(`http://127.0.0.1:${s.port}${p}`, { headers: token === null ? {} : { 'x-dashboard-token': token } });

const seed = (): void => {
  recordUsage(dir, { at: '2026-11-19T10:00:00.000Z', kind: 'mcp_tool', outcome: 'ok', tool: 'list_people', argBytes: 1, resultBytes: 1, sentTokensEst: 2, returnedTokensEst: 8, durationMs: 1 });
  recordUsage(dir, { at: '2026-11-15T10:00:00.000Z', kind: 'mcp_tool', outcome: 'ok', tool: 'get_person', argBytes: 1, resultBytes: 1, sentTokensEst: 1, returnedTokensEst: 30, durationMs: 1 });
  recordUsage(dir, { at: '2026-11-19T11:00:00.000Z', kind: 'claude_cli', outcome: 'ok', purpose: 'personalize', model: 'sonnet', inputTokens: 10, outputTokens: 5, cacheCreationTokens: 0, cacheReadTokens: 0, costUsd: 0.1, durationMs: 1, apiDurationMs: 1, attempt: 1 });
};

describe('GET /api/usage', () => {
  it('needs the dashboard token', async () => {
    const s = await start();
    expect((await get(s, '/api/usage?range=7d', null)).status).toBe(401);
    expect((await get(s, '/api/usage?range=7d', 'wrong')).status).toBe(401);
  });

  it('returns the payload for the range, defaulting to today', async () => {
    seed();
    const s = await start();
    const week = await (await get(s, '/api/usage?range=7d')).json();
    expect(week.range).toBe('7d');
    expect(week.mcp.calls).toBe(2);
    expect(week.mcp.returnedTokensEst).toBe(38);
    const today = await (await get(s, '/api/usage')).json();
    expect(today.range).toBe('today');
    expect(today.mcp.calls).toBe(1);
    expect(today.claude).toMatchObject({ calls: 1, inputTokens: 10, outputTokens: 5, costUsd: 0.1 });
  });

  it('answers 400 INVALID_INPUT for an unknown range', async () => {
    const s = await start();
    const r = await get(s, '/api/usage?range=bogus');
    expect(r.status).toBe(400);
    expect((await r.json()).code).toBe('INVALID_INPUT');
  });

  it('answers an empty payload when there is no log', async () => {
    const s = await start();
    const r = await get(s, '/api/usage?range=30d');
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ range: '30d', claude: { calls: 0 }, mcp: { calls: 0, definitionsTokensEst: null }, dashboard: [] });
  });
});

describe('GET /api/summary usageToday', () => {
  it('is null with an empty log', async () => {
    const s = await start();
    const r = await get(s, '/api/summary');
    expect(r.status).toBe(200);
    expect((await r.json()).usageToday).toBeNull();
  });

  it("carries today's tokens and cost", async () => {
    seed();
    const s = await start();
    expect((await (await get(s, '/api/summary')).json()).usageToday).toEqual({ tokensEst: 25, costUsd: 0.1 });
  });

  it('stays 200 with usageToday null when the log is unreadable', async () => {
    fs.mkdirSync(path.join(dir, 'usage.log'));
    const s = await start();
    const r = await get(s, '/api/summary');
    expect(r.status).toBe(200);
    expect((await r.json()).usageToday).toBeNull();
  });
});
