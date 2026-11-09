import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { commands, runCli } from '../../src/cli/main.js';
import { COMPUTER_TOOL, FORM_GATE_MATCHER, FORM_INPUT_TOOL, LONG_TEXT_WORDS, decideFormGate } from '../../src/hook/form-gate.js';
import { recordHumanized } from '../../src/humanize/ledger.js';
import { fakeIo } from '../cli/helpers.js';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-hook-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
const formInput = (value: unknown, extra: Record<string, unknown> = {}) => ({
  tool_name: FORM_INPUT_TOOL,
  tool_input: { ref: 'ref_7', value, tabId: 12, ...extra },
});

const MESSAGE =
  'This answer is 20+ words and has not been through humanizer. Run the full humanizer skill on all open-ended answers for this job together, call `record_humanized` once, then fill it in. If the user told you to skip humanizer, call `record_humanized` with skippedByUser.';

describe('decideFormGate', () => {
  it('uses a 20 word threshold and the exact tool name', () => {
    expect(LONG_TEXT_WORDS).toBe(20);
    expect(FORM_INPUT_TOOL).toBe('mcp__claude-in-chrome__form_input');
  });

  it('allows 19 words that are not recorded', () => {
    expect(decideFormGate(formInput(words(19)), dir)).toEqual({ allow: true });
  });

  it('blocks 20 unrecorded words with the exact message, and allows them once recorded', () => {
    const text = words(20);
    expect(decideFormGate(formInput(text), dir)).toEqual({ allow: false, message: MESSAGE });
    recordHumanized(dir, [text]);
    expect(decideFormGate(formInput(text), dir)).toEqual({ allow: true });
  });

  it('counts whitespace-separated tokens, ignoring runs of whitespace and newlines', () => {
    const text = `  ${words(10)}\n\n${words(10)}  `;
    expect(decideFormGate(formInput(text), dir).allow).toBe(false);
  });

  it('allows an answer recorded as skipped by the user', () => {
    const text = words(30);
    recordHumanized(dir, [text], { skippedByUser: { reason: 'user said skip' } });
    expect(decideFormGate(formInput(text), dir)).toEqual({ allow: true });
  });

  it('allows short values that look long: a name, an email and a street address', () => {
    const values = [
      'Maximilian Alexander Fitzgerald-Montgomery',
      'a.very.long.address+tag@some-subdomain.example-company.com',
      '1234 North Westheimer Parkway Suite 5600, Houston, TX 77042',
    ];
    for (const v of values) expect(decideFormGate(formInput(v), dir)).toEqual({ allow: true });
  });

  it('allows other tools, even with a long value', () => {
    expect(decideFormGate({ tool_name: 'mcp__claude-in-chrome__javascript_tool', tool_input: { text: words(50) } }, dir)).toEqual({ allow: true });
    expect(decideFormGate({ tool_name: 'mcp__claude-in-chrome__form_input_extra', tool_input: { value: words(50) } }, dir)).toEqual({ allow: true });
  });

  it('allows non-string values', () => {
    for (const v of [42, true, false, null, ['a b c d e f g h i j k l m n o p q r s t u']]) {
      expect(decideFormGate(formInput(v), dir)).toEqual({ allow: true });
    }
  });

  it('allows a missing or empty tool_input', () => {
    expect(decideFormGate({ tool_name: FORM_INPUT_TOOL, tool_input: {} }, dir)).toEqual({ allow: true });
    expect(decideFormGate({ tool_name: FORM_INPUT_TOOL, tool_input: undefined as never }, dir)).toEqual({ allow: true });
  });
});

describe('decideFormGate on computer typing', () => {
  const computer = (toolInput: Record<string, unknown>) => ({ tool_name: COMPUTER_TOOL, tool_input: toolInput });

  it('names the computer tool and a matcher that covers exactly the two tools', () => {
    expect(COMPUTER_TOOL).toBe('mcp__claude-in-chrome__computer');
    const re = new RegExp(`^(?:${FORM_GATE_MATCHER})$`);
    expect(re.test(FORM_INPUT_TOOL)).toBe(true);
    expect(re.test(COMPUTER_TOOL)).toBe(true);
    expect(re.test('mcp__claude-in-chrome__javascript_tool')).toBe(false);
    expect(re.test('mcp__claude-in-chrome__computer_extra')).toBe(false);
  });

  it('blocks a 25 word type action that is not recorded, and allows it once recorded', () => {
    const text = words(25);
    expect(decideFormGate(computer({ action: 'type', text, tabId: 3 }), dir)).toEqual({ allow: false, message: MESSAGE });
    recordHumanized(dir, [text]);
    expect(decideFormGate(computer({ action: 'type', text, tabId: 3 }), dir)).toEqual({ allow: true });
  });

  it('allows a short type action', () => {
    expect(decideFormGate(computer({ action: 'type', text: words(19) }), dir)).toEqual({ allow: true });
  });

  it('allows other computer actions even with long strings in them', () => {
    for (const action of ['left_click', 'screenshot', 'key', 'scroll']) {
      expect(decideFormGate(computer({ action, text: words(40), coordinate: [1, 2] }), dir)).toEqual({ allow: true });
    }
    expect(decideFormGate(computer({ text: words(40) }), dir)).toEqual({ allow: true });
  });
});

