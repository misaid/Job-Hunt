import crypto from 'node:crypto';
import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import type { MutableDeps } from '../deps.js';
import { AppError } from '../errors.js';
import { readChanges } from '../agent/chat/change-log.js';
import { chatConnection, readChatConfig, readChatKey, redact, writeChatConfig, writeChatKey, type ChatConfig } from '../agent/chat/config.js';
import { agentSystemPrompt, changeLogGuard, humanizerGuard } from '../agent/chat/guards.js';
import { connectToolBridge, runAgent, truncateForTrace, type AgentEvent, type RunSummary, type ToolBridge } from '../agent/chat/loop.js';
import { checkKey, listModels, ModelError, openRouterModel, openRouterRunner, type ChatMessage, type ModelFn, type ModelInfo } from '../agent/chat/openrouter.js';
import {
  appendTurns, createChat, deleteChat, getChat, getRunState, historyFor, isChatId, listChats, newRunId, pruneRunStates,
  pruneTraces, renameChat, saveRunState, traceFile, traceSink, type StoredChat, type StoredTurn,
} from '../agent/chat/store.js';
import {
  SUGGESTED_CHAT_MODELS, type ChatActiveRunPayload, type ChatAgentEvent, type ChatChangesPayload, type ChatConnectionPayload,
  type ChatConnectionTestPayload, type ChatListPayload, type ChatMessageAcceptedPayload, type ChatModelOption, type ChatModelsPayload,
  type ChatPayload, type ChatRunPayload, type ChatRunState,
} from '../shared/api-contract.js';

/**
 * The dashboard chat API (`/api/chat/*`). It wires the agent harness (src/agent/chat) into the dashboard
 * server. The server passes its helpers in `ChatRouteContext`, so this file never imports server.ts.
 *
 * One run at a time, process-wide. A run ends when the model is done, a budget stops it, or the user
 * cancels — not when the browser drops the response. Its progress is saved as a pollable run state and its
 * turns are saved to the chat in every case. The OpenRouter key is read on the server for each run and never
 * written to a response, a run-state file, a chat file or a trace (everything leaves through `redact`).
 */
export interface ChatHost {
  deps: MutableDeps;
  /** Test seam: builds the model from the key and model id. Production uses `openRouterModel`. */
  modelFor?: (key: string, model: string) => ModelFn;
  /** Test seam for the model list and the key check. Production uses the global fetch. */
  fetchImpl?: typeof fetch;
}

export interface ChatRouteContext {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  /** Absent when the dashboard runs without the MCP: every chat route answers 503. */
  chat: ChatHost | undefined;
  json(res: http.ServerResponse, status: number, body: unknown): void;
  readJsonBody(req: http.IncomingMessage): Promise<unknown>;
  /** The write came from this dashboard's own page. */
  sameOrigin(req: http.IncomingMessage): boolean;
  /** The Host header is the loopback address of this server (not a proxy name). Key writes and tests need it. */
  isLoopback(req: http.IncomingMessage): boolean;
  /** The MCP is shutting down: no new runs. */
  isShuttingDown?: () => boolean;
}

/** Streamed and stored events cut long tool results and arguments to this many characters. */
export const STREAM_TEXT_MAX = 8192;
const MAX_MESSAGE_CHARS = 8000;
const MODELS_TTL_MS = 10 * 60_000;

const OPEN_SETTINGS = 'Open Settings, Chat connection, to add your OpenRouter key and pick a model.';
const LOOPBACK_ONLY = 'The OpenRouter key can be saved or tested only from this computer (http://127.0.0.1 or http://localhost), not through a remote address.';

interface ChatRun {
  chatId: string;
  runId: string;
  controller: AbortController;
}

/** The one active run, process-wide. */
let active: ChatRun | null = null;

export function activeChatRun(): { chatId: string; runId: string } | null {
  return active === null ? null : { chatId: active.chatId, runId: active.runId };
}

export function activeChatRunCount(): number {
  return active === null ? 0 : 1;
}

/** The only browser-initiated way to stop a run: closing a tab never calls this. */
export function cancelActiveChatRun(): boolean {
  if (active === null) return false;
  active.controller.abort();
  return true;
}

const modelCache = new WeakMap<ChatHost, { key: string; at: number; models: ModelInfo[] }>();

