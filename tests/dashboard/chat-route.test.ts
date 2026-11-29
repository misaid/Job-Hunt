import fs from 'node:fs';
import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { startDashboardServer, type DashboardServer } from '../../src/dashboard/server.js';
import type { ChatHost } from '../../src/dashboard/chat-api.js';
import { writeChatConfig, writeChatKey } from '../../src/agent/chat/config.js';
import { appendChange } from '../../src/agent/chat/change-log.js';
import type { ChatMessage, ModelTurn, ToolDef } from '../../src/agent/chat/openrouter.js';
import type { MutableDeps } from '../../src/deps.js';
import type {
  ChatActiveRunPayload, ChatChangesPayload, ChatConnectionPayload, ChatListPayload, ChatModelsPayload, ChatMessageAcceptedPayload,
  ChatPayload, ChatRunPayload,
} from '../../src/shared/api-contract.js';
import { seedStore, tempDeps } from '../agent/chat/harness.js';
import { textTurn, toolTurn } from '../agent/chat/fake-model.js';

const TOKEN = 'tok';
const KEY = 'sk-or-v1-abcdef0123456789secretWXYZ';
const TAILNET = 'box.tail1234.ts.net';

const running: DashboardServer[] = [];
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((s) => s.close()));
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

type Req = { messages: ChatMessage[]; tools: ToolDef[]; signal: AbortSignal };
type Step = (req: Req) => Promise<ModelTurn>;

/** A model that runs one scripted step per call. Each step may wait (for the signal, or a gate). */
function scripted(steps: Step[]): { fn: (req: Req) => Promise<ModelTurn>; calls: Req[] } {
  const calls: Req[] = [];
  let i = 0;
  return {
    calls,
    fn: async (req) => {
      // A copy: runAgent keeps appending to the array it sent.
      calls.push({ ...req, messages: structuredClone(req.messages) });
      const step = steps[i++];
      if (!step) throw new Error('script ran out');
      return step(req);
    },
  };
}

const now = (turn: ModelTurn): Step => async () => structuredClone(turn);
/** Resolves `reached` when called, then waits until the run's signal aborts and throws like a fetch would. */
function untilAborted(): { step: Step; reached: Promise<void> } {
  let mark!: () => void;
  const reached = new Promise<void>((r) => { mark = r; });
  const step: Step = (req) => new Promise((_, reject) => {
    mark();
    if (req.signal.aborted) { reject(new Error('aborted')); return; }
    req.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  });
  return { step, reached };
}

/** Resolves `reached` when called, then waits for the test to release it. Unlike `untilAborted`, no abort is involved. */
function gated(turn: ModelTurn): { step: Step; reached: Promise<void>; release: () => void } {
  let mark!: () => void;
  const reached = new Promise<void>((r) => { mark = r; });
  let open!: () => void;
  const gate = new Promise<void>((r) => { open = r; });
  return { step: async () => { mark(); await gate; return structuredClone(turn); }, reached, release: () => open() };
}

interface Ctx {
  s: DashboardServer;
  deps: MutableDeps;
  dataDir: string;
  modelKeys: string[];
}

async function start(opts: {
  steps?: Step[];
  key?: boolean;
  model?: boolean;
  chat?: false;
  extraHosts?: string[];
  fetchImpl?: typeof fetch;
} = {}): Promise<Ctx & { model: ReturnType<typeof scripted> }> {
  const { dir, deps } = tempDeps('chat-route-');
  dirs.push(dir);
  const dataDir = deps.config.dataDir;
  if (opts.key !== false) writeChatKey(dataDir, KEY);
  if (opts.model !== false) writeChatConfig(dataDir, { model: 'fake/model' });
  const model = scripted(opts.steps ?? []);
  const modelKeys: string[] = [];
  const chat: ChatHost = {
    deps,
    modelFor: (key) => { modelKeys.push(key); return model.fn; },
    ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
  };
  const s = await startDashboardServer({
    config: deps.config,
    token: TOKEN,
    port: 0,
    ...(opts.chat === false ? {} : { chat }),
    ...(opts.extraHosts ? { extraHosts: opts.extraHosts } : {}),
  });
  running.push(s);
  return { s, deps, dataDir, modelKeys, model };
}

