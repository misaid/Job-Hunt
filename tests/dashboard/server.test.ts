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

/** What the SPA sends on a write: the token in a header (never in the URL) and the Origin a browser always adds to a POST. */
const auth = (server: DashboardServer) => ({ 'x-dashboard-token': TOKEN, origin: `http://127.0.0.1:${server.port}` });

const start = async (): Promise<DashboardServer> => {
  running = await startDashboardServer({ config: { ...loadConfig({}), dataDir: dir, jobhuntDir: dir, requireHumanizer: false, statePath: path.join(dir, 'state.json'), dbPath: path.join(dir, 'state.db') }, token: TOKEN, port: 0 });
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

  it('puts the live browser queue in the summary when the MCP embeds the dashboard', async () => {
    running = await startDashboardServer({
      config: { ...loadConfig({}), dataDir: dir, jobhuntDir: dir, requireHumanizer: false, statePath: path.join(dir, 'state.json'), dbPath: path.join(dir, 'state.db') },
      token: TOKEN,
      port: 0,
      browserQueue: () => ({ holding: 'send_message', waiting: [{ label: 'read_thread', priority: 'interactive' }] }),
    });
    const response = await fetch(new URL(`/api/summary?t=${TOKEN}`, running.url).toString());
    expect((await response.json() as { browserQueue: unknown }).browserQueue).toEqual({ holding: 'send_message', waiting: 1 });
  });

  it('reports an idle browser queue when nothing provides one', async () => {
    const server = await start();
    const response = await fetch(new URL(`/api/summary?t=${TOKEN}`, server.url).toString());
    expect((await response.json() as { browserQueue: unknown }).browserQueue).toEqual({ holding: null, waiting: 0 });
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
      config: { ...loadConfig({}), dataDir: dir, jobhuntDir: dir, requireHumanizer: false, statePath: path.join(dir, 'state.json'), dbPath: path.join(dir, 'state.db') },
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

    const bulk = await fetch(new URL(`/api/today/clear`, server.url), {
      method: 'POST', headers: { ...auth(server), 'content-type': 'application/json' }, body: JSON.stringify({ rung: 'accepted_not_messaged' }),
    });
    expect(bulk.status).toBe(400);
    expect(seed.getTarget(created.id, person.id)?.status).toBe('connected');

    const unknownRung = await fetch(new URL(`/api/today/clear`, server.url), {
      method: 'POST', headers: { ...auth(server), 'content-type': 'application/json' }, body: JSON.stringify({ rung: 'new_jobs' }),
    });
    expect(unknownRung.status).toBe(400);

    const cleared = await fetch(new URL(`/api/today/clear`, server.url), {
      method: 'POST', headers: { ...auth(server), 'content-type': 'application/json' }, body: JSON.stringify({ rung: 'accepted_not_messaged', personId: person.id }),
    });
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).toEqual({ cleared: 1, skipped: 0 });
    expect(seed.getTarget(created.id, person.id)?.status).toBe('not_reached_out');
  });

  it('snoozes and un-snoozes a person over POST, validating the input', async () => {
    const seed = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => new Date() });
    const person = seed.upsertPerson({
      profileSlug: 'dana', name: 'Dana', headline: 'Engineer', company: 'Acme',
      profileUrl: 'https://www.linkedin.com/in/dana', degree: 1,
    });
    const server = await start();
    const post = (route: string, body: unknown): Promise<Response> => fetch(new URL(route, server.url), {
      method: 'POST', headers: { ...auth(server), 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    expect((await fetch(new URL('/api/today/snooze', server.url), { method: 'POST', body: '{}' })).status).toBe(401);
    expect((await fetch(new URL(`/api/today/snooze?t=${TOKEN}`, server.url))).status).toBe(405);
    expect((await post('/api/today/snooze', { personId: 'nobody', days: 1 })).status).toBe(404);
    expect((await post('/api/today/snooze', { personId: person.id, days: 0 })).status).toBe(400);
    expect((await post('/api/today/snooze', { personId: person.id, days: 'soon' })).status).toBe(400);
    const ok = await post('/api/today/snooze', { personId: person.id, days: 3 });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ personId: person.id });
    expect(seed.raw().interactions.some((i) => i.type === 'snoozed' && i.personId === person.id && i.until !== undefined)).toBe(true);
    expect((await post('/api/today/unsnooze', { personId: person.id })).status).toBe(200);
    expect(seed.raw().interactions.at(-1)?.type).toBe('snooze_cleared');
  });

  it('clears a due follow-up for one person, by rung and personId, over POST', async () => {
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
    seed.setPersonRelationship(person.id, 'connected', 1);
    seed.appendInteraction({
      type: 'message_sent', personId: person.id, campaignId: created.id, outcome: 'ok',
      at: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
    });

    const server = await start();
    const cleared = await fetch(new URL(`/api/today/clear`, server.url), {
      method: 'POST', headers: { ...auth(server), 'content-type': 'application/json' },
      body: JSON.stringify({ rung: 'followups_due', personId: person.id, campaignId: created.id }),
    });
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).toEqual({ cleared: 1, skipped: 0 });
    expect(seed.listInteractions({ personId: person.id, type: 'followup_cleared' })).toHaveLength(1);
  });

  it('refuses a clear with a non-string personId', async () => {
    const server = await start();
    const response = await fetch(new URL(`/api/today/clear`, server.url), {
      method: 'POST', headers: { ...auth(server), 'content-type': 'application/json' },
      body: JSON.stringify({ rung: 'accepted_not_messaged', personId: 5 }),
    });
    expect(response.status).toBe(400);
  });

  it('updates settings over POST with the same validation as the MCP tool', async () => {
    const server = await start();

    const anonymous = await fetch(new URL('/api/settings', server.url), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ invitesPerDay: 5 }),
    });
    expect(anonymous.status).toBe(401);

    const invalid = await fetch(new URL(`/api/settings`, server.url), {
      method: 'POST', headers: { ...auth(server), 'content-type': 'application/json' }, body: JSON.stringify({ minDelayMs: 20_000 }),
    });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ error: expect.stringMatching(/minDelayMs/) });

    const unknown = await fetch(new URL(`/api/settings`, server.url), {
      method: 'POST', headers: { ...auth(server), 'content-type': 'application/json' }, body: JSON.stringify({ invitePerDay: 5 }),
    });
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toMatchObject({ error: expect.stringMatching(/unknown setting/) });

    const updated = await fetch(new URL(`/api/settings`, server.url), {
      method: 'POST', headers: { ...auth(server), 'content-type': 'application/json' },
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
    const response = await fetch(new URL('/api/settings', server.url), {
      method: 'PUT', headers: { 'content-type': 'application/json', ...auth(server) }, body: JSON.stringify({ invitesPerDay: 5 }),
    });
    expect(response.status).toBe(405);
  });

  it('refuses a clear with a malformed body', async () => {
    const server = await start();
    const response = await fetch(new URL(`/api/today/clear`, server.url), {
      method: 'POST', headers: { ...auth(server), 'content-type': 'application/json' }, body: '{not json',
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
    const approval = seed.createApproval({ kind: 'message', payload: { personId: person.id, profileSlug: 'dana', campaignId: created.id, text: 'Hi Dana' }, preview: 'Hi Dana' });

    const server = await start();
    const cleared = await fetch(new URL(`/api/today/clear`, server.url), {
      method: 'POST', headers: { ...auth(server), 'content-type': 'application/json' }, body: JSON.stringify({ rung: 'drafted_unsent', personId: person.id }),
    });
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).toEqual({ cleared: 1, skipped: 0, canceledApprovals: [approval.id] });
    expect(seed.getApproval(approval.id).canceledAt).toBeDefined();

    const summary = await fetch(new URL(`/api/summary?t=${TOKEN}`, server.url).toString());
    const body = await summary.json() as { rungs: { groups: Array<{ rung: string; entries: unknown[] }> } };
    expect(body.rungs.groups.find((group) => group.rung === 'drafted_unsent')?.entries).toEqual([]);
    expect(seed.listInteractions({ personId: person.id, type: 'message_sent' })).toEqual([]);
  });

  describe('job routes', () => {
    const seedJob = () => {
      const seed = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => new Date() });
      return { seed, job: seed.addAppliedJob({ company: 'Acme', title: 'Engineer' }) };
    };
    const post = (server: DashboardServer, route: string, body: unknown) => fetch(new URL(`${route}`, server.url), {
      method: 'POST', headers: { ...auth(server), 'content-type': 'application/json' }, body: JSON.stringify(body),
    });

    it('serves job detail and 404s for an unknown job', async () => {
      const { job } = seedJob();
      const server = await start();
      const ok = await fetch(new URL(`/api/job/${job.id}?t=${TOKEN}`, server.url));
      expect(ok.status).toBe(200);
      expect(await ok.json()).toMatchObject({ job: { id: job.id, title: 'Engineer' }, campaign: null });
      expect((await fetch(new URL(`/api/job/job_missing?t=${TOKEN}`, server.url))).status).toBe(404);
    });

    it('moves a job to a board stage and persists it', async () => {
      const { seed, job } = seedJob();
      const server = await start();
      const res = await post(server, `/api/job/${job.id}/status`, { status: 'onsite' });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ id: job.id, status: 'onsite' });
      expect(seed.getJob(job.id).status).toBe('onsite');
    });

    it('refuses statuses the board does not set, and unknown jobs', async () => {
      const { job } = seedJob();
      const server = await start();
      expect((await post(server, `/api/job/${job.id}/status`, { status: 'new' })).status).toBe(400);
      expect((await post(server, `/api/job/${job.id}/status`, {})).status).toBe(400);
      expect((await post(server, '/api/job/job_missing/status', { status: 'offer' })).status).toBe(404);
      expect((await post(server, '/api/job/job_missing/restore', {})).status).toBe(404);
    });

    it('requires the token for job writes', async () => {
      const { job } = seedJob();
      const server = await start();
      const res = await fetch(new URL(`/api/job/${job.id}/status`, server.url), { method: 'POST', body: JSON.stringify({ status: 'offer' }) });
      expect(res.status).toBe(401);
    });

    it('clears a job and restores it to the stage it came from', async () => {
      const { seed, job } = seedJob();
      const server = await start();
      await post(server, `/api/job/${job.id}/status`, { status: 'onsite' });
      const cleared = await post(server, `/api/job/${job.id}/status`, { status: 'skipped' });
      expect(await cleared.json()).toMatchObject({ status: 'skipped', previousStatus: 'onsite' });
      const restored = await post(server, `/api/job/${job.id}/restore`, {});
      expect(await restored.json()).toMatchObject({ status: 'onsite', previousStatus: null });
      expect(seed.getJob(job.id).status).toBe('onsite');
    });

    it('sets and clears an interview time', async () => {
      const { seed, job } = seedJob();
      const server = await start();
      const set = await post(server, `/api/job/${job.id}/interview`, { at: '2026-10-30T20:00:00.000Z' });
      expect(await set.json()).toMatchObject({ id: job.id, interviewAt: '2026-10-30T20:00:00.000Z' });
      expect(seed.getJob(job.id).interviewAt).toBe('2026-10-30T20:00:00.000Z');
      const cleared = await post(server, `/api/job/${job.id}/interview`, { at: null });
      expect(await cleared.json()).toMatchObject({ interviewAt: null });
      expect((await post(server, `/api/job/${job.id}/interview`, { at: 'soon' })).status).toBe(400);
      expect((await post(server, `/api/job/${job.id}/interview`, {})).status).toBe(400);
      expect((await post(server, '/api/job/job_missing/interview', { at: null })).status).toBe(404);
    });

    it('saves a pasted job description and shows it in the job detail', async () => {
      const { seed, job } = seedJob();
      const server = await start();
      expect((await post(server, `/api/job/${job.id}/description`, { description: 'Reset passwords and image laptops.' })).status).toBe(200);
      expect(seed.getJob(job.id).description).toBe('Reset passwords and image laptops.');
      const detail = await (await fetch(`${server.url}`.replace(/\/\?t=.*/, '') + `/api/job/${job.id}?t=${new URL(server.url).searchParams.get('t')}`)).json();
      expect(detail).toMatchObject({ description: 'Reset passwords and image laptops.' });
      expect((await post(server, `/api/job/${job.id}/description`, {})).status).toBe(400);
      expect((await post(server, '/api/job/job_missing/description', { description: 'x' })).status).toBe(404);
    });

    it('sets and clears the company id and URL with validation, token and same-origin', async () => {
      const { seed } = seedJob();
      const campaign = seed.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'x' });
      const server = await start();
      const path = `/api/campaign/${campaign.id}/company`;
      const set = await post(server, path, { companyId: '12345', companyUrl: 'https://www.linkedin.com/company/acme/' });
      expect(await set.json()).toMatchObject({ id: campaign.id, companyId: '12345', companyUrl: 'https://www.linkedin.com/company/acme/' });
      expect(seed.getCampaign(campaign.id).companyId).toBe('12345');
      expect((await post(server, path, { companyId: 'abc' })).status).toBe(400);
      expect((await post(server, path, { companyUrl: 'https://evil.example/company/acme' })).status).toBe(400);
      expect((await post(server, path, { companyUrl: 'http://www.linkedin.com/company/acme' })).status).toBe(400);
      expect((await post(server, path, {})).status).toBe(400);
      expect((await post(server, path, { other: 1 })).status).toBe(400);
      expect(seed.getCampaign(campaign.id).companyId).toBe('12345');
      const cleared = await post(server, path, { companyId: null, companyUrl: '' });
      expect(await cleared.json()).toMatchObject({ companyId: null, companyUrl: null });
      expect(seed.getCampaign(campaign.id).companyId).toBeUndefined();
      expect((await post(server, '/api/campaign/cmp_missing/company', { companyId: null })).status).toBe(404);
      const anonymous = await fetch(new URL(path, server.url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"companyId":"1"}' });
      expect(anonymous.status).toBe(401);
      const crossOrigin = await fetch(new URL(path, server.url), { method: 'POST', headers: { 'content-type': 'application/json', 'x-dashboard-token': TOKEN, origin: 'http://evil.example' }, body: '{"companyId":"1"}' });
      expect(crossOrigin.status).toBe(403);
      expect((await fetch(new URL(`${path}?t=${TOKEN}`, server.url))).status).toBe(405);
    });

    it('archives and restores a campaign, 404ing for an unknown one', async () => {
      const { seed } = seedJob();
      const campaign = seed.createCampaign({ company: 'Acme', roleTitle: 'SWE', jobDescription: 'x' });
      const server = await start();
      const archived = await post(server, `/api/campaign/${campaign.id}/archive`, {});
      expect(archived.status).toBe(200);
      expect(await archived.json()).toMatchObject({ id: campaign.id, archivedAt: expect.any(String) });
      expect(seed.getCampaign(campaign.id).archivedAt).toBeDefined();
      const list = await (await fetch(new URL(`/api/campaigns?t=${TOKEN}`, server.url))).json() as { campaigns: Array<{ archivedAt: string | null }> };
      expect(list.campaigns[0]?.archivedAt).not.toBeNull();
      const restored = await post(server, `/api/campaign/${campaign.id}/unarchive`, {});
      expect(await restored.json()).toMatchObject({ id: campaign.id, archivedAt: null });
      expect((await post(server, '/api/campaign/cmp_missing/archive', {})).status).toBe(404);
      expect((await fetch(new URL(`/api/campaign/${campaign.id}/archive?t=${TOKEN}`, server.url))).status).toBe(405);
    });

    it('adds an application as an applied job', async () => {
      const server = await start();
      const res = await post(server, '/api/jobs', { title: '  Data Engineer ', company: 'Globex' });
      expect(res.status).toBe(201);
      expect(await res.json()).toMatchObject({ title: 'Data Engineer', company: 'Globex', status: 'applied' });
      expect((await post(server, '/api/jobs', { title: 'Data Engineer', company: '   ' })).status).toBe(400);
      expect((await post(server, '/api/jobs', { company: 'Globex' })).status).toBe(400);
    });

    it('adding the same application twice reuses one job, and moves an existing new job to applied', async () => {
      const { seed } = seedJob();
      const server = await start();
      const first = await post(server, '/api/jobs', { title: 'Data Engineer', company: 'Globex' });
      const second = await post(server, '/api/jobs', { title: ' data engineer ', company: 'GLOBEX' });
      expect(first.status).toBe(201);
      expect(second.status).toBe(200);
      expect((await second.json() as { id: string }).id).toBe((await first.json() as { id: string }).id);
      expect(seed.listJobs().filter((job) => job.company.toLowerCase() === 'globex')).toHaveLength(1);

      const { job: found } = seed.upsertDiscoveredJob({ source: 'other', title: 'Site Reliability Engineer', company: 'Initech' });
      expect(found.status).toBe('new');
      const added = await (await post(server, '/api/jobs', { title: 'Site Reliability Engineer', company: 'Initech' })).json() as { id: string; status: string };
      expect(added).toMatchObject({ id: found.id, status: 'applied' });
    });
  });
});