const CHATS = /^\/api\/chat\/chats$/;
const CHAT = /^\/api\/chat\/chats\/([^/]+)$/;
const MESSAGES = /^\/api\/chat\/chats\/([^/]+)\/messages$/;
const RUNS_ACTIVE = /^\/api\/chat\/runs\/active$/;
const RUN_STATE = /^\/api\/chat\/chats\/([^/]+)\/runs\/([^/]+)$/;
const TRACE = /^\/api\/chat\/chats\/([^/]+)\/runs\/([^/]+)\/trace$/;
const CONNECTION_FIELDS = new Set(['key', 'model', 'maxSteps', 'maxSpendUsd']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Replaces the key in every string and object key of a plain JSON value. */
function redactDeep<T>(value: T, key: string | null): T {
  if (!key) return value;
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return redact(v, key);
    if (Array.isArray(v)) return v.map(walk);
    if (isRecord(v)) return Object.fromEntries(Object.entries(v).map(([k, item]) => [redact(k, key), walk(item)]));
    return v;
  };
  return walk(value) as T;
}

/** The event as the browser and the chat file see it: long tool results and arguments cut, the full text stays in the trace. */
export function capEvent(e: AgentEvent): ChatAgentEvent {
  if (e.type === 'tool_result' && e.text.length > STREAM_TEXT_MAX) {
    return { ...e, text: truncateForTrace(e.text, STREAM_TEXT_MAX), truncated: true };
  }
  if (e.type === 'tool_call') {
    let shown: string;
    try {
      shown = JSON.stringify(e.args) ?? '';
    } catch {
      shown = '';
    }
    if (shown.length > STREAM_TEXT_MAX) return { ...e, args: truncateForTrace(shown, STREAM_TEXT_MAX), truncated: true };
  }
  return e;
}

function turnId(): string {
  return `t_${crypto.randomBytes(8).toString('hex')}`;
}

function errorStatus(err: unknown): { status: number; body: { error: string; code?: string; remedy?: string } } {
  if (err instanceof AppError) {
    const status = err.code === 'INVALID_INPUT' ? 400 : err.code === 'NOT_FOUND' ? 404 : 500;
    return { status, body: { error: err.message, code: err.code, remedy: err.remedy } };
  }
  return { status: 500, body: { error: 'The chat request failed.' } };
}

export async function handleChatRoute(ctx: ChatRouteContext): Promise<boolean> {
  const { req, res, url, json } = ctx;
  const p = url.pathname;
  if (p !== '/api/chat' && !p.startsWith('/api/chat/')) return false;
  const host = ctx.chat;
  if (!host) {
    json(res, 503, { error: 'start the MCP to use chat', code: 'DASHBOARD_READONLY' });
    return true;
  }
  const method = req.method ?? 'GET';
  const readOnly = method === 'GET' || method === 'HEAD';
  if (!readOnly && !ctx.sameOrigin(req)) {
    json(res, 403, { error: 'cross-origin request refused' });
    return true;
  }
  const dataDir = host.deps.config.dataDir;
  let key: string | null = null;
  try {
    key = readChatKey(dataDir);
    await route(ctx, host, dataDir, method);
  } catch (err) {
    if (res.headersSent) {
      if (!res.writableEnded) res.end();
      return true;
    }
    const { status, body } = errorStatus(err);
    json(res, status, redactDeep(body, key));
  }
  return true;
}

