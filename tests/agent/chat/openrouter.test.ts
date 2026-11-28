import { describe, expect, it, vi } from 'vitest';
import {
  ModelError,
  checkKey,
  listModels,
  openRouterModel,
  openRouterRunner,
  type ChatMessage,
  type ToolDef,
} from '../../../src/agent/chat/openrouter.js';

const KEY = 'sk-or-v1-secretsecretsecret';

const TOOLS: ToolDef[] = [
  { type: 'function', function: { name: 'list_jobs', description: 'List jobs.', parameters: { type: 'object', properties: {} } } },
];
const MESSAGES: ChatMessage[] = [{ role: 'user', content: 'hello' }];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function completion(extra: Record<string, unknown> = {}, usage: Record<string, unknown> | null = { prompt_tokens: 10, completion_tokens: 5, cost: 0.0012 }) {
  return {
    model: 'vendor/model-x',
    choices: [{ message: { role: 'assistant', content: 'Hi there', ...extra } }],
    ...(usage ? { usage } : {}),
  };
}

function call(fetchImpl: typeof fetch, signal: AbortSignal = new AbortController().signal) {
  return openRouterModel({ key: KEY, model: 'vendor/model-x', fetchImpl })({ messages: MESSAGES, tools: TOOLS, signal });
}

async function rejection(p: Promise<unknown>): Promise<ModelError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ModelError);
    return e as ModelError;
  }
  throw new Error('expected a rejection');
}

describe('openRouterModel', () => {
  it('posts the messages, tools and usage flag with the bearer key', async () => {
    const fetchImpl = vi.fn(async () => json(completion()));
    await call(fetchImpl as unknown as typeof fetch);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe('vendor/model-x');
    expect(body.messages).toEqual(MESSAGES);
    expect(body.tools).toEqual(TOOLS);
    expect(body.usage).toEqual({ include: true });
    expect(body.stream).toBeFalsy();
  });

  it('omits tools when there are none', async () => {
    const fetchImpl = vi.fn(async () => json(completion()));
    await openRouterModel({ key: KEY, model: 'm', fetchImpl: fetchImpl as unknown as typeof fetch })({
      messages: MESSAGES,
      tools: [],
      signal: new AbortController().signal,
    });
    const body = JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect('tools' in body).toBe(false);
  });

  it('returns the message, model and usage with cost from usage.cost', async () => {
    const toolCalls = [{ id: 'c1', type: 'function', function: { name: 'list_jobs', arguments: '{}' } }];
    const turn = await call((async () => json(completion({ content: null, tool_calls: toolCalls }))) as unknown as typeof fetch);
    expect(turn.message).toEqual({ role: 'assistant', content: null, tool_calls: toolCalls });
    expect(turn.model).toBe('vendor/model-x');
    expect(turn.usage).toEqual({ promptTokens: 10, completionTokens: 5, costUsd: 0.0012 });
  });

  it('gives costUsd null when the response has no cost', async () => {
    const turn = await call((async () => json(completion({}, { prompt_tokens: 3, completion_tokens: 4 }))) as unknown as typeof fetch);
    expect(turn.usage).toEqual({ promptTokens: 3, completionTokens: 4, costUsd: null });
    const noUsage = await call((async () => json(completion({}, null))) as unknown as typeof fetch);
    expect(noUsage.usage).toEqual({ promptTokens: 0, completionTokens: 0, costUsd: null });
  });

  it('rejects a 401 with a check-the-key message that never holds the key', async () => {
    const err = await rejection(call((async () => json({ error: { message: `No auth for ${KEY}` } }, 401)) as unknown as typeof fetch));
    expect(err.reason).toBe('auth');
    expect(err.message).toMatch(/check the key/i);
    expect(err.message).not.toContain(KEY);
  });

  it('rejects a 429 with a wait-and-retry message', async () => {
    const err = await rejection(call((async () => json({ error: { message: 'slow down' } }, 429)) as unknown as typeof fetch));
    expect(err.reason).toBe('rate_limit');
    expect(err.message).toMatch(/wait/i);
    expect(err.message).toMatch(/retry|try again/i);
    expect(err.message).not.toContain(KEY);
  });

  it('rejects a 500 with a wait-and-retry message', async () => {
    const err = await rejection(call((async () => json({ error: { message: 'boom' } }, 500)) as unknown as typeof fetch));
    expect(err.reason).toBe('server');
    expect(err.message).toMatch(/wait/i);
    expect(err.message).not.toContain(KEY);
  });

  it('rejects a thrown network error and redacts the key from its text', async () => {
    const fetchImpl = (async () => {
      throw new TypeError(`fetch failed: bad header Authorization: Bearer ${KEY}`);
    }) as unknown as typeof fetch;
    const err = await rejection(call(fetchImpl));
    expect(err.reason).toBe('network');
    expect(err.message).not.toContain(KEY);
    expect(err.message).toMatch(/retry|try again/i);
    expect(JSON.stringify(err)).not.toContain(KEY);
    expect(String(err.stack)).not.toContain(KEY);
  });

  it('rejects an error body that echoes the key without leaking it', async () => {
    const err = await rejection(call((async () => json({ error: { message: `bad request ${KEY}` } }, 400)) as unknown as typeof fetch));
    expect(err.message).not.toContain(KEY);
  });

  it('rejects a 200 body that carries an error or no choices', async () => {
    const a = await rejection(call((async () => json({ error: { message: 'provider down', code: 502 } })) as unknown as typeof fetch));
    expect(a.message).not.toContain(KEY);
    const b = await rejection(call((async () => json({ choices: [] })) as unknown as typeof fetch));
    expect(b.message).toMatch(/retry|try again/i);
    const c = await rejection(call((async () => new Response('<html>', { status: 200 })) as unknown as typeof fetch));
    expect(c.message).toMatch(/retry|try again/i);
  });

  it('rejects when the signal is already aborted, without calling fetch', async () => {
    const fetchImpl = vi.fn(async () => json(completion()));
    const ac = new AbortController();
    ac.abort();
    const err = await rejection(call(fetchImpl as unknown as typeof fetch, ac.signal));
    expect(err.reason).toBe('aborted');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects when the signal aborts during the request', async () => {
    const fetchImpl = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted', 'AbortError')));
      })) as unknown as typeof fetch;
    const ac = new AbortController();
    const p = call(fetchImpl, ac.signal);
    ac.abort();
    const err = await rejection(p);
    expect(err.reason).toBe('aborted');
  });
});