const call = (s: DashboardServer, method: string, p: string, body?: unknown, headers: Record<string, string> = {}, signal?: AbortSignal) =>
  fetch(`http://127.0.0.1:${s.port}${p}`, {
    method,
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${s.port}`, 'x-dashboard-token': TOKEN, ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    ...(signal === undefined ? {} : { signal }),
  });

/** node:http so the Host header can be set (fetch cannot). */
function raw(s: DashboardServer, method: string, p: string, headers: Record<string, string>, body?: unknown): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: s.port, method, path: p, headers: { 'content-type': 'application/json', 'x-dashboard-token': TOKEN, ...headers } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
    });
    r.on('error', reject);
    r.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

async function newChat(s: DashboardServer): Promise<string> {
  const r = await call(s, 'POST', '/api/chat/chats');
  expect(r.status).toBe(201);
  return ((await r.json()) as ChatPayload).id;
}

async function waitFor<T>(fn: () => Promise<T | null | undefined>, ms = 5000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}

async function chatWithTurns(s: DashboardServer, id: string, n: number): Promise<ChatPayload> {
  return waitFor(async () => {
    const c = (await (await call(s, 'GET', `/api/chat/chats/${id}`)).json()) as ChatPayload;
    return c.turns.length >= n ? c : null;
  });
}

const activeOf = async (s: DashboardServer) =>
  ((await (await call(s, 'GET', '/api/chat/runs/active')).json()) as ChatActiveRunPayload).run;
const stateOf = async (s: DashboardServer, chatId: string, runId: string) =>
  (await (await call(s, 'GET', `/api/chat/chats/${chatId}/runs/${runId}`)).json()) as ChatRunPayload;
const waitState = (s: DashboardServer, chatId: string, runId: string, status: ChatRunPayload['status']) =>
  waitFor(async () => {
    const state = await stateOf(s, chatId, runId);
    return state.status === status ? state : null;
  });

describe('chat connection', () => {
  it('GET never contains the key, only connected and last4', async () => {
    const { s } = await start();
    const r = await call(s, 'GET', '/api/chat/connection');
    const text = await r.text();
    expect(r.status).toBe(200);
    expect(text).not.toContain(KEY);
    expect(JSON.parse(text)).toEqual({ connected: true, last4: 'WXYZ', model: 'fake/model', maxSteps: 20, maxSpendUsd: 0.5 } satisfies ChatConnectionPayload);
  });

  it('a PUT with a key through a non-loopback Host is 403; other fields there still save', async () => {
    const { s } = await start({ key: false, extraHosts: [TAILNET] });
    const headers = { host: TAILNET, origin: `https://${TAILNET}` };
    const refused = await raw(s, 'PUT', '/api/chat/connection', headers, { key: 'sk-new-key-1234' });
    expect(refused.status).toBe(403);
    expect(refused.text).toMatch(/loopback|127\.0\.0\.1|localhost/i);
    const conn = (await (await call(s, 'GET', '/api/chat/connection')).json()) as ChatConnectionPayload;
    expect(conn.connected).toBe(false);
    const limits = await raw(s, 'PUT', '/api/chat/connection', headers, { maxSteps: 7 });
    expect(limits.status).toBe(200);
    expect((JSON.parse(limits.text) as ChatConnectionPayload).maxSteps).toBe(7);
    const test = await raw(s, 'POST', '/api/chat/connection/test', headers);
    expect(test.status).toBe(403);
  });

  it('the same PUT through loopback saves the key and returns only last4', async () => {
    const { s } = await start({ key: false });
    const r = await call(s, 'PUT', '/api/chat/connection', { key: `  ${KEY}  `, model: 'x/y', maxSpendUsd: 1 });
    const text = await r.text();
    expect(r.status).toBe(200);
    expect(text).not.toContain(KEY);
    expect(JSON.parse(text)).toEqual({ connected: true, last4: 'WXYZ', model: 'x/y', maxSteps: 20, maxSpendUsd: 1 });
    expect((await call(s, 'PUT', '/api/chat/connection', { key: '' })).status).toBe(400);
    expect((await call(s, 'PUT', '/api/chat/connection', { maxSteps: 0 })).status).toBe(400);
    expect((await call(s, 'PUT', '/api/chat/connection', { nope: 1 })).status).toBe(400);
  });

  it('test runs checkKey and never echoes the key', async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ error: { message: `bad key ${KEY}` } }), { status: 401 })) as typeof fetch;
    const { s } = await start({ fetchImpl });
    const r = await call(s, 'POST', '/api/chat/connection/test');
    const text = await r.text();
    expect(r.status).toBe(200);
    expect(text).not.toContain(KEY);
    expect(JSON.parse(text)).toMatchObject({ ok: false });
  });
});

