import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startDashboardServer, type DashboardServer } from '../../src/dashboard/server.js';
import { loadConfig } from '../../src/config.js';
import { savePrompt } from '../../src/prompts/store.js';

let dir: string;
let jobhunt: string;
const running: DashboardServer[] = [];
const TOKEN = 'tok';
const SECRET_CLIENT_KEY = 'client-secret-key-4f9d1c';
const SECRET_TOKEN_FILE = 'dashboard-secret-token-77ab';
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'me-route-'));
  jobhunt = fs.mkdtempSync(path.join(os.tmpdir(), 'me-jobhunt-'));
});
afterEach(async () => {
  await Promise.all(running.splice(0).map((s) => s.close()));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(jobhunt, { recursive: true, force: true });
});

const start = async (): Promise<DashboardServer> => {
  const s = await startDashboardServer({
    config: { ...loadConfig({}), dataDir: dir, jobhuntDir: jobhunt, profileDir: path.join(dir, 'profile'), requireHumanizer: false, statePath: path.join(dir, 'state.json'), dbPath: path.join(dir, 'state.db') },
    token: TOKEN, port: 0, now: () => new Date('2026-11-20T12:00:00.000Z'),
  });
  running.push(s);
  return s;
};
const get = (s: DashboardServer, token: string | null = TOKEN) =>
  fetch(`http://127.0.0.1:${s.port}/api/me`, { headers: token === null ? {} : { 'x-dashboard-token': token } });

describe('GET /api/me', () => {
  it('needs the dashboard token', async () => {
    const s = await start();
    expect((await get(s, null)).status).toBe(401);
  });

  it('shows the personal files, the stored counts and where things live', async () => {
    fs.writeFileSync(path.join(jobhunt, 'profile.md'), '# Me\nI like Rust.');
    fs.writeFileSync(path.join(jobhunt, 'application-data.md'), 'Work authorization: Canadian citizen');
    fs.writeFileSync(path.join(jobhunt, 'job-history.md'), 'x'.repeat(25_000));
    fs.mkdirSync(path.join(jobhunt, 'resume'));
    fs.writeFileSync(path.join(jobhunt, 'resume', 'cv.tex'), 'tex');
    savePrompt(dir, 'first_message', 'My own wording.');
    const s = await start();
    const body = await (await get(s)).json();
    const byName = (n: string) => body.files.find((f: { name: string }) => f.name === n);
    expect(byName('profile.md').text).toContain('I like Rust.');
    expect(byName('application-data.md').text).toContain('Canadian citizen');
    // The long history is listed, not dumped.
    expect(byName('job-history.md')).toMatchObject({ bytes: 25_000, text: null });
    expect(body.resumeFiles).toEqual(['cv.tex']);
    expect(body.stored).toMatchObject({ people: 0, campaigns: 0, jobs: 0, messagesSent: 0 });
    expect(body.customPrompts).toEqual(['first_message']);
    expect(body.locations).toEqual({ data: dir, jobhunt });
  });

  it('lists connected clients by name only and never returns a key or the dashboard token', async () => {
    fs.writeFileSync(path.join(dir, 'clients.json'), JSON.stringify({ claude: SECRET_CLIENT_KEY, codex: 'other-key-1' }));
    fs.writeFileSync(path.join(dir, 'dashboard-token'), SECRET_TOKEN_FILE);
    const s = await start();
    const text = await (await get(s)).text();
    const body = JSON.parse(text);
    expect(body.connections.mcpClients).toEqual(['claude', 'codex']);
    expect(body.connections.dashboardToken).toBe(true);
    expect(text).not.toContain(SECRET_CLIENT_KEY);
    expect(text).not.toContain('other-key-1');
    expect(text).not.toContain(SECRET_TOKEN_FILE);
  });

  it('copes with a missing jobhunt folder and no clients file', async () => {
    fs.rmSync(jobhunt, { recursive: true, force: true });
    const s = await start();
    const r = await get(s);
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.files).toEqual([]);
    expect(body.connections.mcpClients).toEqual([]);
  });
});
