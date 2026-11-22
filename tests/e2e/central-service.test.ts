import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { buildStandbyDeps, type MutableDeps } from '../../src/deps.js';
import { loadConfig } from '../../src/config.js';
import { recordHumanized } from '../../src/humanize/ledger.js';
import { startMcpHttpServer } from '../../src/http/server.js';
import { loadOrCreateClientTokens, rotateClientToken, CLIENT_NAMES, type ClientName } from '../../src/http/clients.js';
import { resetRuntimeForTests } from '../../src/runtime/runtime.js';
import { buildRoutines, type DraftFn } from '../../src/scheduler/routines.js';
import { tickOnce } from '../../src/scheduler/runner.js';

const GOOD_TEXT = 'Hi there, I saw your work on the platform team and would love to hear how you approach reliability. Open to a short chat sometime?';
const DAY = 86_400_000;

let dir: string;
let deps: MutableDeps;
let server: Awaited<ReturnType<typeof startMcpHttpServer>>;
let tokens: Record<ClientName, string | null>;
let open: Client[];

async function boot(): Promise<void> {
  deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir, JOBHUNT_DIR: dir }));
  server = await startMcpHttpServer({ deps, port: 0, allowedHosts: [] });
}

async function connect(token: string | null): Promise<Client> {
  const client = new Client({ name: 'e2e', version: '0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  open.push(client);
  return client;
}

const text = (result: unknown): string => JSON.stringify((result as { content: unknown }).content);
async function json(client: Client, name: string, args: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const result = await client.callTool({ name, arguments: args });
  expect(result.isError, text(result)).not.toBe(true);
  const first = (result.content as Array<{ type: string; text: string }>)[0]!;
  return (JSON.parse(first.text) as { data: Record<string, any> }).data;
}

function addConnectedPerson(slug: string): string {
  const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Engineer', jobDescription: 'Build.' });
  const person = deps.store.upsertPerson({ profileSlug: slug, name: slug, headline: 'Engineer at Acme', company: 'Acme', profileUrl: `https://www.linkedin.com/in/${slug}/`, degree: 1 });
  deps.store.upsertTarget(campaign.id, person.id, 50, { functionRelevance: 0, persona: 0, degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: 50 } as never);
  deps.store.setPersonRelationship(person.id, 'connected', 1);
  deps.store.updateTargetStatus(campaign.id, person.id, 'connected');
  return person.id;
}

beforeEach(async () => {
  resetRuntimeForTests();
  open = [];
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-e2e-'));
  tokens = loadOrCreateClientTokens(dir);
  await boot();
});
afterEach(async () => {
  await Promise.allSettled(open.map((c) => c.close()));
  await server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const auditLines = (): Array<Record<string, string>> =>
  fs.readFileSync(path.join(dir, 'audit.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, string>);

describe('central service end to end', () => {
  it('all three clients reach the same endpoint; an unknown token cannot', async () => {
    for (const name of CLIENT_NAMES) {
      const client = await connect(tokens[name]);
      const status = await client.callTool({ name: 'mcp_status', arguments: {} });
      expect(status.isError).not.toBe(true);
    }
    await expect(connect('f'.repeat(48))).rejects.toThrow();
  });

  it('a note set through claude is immediately visible to codex and muse', async () => {
    const person = deps.store.upsertPerson({ profileSlug: 'dana', name: 'Dana', headline: 'Eng at Acme', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/dana/', degree: 2 });
    const claude = await connect(tokens.claude);
    await json(claude, 'set_person_note', { personId: person.id, note: 'met at KubeCon' });
    for (const name of ['codex', 'muse'] as const) {
      const client = await connect(tokens[name]);
      const ctx = await client.callTool({ name: 'get_outreach_context', arguments: { personId: person.id, refreshContext: 'never' } });
      expect(text(ctx)).toContain('met at KubeCon');
    }
  });

  it('a scheduled routine run creates a draft and notification and no message_sent interaction', async () => {
    const personId = addConnectedPerson('dana');
    const muse = await connect(tokens.muse);
    const created = await json(muse, 'create_scheduled_task', { routine: 'draft_generation', schedule: { kind: 'daily', hour: 9, minute: 0 } });
    expect(created.task.createdBy).toBe('muse');

    // The scheduler shares the server's deps and store; only the clock and the model are fake.
    // The real draft function records its humanized rewrite; this fake stands in for a draft that passed.
    recordHumanized(dir, [GOOD_TEXT]);
    const draft: DraftFn = async () => GOOD_TEXT;
    await tickOnce(deps, buildRoutines(deps, draft), {}, new Date(Date.now() + 2 * DAY));

    const claude = await connect(tokens.claude);
    const notes = await json(claude, 'list_notifications');
    expect(notes.notifications.map((n: { message: string }) => n.message)).toContain('1 draft is ready for your review');
    const approvals = await json(claude, 'list_approvals', { status: 'pending' });
    const list = (approvals.approvals ?? approvals) as Array<{ id: string; usedAt?: string; payload: { personId: string; text: string } }>;
    expect(list).toHaveLength(1);
    expect(list[0]!.usedAt).toBeUndefined();
    expect(list[0]!.payload).toMatchObject({ personId, text: GOOD_TEXT });
    const types = deps.store.raw().interactions.map((i) => i.type);
    expect(types).not.toContain('message_sent');
    expect(types).not.toContain('invite_sent');

    // Muse can neither see nor call send; claude holds the only send path and it needs the approval id.
    const museTools = (await muse.listTools()).tools.map((t) => t.name);
    expect(museTools).not.toContain('send_message');
    const claudeTools = (await claude.listTools()).tools.map((t) => t.name);
    expect(claudeTools).toContain('send_message');
    const missing = await claude.callTool({ name: 'send_message', arguments: {} }).catch((err: unknown) => ({ isError: true, err }));
    expect(missing.isError).toBe(true);
  });

  it('muse tool list excludes send/export/browser-session tools', async () => {
    const muse = await connect(tokens.muse);
    const names = (await muse.listTools()).tools.map((t) => t.name);
    for (const denied of ['send_message', 'send_connection_request', 'export_data', 'import_data', 'auth_status', 'close_overlay', 'capture_media']) {
      expect(names).not.toContain(denied);
    }
    for (const task of ['create_scheduled_task', 'list_scheduled_tasks', 'cancel_scheduled_task', 'delete_scheduled_task', 'list_notifications', 'mark_notification']) {
      expect(names).toContain(task);
    }
  });

  it('restart over the same data dir keeps tasks, notifications and approvals', async () => {
    addConnectedPerson('dana');
    const muse = await connect(tokens.muse);
    await json(muse, 'create_scheduled_task', { routine: 'draft_generation', schedule: { kind: 'daily', hour: 9, minute: 0 } });
    recordHumanized(dir, [GOOD_TEXT]);
    await tickOnce(deps, buildRoutines(deps, async () => GOOD_TEXT), {}, new Date(Date.now() + 2 * DAY));

    await Promise.allSettled(open.map((c) => c.close()));
    open = [];
    await server.close();
    await boot();

    const claude = await connect(tokens.claude);
    const tasks = await json(claude, 'list_scheduled_tasks');
    expect(tasks.tasks).toHaveLength(1);
    expect(tasks.tasks[0]).toMatchObject({ routine: 'draft_generation', createdBy: 'muse' });
    const notes = await json(claude, 'list_notifications');
    expect(notes.notifications).toHaveLength(1);
    const approvals = await json(claude, 'list_approvals', { status: 'pending' });
    expect((approvals.approvals ?? approvals)).toHaveLength(1);
  });

  it('revoked client token is refused after rotation without restarting the server', async () => {
    const old = tokens.codex;
    const codex = await connect(old);
    await codex.callTool({ name: 'mcp_status', arguments: {} });
    const fresh = rotateClientToken(dir, 'codex');
    await expect(connect(old)).rejects.toThrow();
    const again = await connect(fresh);
    expect((await again.callTool({ name: 'mcp_status', arguments: {} })).isError).not.toBe(true);
    // The other clients are untouched.
    const claude = await connect(tokens.claude);
    expect((await claude.callTool({ name: 'mcp_status', arguments: {} })).isError).not.toBe(true);
  });

  it('audit log records client identity for each of the three clients', async () => {
    for (const name of CLIENT_NAMES) {
      const client = await connect(tokens[name]);
      await client.callTool({ name: 'mcp_status', arguments: {} });
    }
    const calls = auditLines().filter((l) => l.method === 'tools/call' && l.tool === 'mcp_status');
    expect(new Set(calls.map((l) => l.client))).toEqual(new Set(['claude', 'codex', 'muse']));
    expect(fs.readFileSync(path.join(dir, 'audit.log'), 'utf8')).not.toContain(tokens.claude as string);
  });
});