describe('dashboard hardening', () => {
  const rawGet = (port: number, pathAndQuery: string, headers: Record<string, string>) => new Promise<{ status: number; headers: import('node:http').IncomingHttpHeaders; body: string }>((resolve, reject) => {
    import('node:http').then(({ default: http }) => {
      const req = http.request({ host: '127.0.0.1', port, path: pathAndQuery, method: 'GET', headers }, (res) => {
        let body = '';
        res.on('data', (c) => { body += c; });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      });
      req.on('error', reject);
      req.end();
    }, reject);
  });

  it('refuses a request whose Host is not this loopback server (DNS rebinding)', async () => {
    const server = await start();
    const ok = await rawGet(server.port, `/api/summary?t=${TOKEN}`, { host: `127.0.0.1:${server.port}` });
    expect(ok.status).toBe(200);
    const localhost = await rawGet(server.port, `/api/summary?t=${TOKEN}`, { host: `localhost:${server.port}` });
    expect(localhost.status).toBe(200);
    for (const host of ['evil.example', `evil.example:${server.port}`, '127.0.0.1:1', '127.0.0.1']) {
      const refused = await rawGet(server.port, `/api/summary?t=${TOKEN}`, { host });
      expect([host, refused.status]).toEqual([host, 403]);
    }
  });

  it('sends CSP, nosniff and no-referrer on pages, data and errors', async () => {
    const server = await start();
    for (const p of ['/', '/api/summary?t=' + TOKEN, '/api/summary', '/nope?t=' + TOKEN]) {
      const res = await fetch(new URL(p, server.url));
      expect([p, res.headers.get('x-content-type-options')]).toEqual([p, 'nosniff']);
      expect(res.headers.get('referrer-policy')).toBe('no-referrer');
      expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
      expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    }
  });

  it('honours ?t= only on reads: a write needs the header or cookie', async () => {
    const server = await start();
    const viaUrl = await fetch(new URL(`/api/settings?t=${TOKEN}`, server.url), {
      method: 'POST', headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${server.port}` }, body: JSON.stringify({ invitesPerDay: 3 }),
    });
    expect(viaUrl.status).toBe(401);
    const viaHeader = await fetch(new URL('/api/settings', server.url), {
      method: 'POST', headers: { 'content-type': 'application/json', ...auth(server) }, body: JSON.stringify({ invitesPerDay: 3 }),
    });
    expect(viaHeader.status).toBe(200);
    const viaCookie = await fetch(new URL('/api/settings', server.url), {
      method: 'POST', headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${server.port}`, cookie: `lmcp_dashboard=${TOKEN}` }, body: JSON.stringify({ invitesPerDay: 4 }),
    });
    expect(viaCookie.status).toBe(200);
  });

  it('answers 400, not 500, to a JSON null (or array or number) body on every write route', async () => {
    const server = await start();
    for (const route of ['/api/today/clear', '/api/settings', '/api/jobs', '/api/job/j1/status', '/api/job/j1/interview']) {
      for (const body of ['null', '[]', '5']) {
        const res = await fetch(new URL(route, server.url), { method: 'POST', headers: { 'content-type': 'application/json', ...auth(server) }, body });
        expect([route, body, res.status]).toEqual([route, body, 400]);
      }
    }
  });
});
