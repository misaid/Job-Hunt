import type { ChatMessage, ModelFn, ModelTurn, ToolDef } from '../../../src/agent/chat/openrouter.js';

export type FakeModel = ModelFn & { requests: Array<{ messages: ChatMessage[]; tools: ToolDef[] }> };

/**
 * A ModelFn that plays back `script` one turn per call and throws when the script runs out.
 * `requests` holds a deep copy of what each call was sent, so tests can check the history the model saw.
 */
export function fakeModel(script: ModelTurn[]): FakeModel {
  let i = 0;
  const requests: FakeModel['requests'] = [];
  const fn = async (req: { messages: ChatMessage[]; tools: ToolDef[]; signal: AbortSignal }): Promise<ModelTurn> => {
    requests.push(structuredClone({ messages: req.messages, tools: req.tools }));
    const turn = script[i++];
    if (!turn) throw new Error(`fakeModel script ran out after ${script.length} turns`);
    return structuredClone(turn);
  };
  return Object.assign(fn, { requests });
}

/** A turn that asks for one tool call. */
export function toolTurn(id: string, name: string, args: string, costUsd: number | null = 0.001): ModelTurn {
  return {
    message: { role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: args } }] },
    model: 'fake/model',
    usage: { promptTokens: 100, completionTokens: 10, costUsd },
  };
}

/** A turn with only text. */
export function textTurn(text: string, costUsd: number | null = 0.001): ModelTurn {
  return { message: { role: 'assistant', content: text }, model: 'fake/model', usage: { promptTokens: 120, completionTokens: 20, costUsd } };
}
