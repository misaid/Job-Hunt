import { loadConfig } from '../config.js';
import { decideFormGate, type FormGateInput } from '../hook/form-gate.js';
import type { CliIo } from './io.js';
import { errorText } from '../util.js';

// Import rule: this module is in the CLI import graph, so it may reach only src/hook/form-gate.ts,
// src/humanize/ledger.ts, src/config.ts and src/errors.ts. Never node:sqlite.

const USAGE = [
  'Usage: jobhunt hook <name>',
  '  form-gate   PreToolUse hook: block long answers typed into a form (form_input, computer typing) that were not recorded with record_humanized',
];

function parseHookInput(raw: string): FormGateInput | undefined {
  const data: unknown = JSON.parse(raw);
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return undefined;
  const { tool_name: toolName, tool_input: toolInput } = data as Record<string, unknown>;
  if (typeof toolName !== 'string') return undefined;
  const input = typeof toolInput === 'object' && toolInput !== null && !Array.isArray(toolInput) ? toolInput : {};
  return { tool_name: toolName, tool_input: input as Record<string, unknown> };
}

/**
 * `jobhunt hook form-gate`: reads the Claude Code PreToolUse hook JSON from stdin. Exit 2 with the reason
 * on stderr blocks the tool call; exit 0 allows it. A hook bug must never block the user's browser, so
 * malformed input or any internal error allows the call and writes a one-line warning.
 */
export async function hookCommand(args: string[], io: CliIo): Promise<number> {
  const [name, ...extra] = args;
  if (name !== 'form-gate' || extra.length > 0) {
    for (const line of USAGE) io.err(line);
    // Not 2: exit 2 from a PreToolUse hook blocks the tool call, and a usage error must never do that.
    return 1;
  }
  try {
    const raw = await io.readStdin();
    const input = parseHookInput(raw);
    if (input === undefined) {
      io.err('jobhunt hook form-gate: ignoring hook input that is not a tool call; allowing.');
      return 0;
    }
    const config = loadConfig(io.env);
    if (!config.requireHumanizer) return 0;
    const decision = decideFormGate(input, config.jobhuntDir);
    if (decision.allow) return 0;
    io.err(decision.message);
    return 2;
  } catch (err) {
    io.err(`jobhunt hook form-gate: ${errorText(err)}; allowing.`);
    return 0;
  }
}