describe('chat models', () => {
  it('lists only tool-capable models, the suggested ones first', async () => {
    const model = (id: string, tools: boolean) => ({ id, name: id, context_length: 1000, pricing: { prompt: '0.000001', completion: '0.000002' }, supported_parameters: tools ? ['tools'] : [] });
    const fetchImpl = (async () => new Response(JSON.stringify({ data: [
      model('a/plain', true), model('b/no-tools', false), model('deepseek/deepseek-v4.1-flash', true), model('anthropic/claude-sonnet-5.5', true),
    ] }), { status: 200 })) as typeof fetch;
    const { s } = await start({ fetchImpl });
    const r = await call(s, 'GET', '/api/chat/models');
    expect(r.status).toBe(200);
    const body = (await r.json()) as ChatModelsPayload;
    expect(body.models.map((m) => [m.id, m.suggested])).toEqual([
      ['anthropic/claude-sonnet-5.5', true], ['deepseek/deepseek-v4.1-flash', true], ['a/plain', false],
    ]);
    expect(body.models[0]).toMatchObject({ contextLength: 1000, promptPerMillion: 1, completionPerMillion: 2 });
  });
});

describe('chat CRUD', () => {
  it('creates, lists, renames and deletes; unknown and invalid ids are 404', async () => {
    const { s } = await start();
    const id = await newChat(s);
    expect(((await (await call(s, 'GET', '/api/chat/chats')).json()) as ChatListPayload).chats.map((c) => c.id)).toEqual([id]);
    const renamed = await call(s, 'PATCH', `/api/chat/chats/${id}`, { title: 'Acme follow-ups' });
    expect(renamed.status).toBe(200);
    expect(((await renamed.json()) as ChatPayload).title).toBe('Acme follow-ups');
    expect((await call(s, 'PATCH', `/api/chat/chats/${id}`, { title: 3 })).status).toBe(400);
    expect((await call(s, 'PATCH', '/api/chat/chats/c_0000000000000000', { title: 'x' })).status).toBe(404);
    expect((await call(s, 'GET', '/api/chat/chats/c_0000000000000000')).status).toBe(404);
    expect((await call(s, 'GET', '/api/chat/chats/..%2F..%2Fstate')).status).toBe(404);
    expect((await call(s, 'GET', `/api/chat/chats/${id}/runs/../trace`)).status).toBe(404);
    expect((await call(s, 'DELETE', `/api/chat/chats/${id}`)).status).toBe(200);
    expect((await call(s, 'GET', `/api/chat/chats/${id}`)).status).toBe(404);
  });

  it('a cross-origin POST is refused', async () => {
    const { s } = await start();
    const r = await call(s, 'POST', '/api/chat/chats', undefined, { origin: 'http://evil.example' });
    expect(r.status).toBe(403);
    expect(((await (await call(s, 'GET', '/api/chat/chats')).json()) as ChatListPayload).chats).toEqual([]);
  });
});