async function route(ctx: ChatRouteContext, host: ChatHost, dataDir: string, method: string): Promise<void> {
  const { req, res, url, json } = ctx;
  const p = url.pathname;
  const only = (allowed: string): boolean => {
    if (method === allowed) return true;
    json(res, 405, { error: `use ${allowed}` });
    return false;
  };

  if (p === '/api/chat/connection') {
    if (method === 'GET') {
      json(res, 200, chatConnection(dataDir) satisfies ChatConnectionPayload);
      return;
    }
    if (!only('PUT')) return;
    const body = await ctx.readJsonBody(req);
    if (!isRecord(body)) { json(res, 400, { error: 'send a JSON object', code: 'INVALID_INPUT' }); return; }
    const unknown = Object.keys(body).filter((k) => !CONNECTION_FIELDS.has(k));
    if (unknown.length > 0) { json(res, 400, { error: `unknown field${unknown.length === 1 ? '' : 's'}: ${unknown.join(', ')}`, code: 'INVALID_INPUT' }); return; }
    if ('key' in body) {
      if (!ctx.isLoopback(req)) { json(res, 403, { error: LOOPBACK_ONLY, code: 'LOOPBACK_ONLY' }); return; }
      if (typeof body.key !== 'string') { json(res, 400, { error: 'key must be a string', code: 'INVALID_INPUT' }); return; }
    }
    const patch: Parameters<typeof writeChatConfig>[1] = {};
    if ('model' in body) patch.model = body.model as string | null;
    if ('maxSteps' in body) patch.maxSteps = body.maxSteps as number;
    if ('maxSpendUsd' in body) patch.maxSpendUsd = body.maxSpendUsd as number;
    if (Object.keys(patch).length > 0) writeChatConfig(dataDir, patch);
    if (typeof body.key === 'string') writeChatKey(dataDir, body.key);
    json(res, 200, chatConnection(dataDir) satisfies ChatConnectionPayload);
    return;
  }

  if (p === '/api/chat/connection/test') {
    if (!only('POST')) return;
    if (!ctx.isLoopback(req)) { json(res, 403, { error: LOOPBACK_ONLY, code: 'LOOPBACK_ONLY' }); return; }
    const key = readChatKey(dataDir);
    if (!key) { json(res, 400, { error: `No OpenRouter key is saved. ${OPEN_SETTINGS}`, code: 'INVALID_INPUT' }); return; }
    const result = await checkKey(key, host.fetchImpl ?? fetch);
    json(res, 200, redactDeep(result, key) satisfies ChatConnectionTestPayload);
    return;
  }

  if (p === '/api/chat/models') {
    if (!only('GET')) return;
    const key = readChatKey(dataDir);
    if (!key) { json(res, 400, { error: `No OpenRouter key is saved. ${OPEN_SETTINGS}`, code: 'INVALID_INPUT' }); return; }
    let models: ModelInfo[];
    const cached = modelCache.get(host);
    if (cached && cached.key === key && Date.now() - cached.at < MODELS_TTL_MS) {
      models = cached.models;
    } else {
      try {
        models = await listModels(key, host.fetchImpl ?? fetch);
      } catch (err) {
        const message = err instanceof ModelError ? err.message : 'The model list could not be loaded. Wait a minute and retry.';
        json(res, 502, { error: redact(message, key) });
        return;
      }
      modelCache.set(host, { key, at: Date.now(), models });
    }
    const suggested = SUGGESTED_CHAT_MODELS.flatMap((id) => models.filter((m) => m.id === id));
    const rest = models.filter((m) => !SUGGESTED_CHAT_MODELS.includes(m.id));
    const out: ChatModelOption[] = [
      ...suggested.map((m) => ({ ...m, suggested: true })),
      ...rest.map((m) => ({ ...m, suggested: false })),
    ];
    json(res, 200, { models: out } satisfies ChatModelsPayload);
    return;
  }

  if (RUNS_ACTIVE.test(p)) {
    if (!only('GET')) return;
    json(res, 200, { run: activeChatRun() } satisfies ChatActiveRunPayload);
    return;
  }

  const runState = RUN_STATE.exec(p);
  if (runState) {
    if (!only('GET')) return;
    const state = getRunState(dataDir, runState[1]!, runState[2]!);
    if (!state) { json(res, 404, { error: 'no such run', code: 'NOT_FOUND' }); return; }
    json(res, 200, state satisfies ChatRunPayload);
    return;
  }

  if (p === '/api/chat/cancel') {
    if (!only('POST')) return;
    json(res, 200, { cancelled: cancelActiveChatRun() });
    return;
  }

  if (p === '/api/chat/changes') {
    if (!only('GET')) return;
    const chatId = url.searchParams.get('chatId');
    const changes = readChanges(dataDir, chatId ? { chatId } : {});
    json(res, 200, { changes } as ChatChangesPayload);
    return;
  }

  if (p === '/api/chat/changes/download') {
    if (!only('GET')) return;
    let text = '';
    try {
      text = fs.readFileSync(path.join(dataDir, 'chat-changes.log'), 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
    res.writeHead(200, {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'content-disposition': 'attachment; filename="chat-changes.log"',
      'cache-control': 'no-store',
    });
    res.end(text);
    return;
  }

  if (CHATS.test(p)) {
    if (method === 'GET') {
      json(res, 200, { chats: listChats(dataDir) } satisfies ChatListPayload);
      return;
    }
    if (!only('POST')) return;
    json(res, 201, createChat(dataDir, host.deps.now()) satisfies ChatPayload);
    return;
  }

  const trace = TRACE.exec(p);
  if (trace) {
    if (!only('GET')) return;
    const chatId = trace[1]!;
    const runId = trace[2]!;
    const file = traceFile(dataDir, chatId, runId);
    if (file === null) { json(res, 404, { error: 'no such trace', code: 'NOT_FOUND' }); return; }
    const text = redact(fs.readFileSync(file, 'utf8'), readChatKey(dataDir));
    res.writeHead(200, {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'content-disposition': `attachment; filename="${runId}.jsonl"`,
      'cache-control': 'no-store',
    });
    res.end(text);
    return;
  }

  const messages = MESSAGES.exec(p);
  if (messages) {
    if (!only('POST')) return;
    await sendMessage(ctx, host, dataDir, messages[1]!);
    return;
  }

  const chat = CHAT.exec(p);
  if (chat) {
    const id = chat[1]!;
    if (method === 'GET') {
      const found = getChat(dataDir, id);
      if (!found) { json(res, 404, { error: 'no such chat', code: 'NOT_FOUND' }); return; }
      json(res, 200, found satisfies ChatPayload);
      return;
    }
    if (method === 'PATCH') {
      const body = await ctx.readJsonBody(req);
      const title = isRecord(body) ? body.title : undefined;
      if (typeof title !== 'string') { json(res, 400, { error: 'title must be a string', code: 'INVALID_INPUT' }); return; }
      if (!isChatId(id)) { json(res, 404, { error: 'no such chat', code: 'NOT_FOUND' }); return; }
      json(res, 200, renameChat(dataDir, id, title, host.deps.now()) satisfies ChatPayload);
      return;
    }
    if (!only('DELETE')) return;
    if (!isChatId(id)) { json(res, 404, { error: 'no such chat', code: 'NOT_FOUND' }); return; }
    if (activeChatRun()?.chatId === id) { json(res, 409, { error: 'This chat has a run going. Stop it first, then delete the chat.', code: 'IN_FLIGHT' }); return; }
    deleteChat(dataDir, id);
    json(res, 200, { deleted: true });
    return;
  }

  json(res, 404, { error: 'unknown chat route' });
}

async function sendMessage(ctx: ChatRouteContext, host: ChatHost, dataDir: string, chatId: string): Promise<void> {
  const { req, res, json } = ctx;
  const body = await ctx.readJsonBody(req);
  const text = isRecord(body) && typeof body.text === 'string' ? body.text.trim() : '';
  if (text === '') { json(res, 400, { error: 'text must be a non-empty string', code: 'INVALID_INPUT' }); return; }
  if (text.length > MAX_MESSAGE_CHARS) { json(res, 400, { error: `text must be at most ${MAX_MESSAGE_CHARS} characters`, code: 'INVALID_INPUT' }); return; }
  if (ctx.isShuttingDown?.() === true) { json(res, 503, { error: 'this MCP is shutting down', code: 'SHUTTING_DOWN' }); return; }
  if (active !== null) {
    json(res, 409, {
      error: 'A chat run is already going. Wait for it to finish or stop it.',
      code: 'IN_FLIGHT',
      run: activeChatRun(),
    });
    return;
  }
  const chat = getChat(dataDir, chatId);
  if (!chat) { json(res, 404, { error: 'no such chat', code: 'NOT_FOUND' }); return; }
  const key = readChatKey(dataDir);
  const config = readChatConfig(dataDir);
  if (!key) { json(res, 400, { error: `No OpenRouter key is saved. ${OPEN_SETTINGS}`, code: 'INVALID_INPUT' }); return; }
  if (!config.model) { json(res, 400, { error: `No model is selected. ${OPEN_SETTINGS}`, code: 'INVALID_INPUT' }); return; }

  // Claim the slot synchronously, before any await from here on, so two requests cannot both pass the check above.
  const runId = newRunId();
  const run: ChatRun = { chatId, runId, controller: new AbortController() };
  active = run;
  const startedAt = host.deps.now().toISOString();
  const initial: ChatRunState = {
    chatId, runId, status: 'running', startedAt, endedAt: null, pendingText: text, events: [],
  };
  try {
    saveRunState(dataDir, redactDeep(initial, key));
    appendTurns(dataDir, chatId, [redactDeep({
      id: turnId(), at: startedAt, role: 'user', text, events: [],
      modelMessages: [{ role: 'user', content: text }],
    }, key)], host.deps.now());
  } catch {
    if (active === run) active = null;
    try {
      saveRunState(dataDir, redactDeep({
        ...initial, status: 'interrupted', endedAt: host.deps.now().toISOString(), error: 'The chat could not start. Try again.',
      }, key));
    } catch {
      // The disk is already failing; the 500 response is all we can do.
    }
    json(res, 500, { error: 'The chat could not start. Try again.' });
    return;
  }

  json(res, 202, { chatId, runId } satisfies ChatMessageAcceptedPayload);
  void runChat({ host, dataDir, chat, run, key, modelName: config.model, config, text, startedAt, initial });
}

interface RunChatArgs {
  host: ChatHost;
  dataDir: string;
  /** The chat as it was before the user turn was appended, so that turn is not sent to the model twice. */
  chat: StoredChat;
  run: ChatRun;
  key: string;
  modelName: string;
  config: ChatConfig;
  text: string;
  startedAt: string;
  initial: ChatRunState;
}

/** Owns the run after the 202: polls see its state change, and the saved answer arrives at the end. */
async function runChat(args: RunChatArgs): Promise<void> {
  const { host, dataDir, chat, run, key, modelName, config, text, startedAt, initial } = args;
  const state: ChatRunState = redactDeep({ ...initial }, key);
  const texts: string[] = [];
  const sink = traceSink(dataDir, chat.id, run.runId);
  const persist = (): void => {
    try {
      saveRunState(dataDir, redactDeep(state, key));
    } catch {
      // A state write must never take down an otherwise healthy run.
    }
  };
  const emit = (e: AgentEvent): void => {
    const shown = redactDeep(capEvent(e), key);
    if (state.events.length >= 500) state.events.shift();
    state.events.push(shown);
    if (shown.type === 'text') texts.push(shown.text);
    persist();
    // The full trace is written by runAgent's own safeTrace; writing here would duplicate lines.
  };
  const failureSummary = (error: string): RunSummary => ({
    runId: run.runId, stop: 'model_error', steps: 0, spendUsd: 0, spendEstimated: false,
    promptTokens: 0, completionTokens: 0, error,
  });

  let bridge: ToolBridge | null = null;
  let summary: RunSummary | null = null;
  let added: ChatMessage[] = [{ role: 'user', content: text }];
  try {
    try {
      bridge = await connectToolBridge(host.deps);
    } catch {
      summary = failureSummary('The chat tools could not start. Restart the MCP, then retry.');
      emit({ type: 'finish', summary });
    }
    if (bridge) {
      const model = (host.modelFor ?? ((k: string, m: string) => openRouterModel({
        key: k, model: m, ...(host.fetchImpl ? { fetchImpl: host.fetchImpl } : {}),
      })))(key, modelName);

      // The humanizer pass makes its own model calls; their cost counts toward this run's budget and summary.
      let humanizerUsd = 0;
      let humanizerEstimated = false;
      const humanizerRunner = openRouterRunner(model, {
        signal: run.controller.signal,
        onSpend: (usd, estimated) => {
          humanizerUsd += usd;
          if (estimated) humanizerEstimated = true;
        },
      });
      try {
        const result = await runAgent({
          runId: run.runId,
          model,
          modelName,
          bridge,
          system: agentSystemPrompt(),
          history: historyFor(chat),
          userText: text,
          limits: { maxSteps: config.maxSteps, maxSpendUsd: config.maxSpendUsd },
          signal: run.controller.signal,
          emit,
          guards: [
            humanizerGuard(host.deps, humanizerRunner),
            changeLogGuard(host.deps, { chatId: chat.id, runId: run.runId, modelName, secrets: [key] }),
          ],
          trace: { write: (event) => sink.write(redactDeep(event, key)) },
          extraSpend: () => ({ usd: humanizerUsd, estimated: humanizerEstimated }),
        });
        summary = result.summary;
        added = result.messages;
      } catch {
        // runAgent handles model and tool failures itself; this is a bug path. Keep the history valid: the user turn only.
        summary = failureSummary('The run failed. Retry.');
        added = [{ role: 'user', content: text }];
        emit({ type: 'finish', summary });
      }
    }
  } catch {
    if (summary === null) {
      summary = failureSummary('The run failed. Retry.');
      added = [{ role: 'user', content: text }];
      emit({ type: 'finish', summary });
    }
  } finally {
    if (summary !== null) {
      const rest = added.slice(1);
      const assistant: StoredTurn = redactDeep({
        id: turnId(), at: host.deps.now().toISOString(), role: 'assistant', text: texts.join('\n\n'),
        events: state.events as AgentEvent[], run: summary, modelMessages: rest,
      }, key);
      let saveError: string | undefined;
      try {
        appendTurns(dataDir, chat.id, [assistant], host.deps.now());
      } catch {
        saveError = 'The run finished but the chat could not be saved.';
      }
      state.status = saveError === undefined ? 'finished' : 'interrupted';
      state.endedAt = host.deps.now().toISOString();
      state.summary = redactDeep(summary, key);
      if (saveError !== undefined) state.error = saveError;
      persist();
    }
    if (bridge) void bridge.close().catch(() => undefined);
    try {
      pruneTraces(dataDir);
      pruneRunStates(dataDir);
    } catch {
      // Pruning is housekeeping; it never fails a run.
    }
    if (active === run) active = null;
  }
}
