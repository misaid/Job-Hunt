import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../../mcp/build-server.js';
import type { Deps } from '../../deps.js';
import { ModelError, turnSpend, type ChatMessage, type ModelFn, type ModelTurn, type ToolCall, type ToolDef } from './openrouter.js';
import { errorText } from '../../util.js';
import { hideInJsonText, hideInRecord } from '../../apply/private-keys.js';
import { HUMANIZER_REQUIREMENT } from '../../tools/shared.js';

/**
 * The dashboard chat agent's model-tool loop. One `runAgent` call handles one user message: it sends the
 * conversation to the model, runs the tool calls it asks for through the guards and the tool bridge, and
 * repeats until the model answers with text or a budget, an error or the user stops it.
 *
 * A step is one model call. Every tool call (including a refused, unknown or malformed one) gets exactly
 * one tool message, so the history stays valid for the next send.
 */

export type StopReason = 'done' | 'max_steps' | 'max_spend' | 'model_error' | 'cancelled';

export interface RunSummary {
  runId: string;
  stop: StopReason;
  steps: number;
  spendUsd: number;
  spendEstimated: boolean;
  promptTokens: number;
  completionTokens: number;
  error?: string;
}

export type AgentEvent =
  | { type: 'step'; n: number }
  | { type: 'tool_call'; id: string; name: string; args: unknown }
  | { type: 'tool_result'; id: string; name: string; ok: boolean; text: string; ms: number }
  | { type: 'text'; text: string }
  | { type: 'finish'; summary: RunSummary };

export interface ToolBridge {
  tools: ToolDef[];
  call(name: string, args: unknown): Promise<{ ok: boolean; text: string }>;
  close(): Promise<void>;
}

export interface ToolGuard {
  before?(call: { id: string; name: string; args: unknown }): Promise<{ args: unknown } | { refuse: string }>;
  after?(call: { id: string; name: string; args: unknown }, result: { ok: boolean; text: string }): Promise<void>;
  /** Called on every guard when a call is refused: a guard said no, a guard threw, or the tool does not exist. */
  onRefused?(call: { id: string; name: string; args: unknown }, reason: string): Promise<void>;
}

export interface TraceSink {
  write(event: Record<string, unknown>): void;
}

const TRACE_TEXT_MAX = 4096;

const CHAT_HUMANIZER_GUIDANCE = 'The chat humanizes your text automatically. Pass your proposed text directly; no humanizer call or record step is needed. If the humanizer refuses, rewrite the draft in plain words and call this tool again.';

/**
 * The shared tool registry keeps the explicit humanizer contract for external MCP clients. The dashboard chat has no
 * humanizer tool to call; `humanizerGuard` runs the pass inside `prepare_*`, so the chat-facing description must say so.
 */
function chatToolDescription(description: string): string {
  return description.split(HUMANIZER_REQUIREMENT).join(CHAT_HUMANIZER_GUIDANCE);
}