describe('decideFormGate on every string value', () => {
  it('blocks a short ref plus a long answer under a differently named field', () => {
    const call = { tool_name: FORM_INPUT_TOOL, tool_input: { ref: 'ref_7', answer: words(30), tabId: 12 } };
    expect(decideFormGate(call, dir)).toEqual({ allow: false, message: MESSAGE });
  });

  it('blocks when only the shorter of two strings is long and unrecorded', () => {
    const recorded = words(60);
    recordHumanized(dir, [recorded]);
    const unrecorded = Array.from({ length: 22 }, (_, i) => `other${i}`).join(' ');
    const call = { tool_name: FORM_INPUT_TOOL, tool_input: { ref: 'ref_7', value: recorded, note: unrecorded } };
    expect(unrecorded.length).toBeLessThan(recorded.length);
    expect(decideFormGate(call, dir)).toEqual({ allow: false, message: MESSAGE });
  });

  it('allows when every long string is recorded', () => {
    const a = words(25);
    const b = Array.from({ length: 22 }, (_, i) => `other${i}`).join(' ');
    recordHumanized(dir, [a, b]);
    expect(decideFormGate({ tool_name: FORM_INPUT_TOOL, tool_input: { value: a, note: b } }, dir)).toEqual({ allow: true });
  });
});

describe('hooks/hooks.json', () => {
  const file = path.resolve(__dirname, '../../hooks/hooks.json');
  it('registers a PreToolUse command hook for form_input and computer', () => {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    const entries = parsed.hooks.PreToolUse as { matcher: string; hooks: { type: string; command: string }[] }[];
    expect(entries).toHaveLength(1);
    expect(entries[0]!.matcher).toBe('mcp__claude-in-chrome__(form_input|computer)');
    expect(entries[0]!.matcher).toBe(FORM_GATE_MATCHER);
    expect(entries[0]!.hooks).toHaveLength(1);
    expect(entries[0]!.hooks[0]!.type).toBe('command');
    expect(entries[0]!.hooks[0]!.command).toContain('form-gate');
    expect(entries[0]!.hooks[0]!.command).toContain('${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js');
  });
});

describe('jobhunt hook form-gate', () => {
  const run = async (stdin: string, env: Record<string, string> = {}, args: string[] = ['hook', 'form-gate']) => {
    const io = fakeIo({ env: { JOBHUNT_DIR: dir, ...env }, stdin });
    const code = await runCli(args, io);
    return { code, io };
  };

  it('is registered in the command table', () => {
    expect(commands['hook']).toBeTypeOf('function');
  });

  it('blocks with exit 2 and the message on err', async () => {
    const { code, io } = await run(JSON.stringify(formInput(words(25))));
    expect(code).toBe(2);
    expect(io.errLines.join('\n')).toBe(MESSAGE);
    expect(io.outLines).toEqual([]);
  });

  it('allows with exit 0 and no output once recorded', async () => {
    const text = words(25);
    recordHumanized(dir, [text]);
    const { code, io } = await run(JSON.stringify(formInput(text)));
    expect(code).toBe(0);
    expect(io.outLines).toEqual([]);
    expect(io.errLines).toEqual([]);
  });

  it('allows when JOBHUNT_REQUIRE_HUMANIZER=0', async () => {
    const { code, io } = await run(JSON.stringify(formInput(words(25))), { JOBHUNT_REQUIRE_HUMANIZER: '0' });
    expect(code).toBe(0);
    expect(io.outLines).toEqual([]);
    expect(io.errLines).toEqual([]);
  });

  it('allows other tools silently', async () => {
    const { code, io } = await run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: words(40) } }));
    expect(code).toBe(0);
    expect(io.errLines).toEqual([]);
  });

  it('allows malformed, empty and wrongly shaped input with a one-line warning', async () => {
    for (const bad of ['{not json', '', '   ', '[]', 'null', '"str"', JSON.stringify({ tool_input: {} })]) {
      const { code, io } = await run(bad);
      expect(code).toBe(0);
      expect(io.outLines).toEqual([]);
      expect(io.errLines).toHaveLength(1);
      expect(io.errLines[0]).toContain('form-gate');
    }
  });

  it('allows with a warning when reading stdin fails', async () => {
    const io = fakeIo({ env: { JOBHUNT_DIR: dir }, readStdin: async () => { throw new Error('EPIPE'); } });
    expect(await runCli(['hook', 'form-gate'], io)).toBe(0);
    expect(io.errLines).toHaveLength(1);
  });

  it('allows with a warning when config is invalid', async () => {
    const { code, io } = await run(JSON.stringify(formInput(words(25))), { JOBHUNT_REQUIRE_HUMANIZER: 'maybe' });
    expect(code).toBe(0);
    expect(io.errLines).toHaveLength(1);
  });

  it('blocks a computer type action with exit 2', async () => {
    const { code, io } = await run(JSON.stringify({ tool_name: COMPUTER_TOOL, tool_input: { action: 'type', text: words(25) } }));
    expect(code).toBe(2);
    expect(io.errLines.join('\n')).toBe(MESSAGE);
  });

  it('prints usage and returns 1 (not the blocking 2) for a missing or unknown subcommand', async () => {
    for (const args of [['hook'], ['hook', 'frob'], ['hook', 'form-gate', 'extra']]) {
      const { code, io } = await run('', {}, args);
      expect(code).toBe(1);
      expect(io.errLines.join('\n')).toContain('form-gate');
    }
  });
});
