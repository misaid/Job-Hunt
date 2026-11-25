import type { ClaudeRunner, ClaudeUsage } from '../claude-draft.js';
import { redact } from './config.js';

/**
 * OpenRouter client for the dashboard chat agent. Plain `fetch`, non-streaming completions.
 *
 * API references (checked 2026-11-24):
 * - Chat completions + usage accounting: https://openrouter.ai/docs/guides/guides/usage-accounting
 *   (the response `usage` carries prompt_tokens, completion_tokens and `cost` in credits/USD; docs now say
 *   usage is always included and `usage: { include: true }` is deprecated, but it is still accepted and harmless)
 * - Key check: GET https://openrouter.ai/api/v1/key  https://openrouter.ai/docs/api-reference/limits
 *   (401 for a bad key; the docs do not spell out the invalid-key status, so any non-2xx counts as not ok)
 * - Models: GET https://openrouter.ai/api/v1/models  https://openrouter.ai/docs/api-reference/list-available-models
 *   (`pricing.prompt` / `pricing.completion` are USD-per-token strings, "-1" for dynamic routers;
 *   `supported_parameters` is a string array that includes "tools" for tool-calling models)
 *
 * The key never leaves this module: every message built from a caught error, a response body or a status
 * goes through `redact(text, key)`, and a ModelError carries no `cause`.
 */
const BASE_URL = 'https://openrouter.ai/api/v1';

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface ToolDef {
  type: 'function';
  function: { name: string; description: string; parameters: object };
}

export interface ModelTurn {
  message: ChatMessage;
  model: string;
  usage: { promptTokens: number; completionTokens: number; costUsd: number | null };
}

/** Conservative USD-per-token prices used when OpenRouter reports no cost (above most models' list price). */
const EST_PROMPT_USD_PER_TOKEN = 15 / 1_000_000;
const EST_COMPLETION_USD_PER_TOKEN = 75 / 1_000_000;

/** The spend of one model turn: the reported cost, or a token-based estimate (flagged) when OpenRouter reports none. */
export function turnSpend(usage: ModelTurn['usage']): { usd: number; estimated: boolean } {
  if (usage.costUsd !== null) return { usd: usage.costUsd, estimated: false };
  return { usd: usage.promptTokens * EST_PROMPT_USD_PER_TOKEN + usage.completionTokens * EST_COMPLETION_USD_PER_TOKEN, estimated: true };
}

export type ModelFn = (req: { messages: ChatMessage[]; tools: ToolDef[]; signal: AbortSignal }) => Promise<ModelTurn>;

/** `reason` is a short code: auth, rate_limit, server, request, network, aborted, bad_response. The message is already redacted. */
export class ModelError extends Error {
  readonly reason: string;
  constructor(message: string, reason: string) {
    super(message);
    this.name = 'ModelError';
    this.reason = reason;
  }
}

const CHECK_KEY = 'Check the key in the dashboard connection settings and paste it again.';
const WAIT_RETRY = 'Wait a minute and retry.';

function aborted(): ModelError {
  return new ModelError('The request to OpenRouter was stopped.', 'aborted');
}

/** A short provider message from an error body, redacted and trimmed. Empty when there is none. */
async function providerDetail(res: Response, key: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: unknown } | string };
    const raw = typeof body.error === 'string' ? body.error : body.error?.message;
    if (typeof raw !== 'string' || raw.trim() === '') return '';
    return redact(raw.trim().replace(/\s+/g, ' '), key).slice(0, 200);
  } catch {
    return '';
  }
}

async function httpError(res: Response, key: string): Promise<ModelError> {
  const status = res.status;
  if (status === 401 || status === 403) {
    return new ModelError(`OpenRouter rejected the key (HTTP ${status}). ${CHECK_KEY}`, 'auth');
  }
  if (status === 402) {
    return new ModelError('OpenRouter says the account is out of credits (HTTP 402). Add credits at openrouter.ai, then retry.', 'request');
  }
  if (status === 429) {
    return new ModelError(`OpenRouter is rate limiting this key (HTTP 429). ${WAIT_RETRY}`, 'rate_limit');
  }
  if (status >= 500) {
    return new ModelError(`OpenRouter had a server problem (HTTP ${status}). ${WAIT_RETRY}`, 'server');
  }
  const detail = await providerDetail(res, key);
  return new ModelError(
    `OpenRouter refused the request (HTTP ${status})${detail ? `: ${detail}` : ''}. Check the selected model, then retry.`,
    'request',
  );
}

