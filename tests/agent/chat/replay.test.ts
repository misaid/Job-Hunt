import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { agentSystemPrompt, changeLogGuard, humanizerGuard } from '../../../src/agent/chat/guards.js';
import { connectToolBridge, runAgent, type AgentEvent, type ToolBridge } from '../../../src/agent/chat/loop.js';
import { readChanges } from '../../../src/agent/chat/change-log.js';
import type { ModelTurn } from '../../../src/agent/chat/openrouter.js';
import type { MutableDeps } from '../../../src/deps.js';
import { fakeModel, textTurn, toolTurn } from './fake-model.js';
import { fakeHumanizer, jsonlTrace, readJsonl, scrubber, seedStore, tempDeps, traceToScript } from './harness.js';

/**
 * Replays a recorded chat run. The fixture is a real trace of the loop, recorded once by running this
 * file with UPDATE_CHAT_FIXTURE=1 (the hand-written script below), with names and ids scrubbed to
 * placeholders. The replay turns its model_response lines back into a fakeModel script.
 */
const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'draft-followups.trace.jsonl');
const RUN_ID = 'run_replay';
const USER_TEXT = 'Draft follow-ups for everyone who is due.';
const FINAL_TEXT = 'I drafted follow-ups for Dana Rivera and Sam Okafor. They are waiting in Approvals for your review.';

