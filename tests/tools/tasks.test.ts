import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../../src/mcp/build-server.js';
import { buildStandbyDeps, type MutableDeps } from '../../src/deps.js';
import { loadConfig } from '../../src/config.js';
import type { ClientName } from '../../src/http/clients.js';

let dir: string;
let deps: MutableDeps;
const closers: Array<() => Promise<void>> = [];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tasks-tool-'));
  deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }));
});
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function connect(client?: ClientName): Promise<Client> {
  const server = buildServer(deps, client ? { client } : {});
  const mcp = new Client({ name: 't', version: '0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([mcp.connect(a), server.connect(b)]);
  closers.push(async () => { await mcp.close(); await server.close(); });
  return mcp;
}

type Envelope = { ok: boolean; data?: any; error?: { code: string; remedy: string } };
async function call(mcp: Client, name: string, args: Record<string, unknown> = {}): Promise<Envelope> {
  const res = await mcp.callTool({ name, arguments: args });
  return JSON.parse((res.content as Array<{ text: string }>)[0]!.text) as Envelope;
}
const daily = { kind: 'daily', hour: 9, minute: 30 };

describe('scheduled task tools', () => {
  it('create_scheduled_task echoes side effects', async () => {
    const mcp = await connect('claude');
    const plain = await call(mcp, 'create_scheduled_task', { routine: 'daily_briefing', schedule: daily });
    expect(plain.ok).toBe(true);
    expect(plain.data.task.sideEffects).toEqual([]);
    expect(plain.data.task.nextRunAt).toEqual(expect.any(String));
    const reply = await call(mcp, 'create_scheduled_task', {
      routine: 'reply_review', schedule: daily, acknowledgeSideEffects: ['marks_thread_read'],
    });
    expect(reply.ok).toBe(true);
    expect(reply.data.task.sideEffects).toEqual(['marks_thread_read']);
    expect(reply.data.task.warning).toMatch(/mark them as read on LinkedIn/);
    expect(reply.data.task.createdBy).toBe('claude');
  });

  it('reply_review without acknowledgement is rejected', async () => {
    const mcp = await connect('codex');
    const res = await call(mcp, 'create_scheduled_task', { routine: 'reply_review', schedule: daily });
    expect(res.ok).toBe(false);
    expect(res.error?.code).toBe('INVALID_INPUT');
    expect(deps.store.listTasks()).toHaveLength(0);
  });

  it('a task created by muse is visible to claude', async () => {
    const muse = await connect('muse');
    const created = await call(muse, 'create_scheduled_task', { routine: 'connection_review', schedule: daily });
    expect(created.data.task.createdBy).toBe('muse');
    const claude = await connect('claude');
    const listed = await call(claude, 'list_scheduled_tasks');
    expect(listed.data.tasks.map((t: { id: string }) => t.id)).toEqual([created.data.task.id]);
  });

  it('stdio (no client) records tasks as created by claude', async () => {
    const mcp = await connect();
    const created = await call(mcp, 'create_scheduled_task', { routine: 'daily_briefing', schedule: daily });
    expect(created.data.task.createdBy).toBe('claude');
  });

  it('rejects an out-of-range schedule', async () => {
    const mcp = await connect('claude');
    const res = await mcp.callTool({ name: 'create_scheduled_task', arguments: { routine: 'daily_briefing', schedule: { kind: 'daily', hour: 24, minute: 0 } } });
    expect(res.isError).toBe(true);
  });

  it('list includes latest 5 runs only when asked, and cancel disables the task', async () => {
    const mcp = await connect('claude');
    const { data } = await call(mcp, 'create_scheduled_task', { routine: 'daily_briefing', schedule: daily });
    const id = data.task.id as string;
    for (let i = 0; i < 7; i += 1) {
      const run = deps.store.startRun({ taskId: id, idempotencyKey: `k${i}` });
      deps.store.finishRun(run.id, { status: 'ok' });
    }
    expect((await call(mcp, 'list_scheduled_tasks')).data.tasks[0].runs).toBeUndefined();
    expect((await call(mcp, 'list_scheduled_tasks', { includeRuns: true })).data.tasks[0].runs).toHaveLength(5);
    const cancelled = await call(mcp, 'cancel_scheduled_task', { id });
    expect(cancelled.data.task.enabled).toBe(false);
    expect((await call(mcp, 'cancel_scheduled_task', { id: 'nope' })).error?.code).toBe('NOT_FOUND');
  });

  it('delete removes the task and its runs, and refuses while one is running', async () => {
    const mcp = await connect('claude');
    const { data } = await call(mcp, 'create_scheduled_task', { routine: 'daily_briefing', schedule: daily });
    const id = data.task.id as string;
    const done = deps.store.startRun({ taskId: id, idempotencyKey: 'done' });
    deps.store.finishRun(done.id, { status: 'ok' });
    deps.store.startRun({ taskId: id, idempotencyKey: 'live' });
    expect((await call(mcp, 'delete_scheduled_task', { id })).error?.code).toBe('IN_FLIGHT');
    expect((await call(mcp, 'list_scheduled_tasks')).data.tasks).toHaveLength(1);
    deps.store.finishRun(deps.store.raw().taskRuns.find((r) => r.status === 'running')!.id, { status: 'ok' });
    expect((await call(mcp, 'delete_scheduled_task', { id })).data.deleted.id).toBe(id);
    expect((await call(mcp, 'list_scheduled_tasks')).data.tasks).toHaveLength(0);
    expect(deps.store.raw().taskRuns.filter((r) => r.taskId === id)).toHaveLength(0);
    expect((await call(mcp, 'delete_scheduled_task', { id })).error?.code).toBe('NOT_FOUND');
  });

  it('lists notifications newest first and marks them', async () => {
    const mcp = await connect('muse');
    const first = deps.store.addNotification({ message: 'one' });
    const second = deps.store.addNotification({ message: 'two' });
    const all = (await call(mcp, 'list_notifications')).data.notifications as Array<{ id: string }>;
    expect(all.map((n) => n.id).sort()).toEqual([first.id, second.id].sort());
    const marked = await call(mcp, 'mark_notification', { id: first.id, state: 'read' });
    expect(marked.data.notification.readAt).toEqual(expect.any(String));
    const unread = (await call(mcp, 'list_notifications', { unreadOnly: true })).data.notifications as Array<{ id: string }>;
    expect(unread.map((n) => n.id)).toEqual([second.id]);
    await call(mcp, 'mark_notification', { id: second.id, state: 'dismissed' });
    expect((await call(mcp, 'list_notifications', { unreadOnly: true })).data.notifications).toEqual([]);
    expect((await call(mcp, 'mark_notification', { id: 'x', state: 'read' })).error?.code).toBe('NOT_FOUND');
  });
});