/** Runs one fetch and maps every failure to a ModelError with no key in it. */
async function send(fetchImpl: typeof fetch, key: string, path: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
  if (signal?.aborted) throw aborted();
  let res: Response;
  try {
    res = await fetchImpl(`${BASE_URL}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      signal,
    });
  } catch (err) {
    if (signal?.aborted) throw aborted();
    const text = redact(err instanceof Error ? err.message : String(err), key).slice(0, 200);
    throw new ModelError(`Could not reach OpenRouter (${text}). Check the connection, then retry.`, 'network');
  }
  if (!res.ok) throw await httpError(res, key);
  return res;
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await res.json();
    if (typeof body === 'object' && body !== null && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch {
    // fall through to the shared message
  }
  throw new ModelError('OpenRouter sent a reply this app could not read. Wait a minute and retry.', 'bad_response');
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

export function openRouterModel(opts: { key: string; model: string; fetchImpl?: typeof fetch }): ModelFn {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const { key } = opts;
  return async ({ messages, tools, signal }) => {
    const payload: Record<string, unknown> = {
      model: opts.model,
      messages,
      usage: { include: true },
    };
    if (tools.length > 0) payload.tools = tools;
    const res = await send(fetchImpl, key, '/chat/completions', { method: 'POST', body: JSON.stringify(payload) }, signal);
    const body = await readJson(res);

    if (body.error !== undefined && body.error !== null) {
      const e = body.error as { message?: unknown } | string;
      const raw = typeof e === 'string' ? e : typeof e.message === 'string' ? e.message : '';
      const detail = redact(raw.trim().replace(/\s+/g, ' '), key).slice(0, 200);
      throw new ModelError(`OpenRouter reported an error${detail ? `: ${detail}` : ''}. Wait a minute and retry.`, 'server');
    }
    const choices = body.choices;
    const first = Array.isArray(choices) ? (choices[0] as { message?: Record<string, unknown> } | undefined) : undefined;
    const msg = first?.message;
    if (!msg || typeof msg !== 'object') {
      throw new ModelError('OpenRouter returned no answer. Wait a minute and retry.', 'bad_response');
    }

    const message: ChatMessage = { role: 'assistant', content: typeof msg.content === 'string' ? msg.content : null };
    if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) message.tool_calls = msg.tool_calls as ToolCall[];

    const usage = (body.usage ?? {}) as Record<string, unknown>;
    return {
      message,
      model: typeof body.model === 'string' && body.model !== '' ? body.model : opts.model,
      usage: {
        promptTokens: num(usage.prompt_tokens),
        completionTokens: num(usage.completion_tokens),
        costUsd: typeof usage.cost === 'number' && Number.isFinite(usage.cost) ? usage.cost : null,
      },
    };
  };
}

export interface ModelInfo {
  id: string;
  name: string;
  contextLength: number;
  promptPerMillion: number;
  completionPerMillion: number;
}

/** USD per token string to USD per million tokens; null when the price is unknown (negative or not a number). */
function perMillion(v: unknown): number | null {
  const n = typeof v === 'string' || typeof v === 'number' ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < 0) return null;
  return Number((n * 1_000_000).toPrecision(12));
}

/** Models that support tool calling. Dynamic-price routers ("-1") are left out: their cost cannot be shown. */
export async function listModels(key: string, fetchImpl: typeof fetch = fetch): Promise<ModelInfo[]> {
  const res = await send(fetchImpl, key, '/models', { method: 'GET' });
  const body = await readJson(res);
  const data = Array.isArray(body.data) ? (body.data as Array<Record<string, unknown>>) : [];
  const out: ModelInfo[] = [];
  for (const m of data) {
    if (typeof m.id !== 'string') continue;
    const params = Array.isArray(m.supported_parameters) ? m.supported_parameters : [];
    if (!params.includes('tools')) continue;
    const pricing = (m.pricing ?? {}) as Record<string, unknown>;
    const prompt = perMillion(pricing.prompt);
    const completion = perMillion(pricing.completion);
    if (prompt === null || completion === null) continue;
    out.push({
      id: m.id,
      name: typeof m.name === 'string' && m.name !== '' ? m.name : m.id,
      contextLength: num(m.context_length),
      promptPerMillion: prompt,
      completionPerMillion: completion,
    });
  }
  return out;
}

/** Asks OpenRouter whether the key is valid. Never throws. */
export async function checkKey(key: string, fetchImpl: typeof fetch = fetch): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    await send(fetchImpl, key, '/key', { method: 'GET' });
    return { ok: true };
  } catch (err) {
    const message = err instanceof ModelError ? err.message : 'The key check failed. Wait a minute and retry.';
    return { ok: false, reason: redact(message, key) };
  }
}

/**
 * Adapts a ModelFn to the single-prompt runner the humanizer and drafters take: one user message, no tools.
 * `signal` (the run's Stop) and the per-call timeout both abort the model call; `onSpend` reports each call's cost.
 */
export function openRouterRunner(
  model: ModelFn,
  opts: { signal?: AbortSignal; onSpend?: (usd: number, estimated: boolean) => void } = {},
): ClaudeRunner {
  return async (prompt, { timeoutMs, onUsage }) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
    const started = Date.now();
    const turn = await model({ messages: [{ role: 'user', content: prompt }], tools: [], signal });
    // The call was paid for even when its text turns out to be unusable.
    if (opts.onSpend) {
      const spend = turnSpend(turn.usage);
      opts.onSpend(spend.usd, spend.estimated);
    }
    const text = turn.message.content;
    if (typeof text !== 'string' || text.trim() === '') {
      throw new ModelError('The model returned an empty reply. Retry, or pick another model.', 'bad_response');
    }
    const usage: ClaudeUsage = {
      inputTokens: turn.usage.promptTokens,
      outputTokens: turn.usage.completionTokens,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      costUsd: turn.usage.costUsd,
      model: turn.model,
      durationMs: Date.now() - started,
      apiDurationMs: null,
    };
    onUsage?.(usage);
    return text;
  };
}