describe('chat messages', () => {
  it('records step, tool_call, tool_result, text and finish in order, then saves the turns', async () => {
    const { deps, modelKeys } = await start();
    const seed = seedStore(deps);
    const personId = seed.people[0]!.id;
    const ctx = await startWith(deps, [
      now(toolTurn('call_1', 'set_person_note', JSON.stringify({ personId, note: 'Likes Rust.' }))),
      now(textTurn('Saved the note.')),
    ]);
    const id = await newChat(ctx.s);
    const posted = await call(ctx.s, 'POST', `/api/chat/chats/${id}/messages`, { text: 'Note that Dana likes Rust.' });
    expect(posted.status).toBe(202);
    const { runId } = (await posted.json()) as ChatMessageAcceptedPayload;
    expect(runId).toMatch(/^r_[0-9a-f]{16}$/);

    const state = await waitState(ctx.s, id, runId, 'finished');
    expect(state.events.map((e) => e.type)).toEqual(['step', 'tool_call', 'tool_result', 'step', 'text', 'finish']);
    expect(state.summary?.stop).toBe('done');
    expect(JSON.stringify(state)).not.toContain(KEY);

    const chat = await chatWithTurns(ctx.s, id, 2);
    expect(chat.title).toBe('Note that Dana likes Rust.');
    expect(chat.turns[1]!.text).toBe('Saved the note.');
    expect(chat.turns[1]!.run?.stop).toBe('done');
    expect(chat.turns[1]!.events.map((e) => e.type)).toEqual(['step', 'tool_call', 'tool_result', 'step', 'text', 'finish']);
    expect(chat.turns[0]!.modelMessages).toEqual([{ role: 'user', content: 'Note that Dana likes Rust.' }]);
    expect(chat.turns[1]!.modelMessages.map((m) => m.role)).toEqual(['assistant', 'tool', 'assistant']);
    expect(JSON.stringify(chat)).not.toContain(KEY);
    expect(ctx.modelKeys).toEqual([KEY]);
    expect(modelKeys).toEqual([]);

    const trace = await call(ctx.s, 'GET', `/api/chat/chats/${id}/runs/${runId}/trace`);
    expect(trace.status).toBe(200);
    expect(trace.headers.get('content-disposition')).toContain('attachment');
    const traceText = await trace.text();
    expect(traceText).not.toContain(KEY);
    const traceLines = traceText.trim().split('\n').map((l) => JSON.parse(l) as { runId: string; type: string });
    expect(traceLines.length).toBeGreaterThan(3);
    expect(traceLines.every((l) => l.runId === runId)).toBe(true);
    expect(traceLines.at(-1)!.type).toBe('finish');
    expect((await call(ctx.s, 'GET', `/api/chat/chats/${id}/runs/r_0000000000000000/trace`)).status).toBe(404);

    // The second message carries the first exchange as history.
    const ctx3 = await startWith(deps, [now(textTurn('Yes.'))]);
    const second = await call(ctx3.s, 'POST', `/api/chat/chats/${id}/messages`, { text: 'Done?' });
    expect(second.status).toBe(202);
    const secondRun = (await second.json()) as ChatMessageAcceptedPayload;
    await waitState(ctx3.s, id, secondRun.runId, 'finished');
    expect(ctx3.model.calls[0]!.messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool', 'assistant', 'user']);
  });

  it('accepts a message immediately, exposes live run state, then saves the answer', async () => {
    const gate = gated(toolTurn('call_gate', 'list_jobs', '{}'));
    const { s } = await start({ steps: [gate.step, now(textTurn('Saved the note.'))] });
    const id = await newChat(s);
    const controller = new AbortController();
    const posted = await call(s, 'POST', `/api/chat/chats/${id}/messages`, { text: 'go' }, {}, controller.signal);
    expect(posted.status).toBe(202);
    const { runId } = (await posted.json()) as ChatMessageAcceptedPayload;

    await gate.reached;
    const runningState = await waitState(s, id, runId, 'running');
    expect(runningState.pendingText).toBe('go');
    expect(await activeOf(s)).toEqual({ chatId: id, runId });
    expect(((await (await call(s, 'GET', `/api/chat/chats/${id}`)).json()) as ChatPayload).turns).toMatchObject([
      { role: 'user', text: 'go' },
    ]);

    controller.abort(); // the browser response is gone; the backend must not care
    gate.release();
    const done = await waitState(s, id, runId, 'finished');
    expect(done.events.map((e) => e.type)).toEqual(['step', 'tool_call', 'tool_result', 'step', 'text', 'finish']);
    expect(done.summary?.stop).toBe('done');
    expect(await activeOf(s)).toBeNull();
    const chat = await chatWithTurns(s, id, 2);
    expect(chat.turns[1]!.text).toBe('Saved the note.');
  });

  it('a long tool result is cut in run state and stored events, full in the trace', async () => {
    const { deps } = await start();
    const seed = seedStore(deps);
    const personId = seed.people[0]!.id;
    const longNote = 'x'.repeat(20_000);
    const ctx = await startWith(deps, [
      now(toolTurn('call_1', 'set_person_note', JSON.stringify({ personId, note: longNote }))),
      now(toolTurn('call_2', 'get_person', JSON.stringify({ personId }))),
      now(textTurn('ok')),
    ]);
    const id = await newChat(ctx.s);
    const posted = await call(ctx.s, 'POST', `/api/chat/chats/${id}/messages`, { text: 'go' });
    const { runId } = (await posted.json()) as ChatMessageAcceptedPayload;
    const state = await waitState(ctx.s, id, runId, 'finished');
    const call1 = state.events.find((e) => e.type === 'tool_call' && e.id === 'call_1');
    expect(call1?.truncated).toBe(true);
    expect(JSON.stringify(call1 && 'args' in call1 ? call1.args : {}).length).toBeLessThan(10_000);
    const result2 = state.events.find((e) => e.type === 'tool_result' && e.id === 'call_2');
    expect(result2?.truncated).toBe(true);
    expect(result2 && 'text' in result2 ? result2.text.length : 0).toBeLessThan(10_000);

    const trace = await call(ctx.s, 'GET', `/api/chat/chats/${id}/runs/${runId}/trace`);
    const traceText = await trace.text();
    expect(traceText).toContain(longNote);
  });

  it('a second message during a run is 409 with the active run, and cancel ends the run cancelled', async () => {
    const gate = untilAborted();
    const { s } = await start({ steps: [gate.step] });
    const id = await newChat(s);
    const first = await call(s, 'POST', `/api/chat/chats/${id}/messages`, { text: 'Find jobs.' });
    expect(first.status).toBe(202);
    const { runId } = (await first.json()) as ChatMessageAcceptedPayload;
    await gate.reached;

    const second = await call(s, 'POST', `/api/chat/chats/${id}/messages`, { text: 'Again.' });
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({ code: 'IN_FLIGHT', run: { chatId: id, runId } });
    expect((await call(s, 'DELETE', `/api/chat/chats/${id}`)).status).toBe(409);
    const cancel = await call(s, 'POST', '/api/chat/cancel');
    expect(cancel.status).toBe(200);
    expect(await cancel.json()).toEqual({ cancelled: true });

    const done = await waitState(s, id, runId, 'finished');
    expect(done.summary?.stop).toBe('cancelled');
    const chat = await chatWithTurns(s, id, 2);
    expect(chat.turns[1]!.run?.stop).toBe('cancelled');
    expect(await (await call(s, 'POST', '/api/chat/cancel')).json()).toEqual({ cancelled: false });
  });

  it('a disconnected tab does not cancel the run; the change log still closes its tool call', async () => {
    const gate = gated(toolTurn('call_gate', 'list_jobs', '{}'));
    const { deps } = await start();
    const seed = seedStore(deps);
    const personId = seed.people[0]!.id;
    const ctx = await startWith(deps, [
      now(toolTurn('call_1', 'set_person_note', JSON.stringify({ personId, note: 'Met at a meetup.' }))),
      gate.step,
      now(textTurn('Done.')),
    ]);
    const id = await newChat(ctx.s);
    const controller = new AbortController();
    const posted = await call(ctx.s, 'POST', `/api/chat/chats/${id}/messages`, { text: 'Add a note.' }, {}, controller.signal);
    expect(posted.status).toBe(202);
    const { runId } = (await posted.json()) as ChatMessageAcceptedPayload;
    controller.abort();
    await gate.reached;
    gate.release();

    const done = await waitState(ctx.s, id, runId, 'finished');
    expect(done.summary?.stop).toBe('done');
    const chat = await chatWithTurns(ctx.s, id, 2);
    expect(chat.turns[1]!.text).toBe('Done.');
    const changes = ((await (await call(ctx.s, 'GET', `/api/chat/changes?chatId=${id}`)).json()) as ChatChangesPayload).changes;
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ tool: 'set_person_note', phase: 'end', outcome: 'ok', chatId: id });
    expect(await activeOf(ctx.s)).toBeNull();
  });

  it('invalid ids and unknown runs are 404, not path reads', async () => {
    const { s } = await start();
    const active = await call(s, 'GET', '/api/chat/runs/active');
    expect(active.status).toBe(200);
    expect((await active.json())).toEqual({ run: null });
    expect((await call(s, 'GET', '/api/chat/chats/c_bad/runs/r_0000000000000001')).status).toBe(404);
    expect((await call(s, 'GET', '/api/chat/chats/c_0000000000000001/runs/r_0000000000000001')).status).toBe(404);
  });

  it('no key returns 400 naming Settings; no model too; an empty text is 400', async () => {
    const noKey = await start({ key: false });
    const id = await newChat(noKey.s);
    const r = await call(noKey.s, 'POST', `/api/chat/chats/${id}/messages`, { text: 'hi' });
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toMatch(/Settings/);
    const noModel = await start({ model: false });
    const id2 = await newChat(noModel.s);
    const r2 = await call(noModel.s, 'POST', `/api/chat/chats/${id2}/messages`, { text: 'hi' });
    expect(r2.status).toBe(400);
    expect(((await r2.json()) as { error: string }).error).toMatch(/Settings/);
    expect((await call(noModel.s, 'POST', `/api/chat/chats/${id2}/messages`, { text: '  ' })).status).toBe(400);
    expect((await call(noModel.s, 'POST', '/api/chat/chats/c_0000000000000000/messages', { text: 'hi' })).status).toBe(404);
  });

  it('a model error is saved as model_error without the key', async () => {
    const { s } = await start({ steps: [async () => { throw new Error(`boom ${KEY}`); }] });
    const id = await newChat(s);
    const posted = await call(s, 'POST', `/api/chat/chats/${id}/messages`, { text: 'hi' });
    expect(posted.status).toBe(202);
    const { runId } = (await posted.json()) as ChatMessageAcceptedPayload;
    const state = await waitState(s, id, runId, 'finished');
    expect(JSON.stringify(state)).not.toContain(KEY);
    expect(state.summary?.stop).toBe('model_error');
    expect(await call(s, 'GET', '/api/chat/runs/active').then((r) => r.text())).not.toContain(KEY);
    const chat = await chatWithTurns(s, id, 2);
    expect(chat.turns[1]!.run?.stop).toBe('model_error');
    expect(JSON.stringify(chat)).not.toContain(KEY);
  });
});