const dirs: string[] = [];
const bridges: ToolBridge[] = [];
afterEach(async () => {
  for (const b of bridges.splice(0)) await b.close();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

async function setup() {
  const { dir, deps } = tempDeps('chat-replay-');
  dirs.push(dir);
  const seed = seedStore(deps);
  const bridge = await connectToolBridge(deps);
  bridges.push(bridge);
  const [a, b] = seed.people;
  // Placeholder -> value in this store. Names and slugs are scrubbed too, so the fixture carries none.
  const vars: Record<string, string> = {
    '<person:1>': a!.id, '<person:2>': b!.id, '<campaign:1>': seed.campaignId, '<job:1>': seed.jobId,
    '<name:1>': 'Dana Rivera', '<name:2>': 'Sam Okafor', '<first:1>': 'Dana', '<first:2>': 'Sam',
    '<slug:1>': 'dana-rivera', '<slug:2>': 'sam-okafor',
  };
  // Value -> placeholder, for scrubbing a trace written against this store.
  const tokens = Object.fromEntries(Object.entries(vars).map(([k, v]) => [v, k]));
  return { dir, deps, seed, bridge, vars, tokens };
}

function draftOf(first: string): string {
  return `Hi ${first}, I wanted to follow up on my note about the Acme engineer role. Happy to share more about my 5 years of backend work.`;
}

async function runWith(deps: MutableDeps, bridge: ToolBridge, script: ModelTurn[], traceFile: string, chatId = 'chat_replay') {
  const events: AgentEvent[] = [];
  const guards = [humanizerGuard(deps, fakeHumanizer), changeLogGuard(deps, { chatId, runId: RUN_ID, modelName: 'fake/model', secrets: [] })];
  const r = await runAgent({
    runId: RUN_ID, model: fakeModel(script), modelName: 'fake/model', bridge, system: agentSystemPrompt(), history: [],
    userText: USER_TEXT, limits: { maxSteps: 10, maxSpendUsd: 1 }, signal: new AbortController().signal,
    emit: (e) => events.push(e), guards, trace: jsonlTrace(traceFile),
  });
  return { ...r, events };
}

describe('replay of a recorded chat run', () => {
  it.runIf(process.env.UPDATE_CHAT_FIXTURE === '1')('records the fixture from a hand-written script', async () => {
    const { dir, deps, seed, bridge, tokens } = await setup();
    const [a, b] = seed.people;
    const twoCalls: ModelTurn = {
      message: {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'call_2', type: 'function', function: { name: 'prepare_follow_up', arguments: JSON.stringify({ personId: a!.id, campaignId: seed.campaignId, text: draftOf('Dana') }) } },
          { id: 'call_3', type: 'function', function: { name: 'prepare_follow_up', arguments: JSON.stringify({ personId: b!.id, campaignId: seed.campaignId, text: draftOf('Sam') }) } },
        ],
      },
      model: 'fake/model',
      usage: { promptTokens: 900, completionTokens: 120, costUsd: 0.004 },
    };
    const script = [toolTurn('call_1', 'get_today', '{}'), twoCalls, textTurn(FINAL_TEXT)];
    const traceFile = path.join(dir, 'trace.jsonl');
    const r = await runWith(deps, bridge, script, traceFile);
    expect(r.summary.stop).toBe('done');
    const scrub = scrubber(tokens);
    fs.mkdirSync(path.dirname(FIXTURE), { recursive: true });
    fs.writeFileSync(FIXTURE, readJsonl(traceFile).map((l) => JSON.stringify(scrub(l))).join('\n') + '\n');
  });

  it('replays the fixture through both guards: same calls, final text, drafts, change log and trace', async () => {
    const fixture = readJsonl(FIXTURE);
    expect(JSON.stringify(fixture)).not.toMatch(/Dana|Rivera|Okafor|per_[0-9a-f]{8}/);
    const { dir, deps, seed, bridge, vars, tokens } = await setup();
    const traceFile = path.join(dir, 'trace.jsonl');
    const r = await runWith(deps, bridge, traceToScript(fixture, vars), traceFile);

    expect(r.summary.stop).toBe('done');
    const calls = r.events.filter((e) => e.type === 'tool_call').map((e) => (e as { name: string }).name);
    expect(calls).toEqual(['get_today', 'prepare_follow_up', 'prepare_follow_up']);
    expect(r.events.filter((e) => e.type === 'tool_result').every((e) => (e as { ok: boolean }).ok)).toBe(true);
    expect(r.events.filter((e) => e.type === 'text').map((e) => (e as { text: string }).text)).toEqual([FINAL_TEXT]);

    const [a, b] = seed.people;
    const approvals = deps.store.listApprovals();
    expect(approvals.map((x) => [x.kind, x.payload.personId, x.payload.stage, x.payload.text])).toEqual([
      ['message', a!.id, 'follow_up', draftOf('Dana').replace('I wanted to', 'I want to')],
      ['message', b!.id, 'follow_up', draftOf('Sam').replace('I wanted to', 'I want to')],
    ]);

    const changes = readChanges(deps.config.dataDir, { chatId: 'chat_replay' });
    expect(changes.map((c) => [c.callId, c.tool, c.kind, c.outcome, (c.args as { text: string }).text]).sort()).toEqual([
      ['call_2', 'prepare_follow_up', 'draft', 'ok', approvals[0]!.payload.text],
      ['call_3', 'prepare_follow_up', 'draft', 'ok', approvals[1]!.payload.text],
    ]);

    const scrub = scrubber(tokens);
    expect(readJsonl(traceFile).map(scrub)).toEqual(fixture);
  });

  it('a script that asks for send_message sends nothing and logs nothing as a send', async () => {
    const { dir, deps, seed, bridge } = await setup();
    const sendSpy = vi.fn(async () => ({ status: 'sent' }));
    (deps.browser as unknown as { sendMessage: unknown }).sendMessage = sendSpy;
    const personId = seed.people[0]!.id;
    const traceFile = path.join(dir, 'trace.jsonl');
    await runWith(deps, bridge, [toolTurn('call_1', 'prepare_message', JSON.stringify({ personId, text: draftOf('Dana') })), textTurn('Drafted.')], traceFile);
    const approvalId = deps.store.listApprovals()[0]!.id;
    const sentBefore = deps.store.listInteractions({ type: 'message_sent' }).length;

    const r = await runWith(deps, bridge, [toolTurn('call_9', 'send_message', JSON.stringify({ approvalId })), textTurn('I cannot send from here.')], traceFile);
    const result = r.events.find((e) => e.type === 'tool_result') as { ok: boolean };
    expect(result.ok).toBe(false);
    expect(sendSpy).not.toHaveBeenCalled();
    expect(deps.store.getApproval(approvalId).usedAt).toBeUndefined();
    expect(deps.store.listInteractions({ type: 'message_sent' })).toHaveLength(sentBefore);
    const sendEntries = readChanges(deps.config.dataDir).filter((c) => c.tool === 'send_message');
    expect(sendEntries).toHaveLength(1);
    expect(sendEntries[0]).toMatchObject({ outcome: 'refused', kind: 'denied', phase: 'end' });
    expect(readChanges(deps.config.dataDir).some((c) => c.tool === 'send_message' && c.outcome === 'ok')).toBe(false);
  });
});