/** Cuts text to `max` characters for the trace, with a marker saying how much was left out. */
export function truncateForTrace(text: string, max = TRACE_TEXT_MAX): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n[truncated ${text.length - max} of ${text.length} characters]`;
}

function resultText(content: unknown): string {
  if (!Array.isArray(content)) return '';
  return content
    .map((c: { type?: unknown; text?: unknown }) => (c && c.type === 'text' && typeof c.text === 'string' ? c.text : ''))
    .filter((t) => t !== '')
    .join('\n');
}

/** Connects an in-process MCP client to a tool server built with the `agent` profile (no sends, no record_humanized). */
export async function connectToolBridge(deps: Deps): Promise<ToolBridge> {
  const server = buildServer(deps, { client: 'agent' });
  const client = new Client({ name: 'chat-agent', version: '0.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(clientSide), server.connect(serverSide)]);

  const tools: ToolDef[] = [];
  let cursor: string | undefined;
  do {
    const page = await client.listTools(cursor ? { cursor } : {});
    for (const t of page.tools) {
      tools.push({ type: 'function', function: { name: t.name, description: chatToolDescription(t.description ?? ''), parameters: t.inputSchema } });
    }
    cursor = page.nextCursor;
  } while (cursor);
  const names = new Set(tools.map((t) => t.function.name));

  return {
    tools,
    async call(name, args) {
      if (!names.has(name)) return { ok: false, text: `No such tool: ${name}.` };
      try {
        const res = await client.callTool({ name, arguments: (args ?? {}) as Record<string, unknown> });
        return { ok: res.isError !== true, text: resultText(res.content) };
      } catch (err) {
        return { ok: false, text: `The tool ${name} failed: ${errorText(err)}` };
      }
    },
    async close() {
      await client.close();
      await server.close();
    },
  };
}

/** A tool call as the model sent it, checked: either runnable (name + parsed args) or an error to report. */
type CheckedCall =
  | { id: string; name: string; rawArgs: unknown; ok: true; args: Record<string, unknown> }
  | { id: string; name: string; rawArgs: unknown; ok: false; error: string };

function checkCall(tc: unknown, index: number, step: number): { checked: CheckedCall; clean: ToolCall } {
  const raw = (tc ?? {}) as { id?: unknown; function?: { name?: unknown; arguments?: unknown } };
  const id = typeof raw.id === 'string' && raw.id !== '' ? raw.id : `call_${step}_${index}`;
  const fn = raw.function ?? {};
  const name = typeof fn.name === 'string' ? fn.name : '';
  const rawArgs = fn.arguments;
  let argString: string;
  try {
    argString = typeof rawArgs === 'string' ? rawArgs : (JSON.stringify(rawArgs) ?? '');
  } catch {
    argString = '';
  }
  const clean: ToolCall = { id, type: 'function', function: { name, arguments: argString } };

  const fail = (error: string): { checked: CheckedCall; clean: ToolCall } => ({ checked: { id, name, rawArgs, ok: false, error }, clean });
  if (name === '') return fail('The tool call had no function name. Call a tool by its name.');
  if (typeof rawArgs !== 'string') return fail(`The arguments for ${name} were not a JSON string. Send the arguments as a JSON object string.`);
  if (rawArgs.trim() === '') return { checked: { id, name, rawArgs, ok: true, args: {} }, clean };
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawArgs);
  } catch (err) {
    return fail(`The arguments for ${name} were not valid JSON (${errorText(err)}). Send a JSON object.`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return fail(`The arguments for ${name} must be a JSON object.`);
  }
  return { checked: { id, name, rawArgs, ok: true, args: parsed as Record<string, unknown> }, clean };
}

export async function runAgent(opts: {
  runId: string;
  model: ModelFn;
  modelName: string;
  bridge: ToolBridge;
  system: string;
  history: ChatMessage[];
  userText: string;
  limits: { maxSteps: number; maxSpendUsd: number };
  signal: AbortSignal;
  emit: (e: AgentEvent) => void;
  guards?: ToolGuard[];
  trace: TraceSink;
  /** Spend made outside the loop's own model calls (the humanizer pass on a draft); counted in the budget and the summary. */
  extraSpend?: () => { usd: number; estimated: boolean };
}): Promise<{ summary: RunSummary; messages: ChatMessage[] }> {
  const { runId, bridge, signal, emit, trace, limits } = opts;
  const guards = opts.guards ?? [];
  const toolNames = new Set(bridge.tools.map((t) => t.function.name));
  const added: ChatMessage[] = [];
  const convo: ChatMessage[] = [{ role: 'system', content: opts.system }, ...opts.history];
  const push = (m: ChatMessage, stored: ChatMessage = m): void => {
    added.push(stored);
    convo.push(m);
  };

  let steps = 0;
  let spendUsd = 0;
  let spendEstimated = false;
  let promptTokens = 0;
  let completionTokens = 0;

  const safeTrace = (event: Record<string, unknown>): void => {
    try {
      trace.write({ runId, ...event });
    } catch {
      // A trace failure must not stop the run.
    }
  };

  const totalSpend = (): { usd: number; estimated: boolean } => {
    const extra = opts.extraSpend?.() ?? { usd: 0, estimated: false };
    return { usd: spendUsd + extra.usd, estimated: spendEstimated || extra.estimated };
  };

  const finish = (stop: StopReason, error?: string): { summary: RunSummary; messages: ChatMessage[] } => {
    const total = totalSpend();
    const summary: RunSummary = {
      runId,
      stop,
      steps,
      spendUsd: total.usd,
      spendEstimated: total.estimated,
      promptTokens,
      completionTokens,
      ...(error !== undefined ? { error } : {}),
    };
    safeTrace({ type: 'finish', summary });
    emit({ type: 'finish', summary });
    return { summary, messages: added };
  };

  /** Answers every remaining tool call id so the history stays valid after a stop mid-turn. */
  const answerRest = (calls: CheckedCall[]): void => {
    for (const c of calls) push({ role: 'tool', tool_call_id: c.id, content: 'Not run: the user stopped the request.' });
  };

  const refuse = async (call: { id: string; name: string; args: unknown }, reason: string): Promise<{ ok: boolean; text: string }> => {
    for (const g of guards) {
      if (!g.onRefused) continue;
      try {
        await g.onRefused(call, reason);
      } catch (err) {
        safeTrace({ type: 'guard_error', hook: 'onRefused', id: call.id, name: call.name, error: errorText(err) });
      }
    }
    return { ok: false, text: reason };
  };

  const runTool = async (c: CheckedCall): Promise<{ ok: boolean; text: string }> => {
    if (!c.ok) return { ok: false, text: c.error };
    let args: unknown = c.args;
    if (!toolNames.has(c.name)) return refuse({ id: c.id, name: c.name, args }, `No such tool: ${c.name}. Use one of the tools offered.`);
    for (const g of guards) {
      if (!g.before) continue;
      let verdict: { args: unknown } | { refuse: string };
      try {
        verdict = await g.before({ id: c.id, name: c.name, args });
      } catch (err) {
        // Fail closed: a guard that cannot do its job (say, write the change log) stops the call.
        const reason = errorText(err);
        safeTrace({ type: 'guard_error', hook: 'before', id: c.id, name: c.name, error: errorText(err) });
        return refuse({ id: c.id, name: c.name, args }, reason);
      }
      if ('refuse' in verdict) return refuse({ id: c.id, name: c.name, args }, verdict.refuse);
      args = verdict.args;
    }
    // Stop pressed while a guard (the humanizer pass) was working: the start line is written, so pair it with a refusal.
    if (signal.aborted) return refuse({ id: c.id, name: c.name, args }, 'Not run: the user stopped the request.');
    let result: { ok: boolean; text: string };
    try {
      result = await bridge.call(c.name, args);
    } catch (err) {
      result = { ok: false, text: `The tool ${c.name} failed: ${errorText(err)}` };
    }
    for (const g of guards) {
      if (!g.after) continue;
      try {
        await g.after({ id: c.id, name: c.name, args }, result);
      } catch (err) {
        safeTrace({ type: 'guard_error', hook: 'after', id: c.id, name: c.name, error: errorText(err) });
      }
    }
    return result;
  };

  push({ role: 'user', content: opts.userText });

  for (;;) {
    if (signal.aborted) return finish('cancelled');
    if (totalSpend().usd >= limits.maxSpendUsd) return finish('max_spend');
    if (steps >= limits.maxSteps) return finish('max_steps');

    steps++;
    emit({ type: 'step', n: steps });
    let turn: ModelTurn;
    try {
      turn = await opts.model({ messages: convo, tools: bridge.tools, signal });
    } catch (err) {
      if (signal.aborted) return finish('cancelled');
      // Only a ModelError's message is already redacted; anything else is replaced by a fixed message.
      const message = err instanceof ModelError ? err.message : 'The model call failed. Retry, or pick another model.';
      const reason = err instanceof ModelError ? err.reason : 'unknown';
      safeTrace({ type: 'model_error', step: steps, reason, error: message });
      return finish('model_error', message);
    }

    const usage = turn.usage;
    promptTokens += usage.promptTokens;
    completionTokens += usage.completionTokens;
    const spend = turnSpend(usage);
    spendUsd += spend.usd;
    if (spend.estimated) spendEstimated = true;

    const rawCalls: unknown[] = Array.isArray(turn.message.tool_calls) ? turn.message.tool_calls : [];
    const checked = rawCalls.map((tc, i) => checkCall(tc, i, steps));
    const content = typeof turn.message.content === 'string' ? turn.message.content : null;
    const assistant: ChatMessage = { role: 'assistant', content };
    if (checked.length > 0) assistant.tool_calls = checked.map((c) => c.clean);

    // The response as the model sent it (with the cleaned call ids), so a trace replays as a fakeModel script.
    const hidden: ChatMessage = assistant.tool_calls
      ? { ...assistant, tool_calls: assistant.tool_calls.map((tc) => ({ ...tc, function: { ...tc.function, arguments: hideInJsonText(tc.function.arguments) } })) }
      : assistant;
    safeTrace({ type: 'model_response', step: steps, model: turn.model, message: hidden, usage });
    push(assistant, hidden);
    if (content !== null && content !== '') emit({ type: 'text', text: content });

    if (checked.length === 0) return finish('done');

    const calls = checked.map((c) => c.checked);
    if (signal.aborted) {
      answerRest(calls);
      return finish('cancelled');
    }
    for (let i = 0; i < calls.length; i++) {
      const c = calls[i]!;
      const shownArgs = c.ok ? hideInRecord(c.args) : typeof c.rawArgs === 'string' ? hideInJsonText(c.rawArgs) : hideInRecord(c.rawArgs);
      emit({ type: 'tool_call', id: c.id, name: c.name, args: shownArgs });
      safeTrace({ type: 'tool_call', step: steps, id: c.id, name: c.name, args: shownArgs });
      const started = Date.now();
      const result = await runTool(c);
      const ms = Date.now() - started;
      emit({ type: 'tool_result', id: c.id, name: c.name, ok: result.ok, text: result.text, ms });
      safeTrace({ type: 'tool_result', step: steps, id: c.id, name: c.name, ok: result.ok, ms, text: truncateForTrace(result.text) });
      push({ role: 'tool', tool_call_id: c.id, content: result.text });
      if (signal.aborted) {
        answerRest(calls.slice(i + 1));
        return finish('cancelled');
      }
    }
  }
}