describe('chat changes', () => {
  it('lists entries newest first, filters by chat, and downloads the log', async () => {
    const { s, dataDir } = await start();
    const entry = (callId: string, chatId: string, at: string) => ({
      callId, phase: 'end' as const, at, chatId, runId: 'r_1', model: 'm', tool: 'set_person_note', kind: 'write' as const, args: {}, outcome: 'ok' as const,
    });
    appendChange(dataDir, entry('a', 'c_aaaaaaaaaaaaaaaa', '2026-11-24T10:00:00.000Z'));
    appendChange(dataDir, entry('b', 'c_bbbbbbbbbbbbbbbb', '2026-11-24T11:00:00.000Z'));
    appendChange(dataDir, entry('c', 'c_aaaaaaaaaaaaaaaa', '2026-11-24T12:00:00.000Z'));
    const all = ((await (await call(s, 'GET', '/api/chat/changes')).json()) as ChatChangesPayload).changes;
    expect(all.map((e) => e.callId)).toEqual(['c', 'b', 'a']);
    const one = ((await (await call(s, 'GET', '/api/chat/changes?chatId=c_aaaaaaaaaaaaaaaa')).json()) as ChatChangesPayload).changes;
    expect(one.map((e) => e.callId)).toEqual(['c', 'a']);
    const dl = await call(s, 'GET', '/api/chat/changes/download');
    expect(dl.status).toBe(200);
    expect(dl.headers.get('content-disposition')).toContain('attachment');
    expect((await dl.text()).trim().split('\n')).toHaveLength(3);
  });
});

