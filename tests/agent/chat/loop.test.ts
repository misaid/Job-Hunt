import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildStandbyDeps } from '../../../src/deps.js';
import { loadConfig } from '../../../src/config.js';
import {
  connectToolBridge,
  runAgent,
  truncateForTrace,
  type AgentEvent,
  type ToolBridge,
  type ToolGuard,
} from '../../../src/agent/chat/loop.js';
import { ModelError, type ChatMessage, type ModelFn, type ModelTurn, type ToolDef } from '../../../src/agent/chat/openrouter.js';
import { fakeModel, textTurn, toolTurn } from './fake-model.js';

const KEY = 'sk-or-v1-abcdefabcdefabcdefabcdefabcdefabcdef';
const dirs: string[] = [];
const bridges: ToolBridge[] = [];
const prev = process.env.LINKEDIN_MCP_DATA_DIR;

afterEach(async () => {
  for (const b of bridges.splice(0)) await b.close();
  if (prev === undefined) delete process.env.LINKEDIN_MCP_DATA_DIR;
  else process.env.LINKEDIN_MCP_DATA_DIR = prev;
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

async function realBridge(): Promise<ToolBridge> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-loop-'));
  dirs.push(dir);
  process.env.LINKEDIN_MCP_DATA_DIR = dir;
  const bridge = await connectToolBridge(buildStandbyDeps(loadConfig()));
  bridges.push(bridge);
  return bridge;
}

function tool(name: string): ToolDef {
  return { type: 'function', function: { name, description: name, parameters: { type: 'object', properties: {} } } };
}

/** A bridge with canned tools; records every call it runs. */
function fakeBridge(results: Record<string, string>): ToolBridge & { calls: Array<{ name: string; args: unknown }> } {
  const calls: Array<{ name: string; args: unknown }> = [];
  return {
    tools: Object.keys(results).map(tool),
    calls,
    async call(name, args) {
      calls.push({ name, args });
      return { ok: true, text: results[name] ?? '' };
    },
    async close() {},
  };
}

interface Harness {
  events: AgentEvent[];
  trace: Array<Record<string, unknown>>;
}

function run(opts: {
  model: ModelFn;
  bridge: ToolBridge;
  limits?: { maxSteps: number; maxSpendUsd: number };
  guards?: ToolGuard[];
  signal?: AbortSignal;
  history?: ChatMessage[];
  extraSpend?: () => { usd: number; estimated: boolean };
}): Promise<Harness & Awaited<ReturnType<typeof runAgent>>> {
  const events: AgentEvent[] = [];
  const trace: Array<Record<string, unknown>> = [];
  return runAgent({
    runId: 'run_1',
    model: opts.model,
    modelName: 'fake/model',
    bridge: opts.bridge,
    system: 'You are a test agent.',
    history: opts.history ?? [],
    userText: 'Show my jobs',
    limits: opts.limits ?? { maxSteps: 20, maxSpendUsd: 0.5 },
    signal: opts.signal ?? new AbortController().signal,
    emit: (e) => events.push(e),
    ...(opts.guards ? { guards: opts.guards } : {}),
    ...(opts.extraSpend ? { extraSpend: opts.extraSpend } : {}),
    trace: { write: (e) => trace.push(e) },
  }).then((r) => ({ ...r, events, trace }));
}

/** Every tool_call id in an assistant message has exactly one tool message after it. */
function expectValidHistory(messages: ChatMessage[]): void {
  const asked: string[] = [];
  const answered: string[] = [];
  for (const m of messages) {
    if (m.role === 'assistant') for (const tc of m.tool_calls ?? []) asked.push(tc.id);
    if (m.role === 'tool') answered.push(m.tool_call_id!);
  }
  expect(answered.sort()).toEqual(asked.sort());
}

describe('connectToolBridge', () => {
  it('offers the agent profile tools as OpenAI function defs with their input schema', async () => {
    const bridge = await realBridge();
    const names = bridge.tools.map((t) => t.function.name);
    expect(names).toContain('list_jobs');
    expect(names).toContain('prepare_message');
    expect(names).not.toContain('send_message');
    expect(names).not.toContain('record_humanized');
    const listJobs = bridge.tools.find((t) => t.function.name === 'list_jobs')!;
    expect(listJobs.type).toBe('function');
    expect(listJobs.function.parameters).toMatchObject({ type: 'object' });
  });

  it('a call to an unregistered tool is not ok', async () => {
    const bridge = await realBridge();
    const r = await bridge.call('send_message', {});
    expect(r.ok).toBe(false);
  });
});

describe('runAgent', () => {
  it('keeps private profile answers out of events, trace and stored messages but still passes them to the tool', async () => {
    const bridge = fakeBridge({ upsert_apply_profile: 'saved' });
    const args = JSON.stringify({ profile: { fullName: 'Pat', race: 'Black', veteran: 'No', nested: { gender: 'Male' } } });
    const model = fakeModel([toolTurn('call_1', 'upsert_apply_profile', args), textTurn('Saved.')]);
    const r = await run({ model, bridge });
    expect(bridge.calls[0]!.args).toMatchObject({ profile: { race: 'Black', veteran: 'No' } });
    const seen = JSON.stringify([r.events, r.trace, r.messages]);
    expect(seen).not.toMatch(/Black|Male|"veteran":"No"/);
    expect(seen).toContain('[private]');
    expect(seen).toContain('Pat');
  });

  it('hides private answers in malformed argument text too', async () => {
    const bridge = fakeBridge({ upsert_apply_profile: 'saved' });
    const model = fakeModel([toolTurn('call_1', 'upsert_apply_profile', '{"race": "Black", oops'), textTurn('Sorry.')]);
    const r = await run({ model, bridge });
    expect(JSON.stringify([r.events, r.trace, r.messages])).not.toContain('Black');
  });

  it('runs one list_jobs call then text, emitting events in order and stopping done', async () => {
    const bridge = await realBridge();
    const model = fakeModel([toolTurn('call_1', 'list_jobs', '{}'), textTurn('You have no jobs yet.')]);
    const r = await run({ model, bridge });
    expect(r.events.map((e) => e.type)).toEqual(['step', 'tool_call', 'tool_result', 'step', 'text', 'finish']);
    const result = r.events.find((e) => e.type === 'tool_result');
    expect(result).toMatchObject({ id: 'call_1', name: 'list_jobs', ok: true });
    expect(r.summary).toMatchObject({ runId: 'run_1', stop: 'done', steps: 2, spendEstimated: false });
    expect(r.summary.spendUsd).toBeCloseTo(0.002);
    expect(r.summary.promptTokens).toBe(220);
    expect(r.summary.completionTokens).toBe(30);
    expect(r.messages[0]).toEqual({ role: 'user', content: 'Show my jobs' });
    expect(r.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant']);
    expectValidHistory(r.messages);
    expect(model.requests[0]!.messages[0]).toEqual({ role: 'system', content: 'You are a test agent.' });
    expect(model.requests[0]!.tools.length).toBe(bridge.tools.length);
  });

  it('sends history between the system prompt and the new user turn', async () => {
    const bridge = fakeBridge({});
    const model = fakeModel([textTurn('ok')]);
    const history: ChatMessage[] = [{ role: 'user', content: 'earlier' }, { role: 'assistant', content: 'reply' }];
    const r = await run({ model, bridge, history });
    expect(model.requests[0]!.messages.map((m) => m.content)).toEqual(['You are a test agent.', 'earlier', 'reply', 'Show my jobs']);
    expect(r.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
  });

  it('a script that never stops ends max_steps at exactly maxSteps model calls', async () => {
    const bridge = fakeBridge({ list_jobs: '[]' });
    const model = fakeModel(Array.from({ length: 10 }, (_, i) => toolTurn(`c${i}`, 'list_jobs', '{}')));
    const r = await run({ model, bridge, limits: { maxSteps: 4, maxSpendUsd: 10 } });
    expect(r.summary.stop).toBe('max_steps');
    expect(r.summary.steps).toBe(4);
    expect(model.requests.length).toBe(4);
    expectValidHistory(r.messages);
  });

  it('turns costing 0.3 each end max_spend before a third call at a 0.5 limit', async () => {
    const bridge = fakeBridge({ list_jobs: '[]' });
    const model = fakeModel([0, 1, 2].map((i) => toolTurn(`c${i}`, 'list_jobs', '{}', 0.3)));
    const r = await run({ model, bridge, limits: { maxSteps: 20, maxSpendUsd: 0.5 } });
    expect(r.summary.stop).toBe('max_spend');
    expect(model.requests.length).toBe(2);
    expect(r.summary.spendUsd).toBeCloseTo(0.6);
  });

  it('counts extra spend (the humanizer) toward max_spend and the summary', async () => {
    const bridge = fakeBridge({ list_jobs: '[]' });
    let extra = 0;
    const guard: ToolGuard = { async before(call) { extra += 0.4; return { args: call.args }; } };
    const model = fakeModel([0, 1, 2].map((i) => toolTurn(`c${i}`, 'list_jobs', '{}', 0.05)));
    const r = await run({ model, bridge, guards: [guard], limits: { maxSteps: 20, maxSpendUsd: 0.5 }, extraSpend: () => ({ usd: extra, estimated: true }) });
    // Step 1: 0.05 + 0.4 extra = 0.45, under the limit; step 2 pushes it to 0.9, so no third call.
    expect(r.summary.stop).toBe('max_spend');
    expect(model.requests.length).toBe(2);
    expect(r.summary.spendUsd).toBeCloseTo(0.9);
    expect(r.summary.spendEstimated).toBe(true);
  });

  it('a Stop pressed while a guard works refuses the call: the tool does not run and the start gets its end', async () => {
    const bridge = fakeBridge({ list_jobs: '[]' });
    const ac = new AbortController();
    const log: string[] = [];
    const guard: ToolGuard = {
      async before(call) { log.push('start'); ac.abort(); return { args: call.args }; },
      async onRefused(_call, reason) { log.push(`refused: ${reason}`); },
    };
    const model = fakeModel([toolTurn('c1', 'list_jobs', '{}'), textTurn('never')]);
    const r = await run({ model, bridge, guards: [guard], signal: ac.signal });
    expect(bridge.calls).toEqual([]);
    expect(log).toEqual(['start', 'refused: Not run: the user stopped the request.']);
    expect(r.summary.stop).toBe('cancelled');
    expectValidHistory(r.messages);
  });

  it('estimates spend from tokens when the turn has no cost', async () => {
    const bridge = fakeBridge({});
    const model = fakeModel([textTurn('hi', null)]);
    const r = await run({ model, bridge });
    expect(r.summary.spendEstimated).toBe(true);
    expect(r.summary.spendUsd).toBeGreaterThan(0);
  });

  it('a request for send_message is "no such tool", refused to guards, and the loop continues', async () => {
    const bridge = await realBridge();
    const refused: Array<{ name: string; reason: string }> = [];
    const guard: ToolGuard = { async onRefused(call, reason) { refused.push({ name: call.name, reason }); } };
    const model = fakeModel([toolTurn('c1', 'send_message', '{"personId":"p1","text":"hi"}'), textTurn('I cannot send.')]);
    const r = await run({ model, bridge, guards: [guard] });
    const result = r.events.find((e) => e.type === 'tool_result');
    expect(result).toMatchObject({ name: 'send_message', ok: false });
    expect((result as { text: string }).text).toMatch(/no such tool/i);
    expect(refused).toEqual([{ name: 'send_message', reason: expect.stringMatching(/no such tool/i) }]);
    expect(r.summary).toMatchObject({ stop: 'done', steps: 2 });
    expectValidHistory(r.messages);
  });

  it('malformed JSON arguments are a tool error, not a crash', async () => {
    const bridge = fakeBridge({ list_jobs: '[]' });
    const model = fakeModel([toolTurn('c1', 'list_jobs', '{not json'), textTurn('sorry')]);
    const r = await run({ model, bridge });
    const result = r.events.find((e) => e.type === 'tool_result');
    expect(result).toMatchObject({ id: 'c1', ok: false });
    expect((result as { text: string }).text).toMatch(/JSON/);
    expect(bridge.calls).toEqual([]);
    expect(r.summary.stop).toBe('done');
    expectValidHistory(r.messages);
  });

  it('malformed tool calls (non-string arguments, missing name) are tool errors and the history stays valid', async () => {
    const bridge = fakeBridge({ list_jobs: '[]' });
    const bad: ModelTurn = {
      message: {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'c1', type: 'function', function: { name: 'list_jobs', arguments: { status: 'saved' } as unknown as string } },
          { id: 'c2', type: 'function', function: { arguments: '{}' } as unknown as { name: string; arguments: string } },
        ],
      },
      model: 'fake/model',
      usage: { promptTokens: 1, completionTokens: 1, costUsd: 0 },
    };
    const model = fakeModel([bad, textTurn('ok')]);
    const r = await run({ model, bridge });
    const results = r.events.filter((e) => e.type === 'tool_result') as Array<{ id: string; ok: boolean; text: string }>;
    expect(results.map((x) => [x.id, x.ok])).toEqual([['c1', false], ['c2', false]]);
    expect(results[0]!.text).toMatch(/arguments/i);
    expect(results[1]!.text).toMatch(/name/i);
    expect(bridge.calls).toEqual([]);
    expect(r.summary.stop).toBe('done');
    expectValidHistory(r.messages);
    // The next model call sees string arguments and a string name, so OpenRouter accepts the history.
    const sent = model.requests[1]!.messages.find((m) => m.role === 'assistant')!;
    for (const tc of sent.tool_calls!) {
      expect(typeof tc.function.name).toBe('string');
      expect(typeof tc.function.arguments).toBe('string');
    }
  });

  it('a turn with null content and no tool calls ends done with empty text', async () => {
    const bridge = fakeBridge({});
    const model = fakeModel([{ message: { role: 'assistant', content: null }, model: 'fake/model', usage: { promptTokens: 1, completionTokens: 0, costUsd: 0 } }]);
    const r = await run({ model, bridge });
    expect(r.summary.stop).toBe('done');
    expect(r.summary.steps).toBe(1);
    expect(r.events.filter((e) => e.type === 'text')).toEqual([]);
    expect(r.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
  });

  it('a ModelError yields model_error with its message and no key text', async () => {
    const bridge = fakeBridge({});
    const model: ModelFn = async () => {
      throw new ModelError('OpenRouter rejected the key (HTTP 401). Check the key in the dashboard connection settings and paste it again.', 'auth');
    };
    const r = await run({ model, bridge });
    expect(r.summary.stop).toBe('model_error');
    expect(r.summary.error).toMatch(/rejected the key/);
    expect(JSON.stringify([r.summary, r.events, r.trace])).not.toContain(KEY);
  });

  it('a raw error from the model never reaches the summary, events or trace', async () => {
    const bridge = fakeBridge({});
    const model: ModelFn = async () => {
      throw new Error(`fetch failed: Authorization: Bearer ${KEY}`);
    };
    const r = await run({ model, bridge });
    expect(r.summary.stop).toBe('model_error');
    expect(r.summary.error).toBeTruthy();
    expect(JSON.stringify([r.summary, r.events, r.trace])).not.toContain(KEY);
  });

  it('aborting during the second call yields cancelled', async () => {
    const bridge = fakeBridge({ list_jobs: '[]' });
    const ac = new AbortController();
    let n = 0;
    const model: ModelFn = async ({ signal }) => {
      n++;
      if (n === 1) return toolTurn('c1', 'list_jobs', '{}');
      ac.abort();
      expect(signal.aborted).toBe(true);
      throw new ModelError('The request to OpenRouter was stopped.', 'aborted');
    };
    const r = await run({ model, bridge, signal: ac.signal });
    expect(r.summary.stop).toBe('cancelled');
    expect(r.summary.steps).toBe(2);
    expect(r.events.at(-1)).toMatchObject({ type: 'finish', summary: { stop: 'cancelled' } });
  });

  it('an abort while a tool runs stops before the next model call, answering every tool call id', async () => {
    const ac = new AbortController();
    const bridge = fakeBridge({ list_jobs: '[]' });
    bridge.call = async () => {
      ac.abort();
      return { ok: true, text: '[]' };
    };
    const turn: ModelTurn = {
      message: {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'a', type: 'function', function: { name: 'list_jobs', arguments: '{}' } },
          { id: 'b', type: 'function', function: { name: 'list_jobs', arguments: '{}' } },
        ],
      },
      model: 'fake/model',
      usage: { promptTokens: 1, completionTokens: 1, costUsd: 0 },
    };
    const model = fakeModel([turn, textTurn('never')]);
    const r = await run({ model, bridge, signal: ac.signal });
    expect(r.summary.stop).toBe('cancelled');
    expect(model.requests.length).toBe(1);
    expectValidHistory(r.messages);
  });

  it('trace lines carry tool-call ids and usage so a trace can be replayed', async () => {
    const bridge = fakeBridge({ list_jobs: '[]' });
    const model = fakeModel([toolTurn('call_7', 'list_jobs', '{"status":"saved"}'), textTurn('done')]);
    const r = await run({ model, bridge });
    const responses = r.trace.filter((t) => t.type === 'model_response');
    expect(responses).toHaveLength(2);
    expect(responses[0]).toMatchObject({
      runId: 'run_1',
      step: 1,
      model: 'fake/model',
      message: { role: 'assistant', tool_calls: [{ id: 'call_7', function: { name: 'list_jobs', arguments: '{"status":"saved"}' } }] },
      usage: { promptTokens: 100, completionTokens: 10, costUsd: 0.001 },
    });
    const replay = fakeModel(responses.map((t) => ({ message: t.message, model: t.model, usage: t.usage }) as ModelTurn));
    const again = await run({ model: replay, bridge: fakeBridge({ list_jobs: '[]' }) });
    expect(again.summary.stop).toBe('done');
    expect(again.events.map((e) => e.type)).toEqual(r.events.map((e) => e.type));
    expect(r.trace.find((t) => t.type === 'tool_result')).toMatchObject({ id: 'call_7', name: 'list_jobs', ok: true });
    expect(r.trace.at(-1)).toMatchObject({ type: 'finish', summary: { stop: 'done' } });
  });

  it('a 10 KB tool result is truncated in the trace but passed whole to the next model call', async () => {
    const big = 'x'.repeat(10 * 1024);
    const bridge = fakeBridge({ get_job: big });
    const model = fakeModel([toolTurn('c1', 'get_job', '{"id":"j1"}'), textTurn('read it')]);
    const r = await run({ model, bridge });
    const traced = r.trace.find((t) => t.type === 'tool_result') as { text: string };
    expect(traced.text.length).toBeLessThan(4096 + 100);
    expect(traced.text).toMatch(/truncated/);
    const toolMsg = model.requests[1]!.messages.find((m) => m.role === 'tool')!;
    expect(toolMsg.content).toBe(big);
  });

  it('guards run in order, may replace args, and see the result after', async () => {
    const bridge = fakeBridge({ list_jobs: '[]' });
    const seen: string[] = [];
    const g1: ToolGuard = {
      async before(call) {
        seen.push(`g1:${JSON.stringify(call.args)}`);
        return { args: { ...(call.args as object), limit: 5 } };
      },
      async after(call, result) {
        seen.push(`g1-after:${JSON.stringify(call.args)}:${result.ok}`);
      },
    };
    const g2: ToolGuard = {
      async before(call) {
        seen.push(`g2:${JSON.stringify(call.args)}`);
        return { args: call.args };
      },
    };
    const model = fakeModel([toolTurn('c1', 'list_jobs', '{"status":"saved"}'), textTurn('ok')]);
    await run({ model, bridge, guards: [g1, g2] });
    expect(bridge.calls).toEqual([{ name: 'list_jobs', args: { status: 'saved', limit: 5 } }]);
    expect(seen).toEqual([
      'g1:{"status":"saved"}',
      'g2:{"status":"saved","limit":5}',
      'g1-after:{"status":"saved","limit":5}:true',
    ]);
  });

  it('empty-string arguments reach guards and the bridge as {}', async () => {
    const bridge = fakeBridge({ list_jobs: '[]' });
    const model = fakeModel([toolTurn('c1', 'list_jobs', ''), textTurn('ok')]);
    await run({ model, bridge });
    expect(bridge.calls).toEqual([{ name: 'list_jobs', args: {} }]);
  });

  it('a guard that refuses stops the tool, tells every guard, and the loop continues', async () => {
    const bridge = fakeBridge({ update_settings: '{}' });
    const refused: string[] = [];
    const g1: ToolGuard = { async onRefused(_c, reason) { refused.push(`g1:${reason}`); } };
    const g2: ToolGuard = {
      async before() { return { refuse: 'Humanize the draft first.' }; },
      async onRefused(_c, reason) { refused.push(`g2:${reason}`); },
    };
    const model = fakeModel([toolTurn('c1', 'update_settings', '{}'), textTurn('ok')]);
    const r = await run({ model, bridge, guards: [g1, g2] });
    expect(bridge.calls).toEqual([]);
    expect(r.events.find((e) => e.type === 'tool_result')).toMatchObject({ ok: false, text: 'Humanize the draft first.' });
    expect(refused).toEqual(['g1:Humanize the draft first.', 'g2:Humanize the draft first.']);
    expect(r.summary).toMatchObject({ stop: 'done', steps: 2 });
  });

  it('a guard whose before throws refuses the call (fail closed) with the error as the reason', async () => {
    const bridge = fakeBridge({ update_settings: '{}' });
    const refused: string[] = [];
    const later: string[] = [];
    const g1: ToolGuard = {
      async before() { throw new Error('change log write failed: disk full'); },
      async onRefused(_c, reason) { refused.push(reason); },
    };
    const g2: ToolGuard = { async before(call) { later.push('g2'); return { args: call.args }; } };
    const model = fakeModel([toolTurn('c1', 'update_settings', '{}'), textTurn('ok')]);
    const r = await run({ model, bridge, guards: [g1, g2] });
    expect(bridge.calls).toEqual([]);
    expect(later).toEqual([]);
    const result = r.events.find((e) => e.type === 'tool_result') as { ok: boolean; text: string };
    expect(result.ok).toBe(false);
    expect(result.text).toMatch(/disk full/);
    expect(refused).toEqual([expect.stringMatching(/disk full/)]);
    expect(r.summary.stop).toBe('done');
  });

  it('a guard whose after throws does not crash the run and is recorded in the trace', async () => {
    const bridge = fakeBridge({ update_settings: '{}' });
    const g: ToolGuard = { async after() { throw new Error('end line write failed'); } };
    const model = fakeModel([toolTurn('c1', 'update_settings', '{}'), textTurn('ok')]);
    const r = await run({ model, bridge, guards: [g] });
    expect(bridge.calls).toHaveLength(1);
    expect(r.summary.stop).toBe('done');
    expect(r.events.find((e) => e.type === 'tool_result')).toMatchObject({ ok: true });
    expect(JSON.stringify(r.trace)).toMatch(/end line write failed/);
  });
});

describe('truncateForTrace', () => {
  it('leaves short text alone and cuts long text with a marker', () => {
    expect(truncateForTrace('abc')).toBe('abc');
    const out = truncateForTrace('y'.repeat(5000));
    expect(out.startsWith('y'.repeat(4096))).toBe(true);
    expect(out).toMatch(/truncated/);
    expect(truncateForTrace('z'.repeat(20), 10)).toMatch(/^z{10}/);
  });
});