describe('listModels', () => {
  const models = {
    data: [
      { id: 'a/tools', name: 'A Tools', context_length: 200000, pricing: { prompt: '0.000003', completion: '0.000015' }, supported_parameters: ['temperature', 'tools'] },
      { id: 'b/notools', name: 'B No Tools', context_length: 8000, pricing: { prompt: '0.000001', completion: '0.000002' }, supported_parameters: ['temperature'] },
      { id: 'c/free', name: 'C Free', context_length: 32000, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] },
      { id: 'd/dynamic', name: 'D Router', context_length: 100000, pricing: { prompt: '-1', completion: '-1' }, supported_parameters: ['tools'] },
    ],
  };

  it('keeps tool-capable models and converts per-token prices to per-million', async () => {
    const fetchImpl = vi.fn(async () => json(models));
    const out = await listModels(KEY, fetchImpl as unknown as typeof fetch);
    expect(out).toEqual([
      { id: 'a/tools', name: 'A Tools', contextLength: 200000, promptPerMillion: 3, completionPerMillion: 15 },
      { id: 'c/free', name: 'C Free', contextLength: 32000, promptPerMillion: 0, completionPerMillion: 0 },
    ]);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://openrouter.ai/api/v1/models');
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
  });

  it('rejects with a ModelError that never holds the key', async () => {
    const err = await rejection(listModels(KEY, (async () => json({}, 401)) as unknown as typeof fetch));
    expect(err.message).toMatch(/check the key/i);
    const net = await rejection(
      listModels(KEY, (async () => {
        throw new TypeError(`connect failed ${KEY}`);
      }) as unknown as typeof fetch),
    );
    expect(net.message).not.toContain(KEY);
  });
});