describe('without chat', () => {
  it('every chat route answers 503', async () => {
    const { s } = await start({ chat: false });
    const routes: Array<[string, string]> = [
      ['GET', '/api/chat/connection'], ['PUT', '/api/chat/connection'], ['POST', '/api/chat/connection/test'],
      ['GET', '/api/chat/models'], ['GET', '/api/chat/chats'], ['POST', '/api/chat/chats'],
      ['GET', '/api/chat/chats/c_0000000000000000'], ['PATCH', '/api/chat/chats/c_0000000000000000'],
      ['DELETE', '/api/chat/chats/c_0000000000000000'], ['POST', '/api/chat/chats/c_0000000000000000/messages'],
      ['POST', '/api/chat/cancel'], ['GET', '/api/chat/runs/active'],
      ['GET', '/api/chat/chats/c_0000000000000000/runs/r_0000000000000000'],
      ['GET', '/api/chat/chats/c_0000000000000000/runs/r_0000000000000000/trace'],
      ['GET', '/api/chat/changes'], ['GET', '/api/chat/changes/download'],
    ];
    for (const [method, p] of routes) {
      expect([method, p, (await call(s, method, p, method === 'GET' ? undefined : {})).status]).toEqual([method, p, 503]);
    }
  });
});

/** Another dashboard on the same deps and data dir with a fresh model script (the run slot is module-level). */
async function startWith(deps: MutableDeps, steps: Step[]):Promise<Ctx & { model: ReturnType<typeof scripted> }> {
  const model = scripted(steps);
  const modelKeys: string[] = [];
  const s = await startDashboardServer({
    config: deps.config,
    token: TOKEN,
    port: 0,
    chat: { deps, modelFor: (key) => { modelKeys.push(key); return model.fn; } },
  });
  running.push(s);
  return { s, deps, dataDir: deps.config.dataDir, modelKeys, model };
}
