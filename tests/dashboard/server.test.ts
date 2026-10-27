import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveDashboardPort, startDashboardServer, type DashboardServer } from '../../src/dashboard/server.js';
import { loadConfig } from '../../src/config.js';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';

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
    expect(body.rungs.groups).toHaveLength(6);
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

  it('clears an accepted rung over POST with the token', async () => {
    const statePath = path.join(dir, 'state.json');
    const seed = new Store({ stateFile: new StateFile(statePath), now: () => new Date() });
    const created = seed.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'jd' });
    const person = seed.upsertPerson({
      profileSlug: 'dana', name: 'Dana', headline: 'Engineer', company: 'Acme',
      profileUrl: 'https://www.linkedin.com/in/dana', degree: 1,
    });
    seed.upsertTarget(created.id, person.id, 60, {
      functionRelevance: 60, persona: 0, personaKind: 'other', degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 60,
    });
    seed.updateTargetStatus(created.id, person.id, 'connected');
    seed.appendInteraction({ type: 'accept_detected', personId: person.id, campaignId: created.id });

    const server = await start();

    const anonymous = await fetch(new URL('/api/today/clear', server.url), {
      method: 'POST', body: JSON.stringify({ rung: 'accepted_not_messaged' }),
    });
    expect(anonymous.status).toBe(401);

    const wrongMethod = await fetch(new URL(`/api/today/clear?t=${TOKEN}`, server.url));
    expect(wrongMethod.status).toBe(405);

    const unknownRung = await fetch(new URL(`/api/today/clear?t=${TOKEN}`, server.url), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rung: 'new_jobs' }),
    });
    expect(unknownRung.status).toBe(400);

    const cleared = await fetch(new URL(`/api/today/clear?t=${TOKEN}`, server.url), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rung: 'accepted_not_messaged' }),
    });
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).toEqual({ cleared: 1, skipped: 0 });
    expect(seed.getTarget(created.id, person.id)?.status).toBe('not_reached_out');
  });

  it('updates settings over POST with the same validation as the MCP tool', async () => {
    const server = await start();

    const anonymous = await fetch(new URL('/api/settings', server.url), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ invitesPerDay: 5 }),
    });
    expect(anonymous.status).toBe(401);

    const invalid = await fetch(new URL(`/api/settings?t=${TOKEN}`, server.url), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ minDelayMs: 20_000 }),
    });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ error: expect.stringMatching(/minDelayMs/) });

    const unknown = await fetch(new URL(`/api/settings?t=${TOKEN}`, server.url), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ invitePerDay: 5 }),
    });
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toMatchObject({ error: expect.stringMatching(/unknown setting/) });

    const updated = await fetch(new URL(`/api/settings?t=${TOKEN}`, server.url), {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ invitesPerDay: 5, followUpAfterDays: 4, timezone: 'America/Edmonton' }),
    });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({
      settings: { invitesPerDay: 5, followUpAfterDays: 4, timezone: 'America/Edmonton' },
    });

    const readBack = await fetch(new URL(`/api/settings?t=${TOKEN}`, server.url).toString());
    expect(await readBack.json()).toMatchObject({ settings: { invitesPerDay: 5, followUpAfterDays: 4 } });
  });

  it('refuses a settings write through GET', async () => {
    const server = await start();
    const response = await fetch(new URL(`/api/settings?t=${TOKEN}`, server.url), {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ invitesPerDay: 5 }),
    });
    expect(response.status).toBe(405);
  });

  it('refuses a clear with a malformed body', async () => {
    const server = await start();
    const response = await fetch(new URL(`/api/today/clear?t=${TOKEN}`, server.url), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{not json',
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: expect.stringMatching(/valid JSON/) });
  });

  it('clears a stale draft without recording a send', async () => {
    const statePath = path.join(dir, 'state.json');
    const seed = new Store({ stateFile: new StateFile(statePath), now: () => new Date() });
    const created = seed.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'jd' });
    const person = seed.upsertPerson({
      profileSlug: 'dana', name: 'Dana', headline: 'Engineer', company: 'Acme',
      profileUrl: 'https://www.linkedin.com/in/dana', degree: 2,
    });
    seed.appendInteraction({ type: 'message_prepared', personId: person.id, campaignId: created.id });

    const server = await start();
    const cleared = await fetch(new URL(`/api/today/clear?t=${TOKEN}`, server.url), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rung: 'drafted_unsent' }),
    });
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).toEqual({ cleared: 1, skipped: 0 });

    const summary = await fetch(new URL(`/api/summary?t=${TOKEN}`, server.url).toString());
    const body = await summary.json() as { rungs: { groups: Array<{ rung: string; entries: unknown[] }> } };
    expect(body.rungs.groups.find((group) => group.rung === 'drafted_unsent')?.entries).toEqual([]);
    expect(seed.listInteractions({ personId: person.id, type: 'message_sent' })).toEqual([]);
  });
});