describe('checkKey', () => {
  it('is ok on a 200 from /key', async () => {
    const fetchImpl = vi.fn(async () => json({ data: { label: 'x' } }));
    expect(await checkKey(KEY, fetchImpl as unknown as typeof fetch)).toEqual({ ok: true });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://openrouter.ai/api/v1/key');
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
  });

  it('is not ok on a 401, with a reason that says what to do', async () => {
    const out = await checkKey(KEY, (async () => json({ error: { message: 'nope' } }, 401)) as unknown as typeof fetch);
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.reason).toMatch(/check the key/i);
      expect(out.reason).not.toContain(KEY);
    }
  });

  it('is not ok, and never throws, on a network error echoing the key', async () => {
    const out = await checkKey(KEY, (async () => {
      throw new TypeError(`fetch failed ${KEY}`);
    }) as unknown as typeof fetch);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).not.toContain(KEY);
  });
});

describe('openRouterRunner', () => {
  it('sends one user message with no tools, returns the text and reports usage', async () => {
    const model = vi.fn(async () => ({
      message: { role: 'assistant' as const, content: 'Rewritten text' },
      model: 'vendor/model-x',
      usage: { promptTokens: 12, completionTokens: 7, costUsd: 0.002 },
    }));
    const onUsage = vi.fn();
    const out = await openRouterRunner(model)('Rewrite this', { timeoutMs: 5000, onUsage });
    expect(out).toBe('Rewritten text');
    const req = (model.mock.calls[0] as unknown as [{ messages: ChatMessage[]; tools: ToolDef[]; signal: AbortSignal }])[0];
    expect(req.messages).toEqual([{ role: 'user', content: 'Rewrite this' }]);
    expect(req.tools).toEqual([]);
    expect(onUsage).toHaveBeenCalledTimes(1);
    expect(onUsage.mock.calls[0][0]).toMatchObject({
      inputTokens: 12,
      outputTokens: 7,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      costUsd: 0.002,
      model: 'vendor/model-x',
    });
  });

  it('reports the call cost to onSpend, or the token estimate (flagged) when the cost is null', async () => {
    const turn = (costUsd: number | null) => async () => ({
      message: { role: 'assistant' as const, content: 'ok' },
      model: 'm',
      usage: { promptTokens: 1000, completionTokens: 100, costUsd },
    });
    const onSpend = vi.fn();
    await openRouterRunner(turn(0.003), { onSpend })('x', { timeoutMs: 1000 });
    expect(onSpend).toHaveBeenLastCalledWith(0.003, false);
    await openRouterRunner(turn(null), { onSpend })('x', { timeoutMs: 1000 });
    const [usd, estimated] = onSpend.mock.calls[1] as [number, boolean];
    expect(usd).toBeCloseTo(1000 * (15 / 1e6) + 100 * (75 / 1e6));
    expect(estimated).toBe(true);
  });

  it('counts the spend of a call whose reply is empty', async () => {
    const model = vi.fn(async () => ({
      message: { role: 'assistant' as const, content: '' },
      model: 'm',
      usage: { promptTokens: 10, completionTokens: 0, costUsd: 0.01 },
    }));
    const onSpend = vi.fn();
    await expect(openRouterRunner(model, { onSpend })('x', { timeoutMs: 1000 })).rejects.toBeInstanceOf(ModelError);
    expect(onSpend).toHaveBeenCalledWith(0.01, false);
  });

  it('aborts the model call when the run signal fires', async () => {
    const model = vi.fn(
      (req: { signal: AbortSignal }) =>
        new Promise<never>((_resolve, reject) => {
          req.signal.addEventListener('abort', () => reject(new ModelError('Stopped.', 'aborted')));
        }),
    );
    const ac = new AbortController();
    const pending = openRouterRunner(model as never, { signal: ac.signal })('x', { timeoutMs: 60_000 });
    ac.abort();
    await expect(pending).rejects.toBeInstanceOf(ModelError);
  });

  it('works without onUsage and aborts the model call at the timeout', async () => {
    const model = vi.fn(
      (req: { signal: AbortSignal }) =>
        new Promise<never>((_resolve, reject) => {
          req.signal.addEventListener('abort', () => reject(new ModelError('Stopped.', 'aborted')));
        }),
    );
    await expect(openRouterRunner(model as never)('x', { timeoutMs: 20 })).rejects.toBeInstanceOf(ModelError);
  });

  it('treats an empty reply as an error', async () => {
    const model = vi.fn(async () => ({
      message: { role: 'assistant' as const, content: null },
      model: 'm',
      usage: { promptTokens: 1, completionTokens: 0, costUsd: null },
    }));
    await expect(openRouterRunner(model)('x', { timeoutMs: 1000 })).rejects.toBeInstanceOf(ModelError);
  });
});
