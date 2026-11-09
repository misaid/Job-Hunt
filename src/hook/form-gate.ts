import { isHumanized } from '../humanize/ledger.js';

// Import rule: this module is in the CLI import graph (`jobhunt hook form-gate`), so it may reach only
// src/humanize/ledger.ts. Never node:sqlite.

/** The form-filling tool of Claude in Chrome. */
export const FORM_INPUT_TOOL = 'mcp__claude-in-chrome__form_input';

/** The coordinate tool; only its `type` action enters text, and only that action is gated. */
export const COMPUTER_TOOL = 'mcp__claude-in-chrome__computer';

/** The `matcher` in hooks/hooks.json: Claude Code tests it as a regex against the tool name. */
export const FORM_GATE_MATCHER = 'mcp__claude-in-chrome__(form_input|computer)';

/** A form value with at least this many whitespace-separated words counts as an open-ended answer. */
export const LONG_TEXT_WORDS = 20;

export const FORM_GATE_MESSAGE =
  `This answer is ${LONG_TEXT_WORDS}+ words and has not been through humanizer. Run the full humanizer skill on all open-ended answers for this job together, call \`record_humanized\` once, then fill it in. If the user told you to skip humanizer, call \`record_humanized\` with skippedByUser.`;

export interface FormGateInput {
  tool_name: string;
  tool_input: Record<string, unknown>;
}

export type FormGateDecision = { allow: true } | { allow: false; message: string };

function wordCount(text: string): number {
  const trimmed = text.trim();
  return trimmed === '' ? 0 : trimmed.split(/\s+/).length;
}

/**
 * Every string a call will type. The form_input schema could not be read when this was written, so instead
 * of trusting one field name (the tool takes `ref`, `value` and `tabId`), every string value is checked: a
 * short ref cannot hide a long answer, and a long recorded string cannot hide a second unrecorded one.
 * Numbers, booleans and other non-strings are not checked.
 */
function stringValues(toolInput: Record<string, unknown>): string[] {
  return Object.values(toolInput).filter((value): value is string => typeof value === 'string');
}

/** The strings to check for this call, or none when the call types nothing. */
function typedStrings(input: FormGateInput): string[] {
  const toolInput = input.tool_input;
  if (typeof toolInput !== 'object' || toolInput === null) return [];
  if (input.tool_name === FORM_INPUT_TOOL) return stringValues(toolInput);
  if (input.tool_name === COMPUTER_TOOL && toolInput.action === 'type') {
    return typeof toolInput.text === 'string' ? [toolInput.text] : [];
  }
  return [];
}

/** Block a long free-text answer typed into a form unless it was recorded with `record_humanized`. */
export function decideFormGate(input: FormGateInput, jobhuntDir: string): FormGateDecision {
  for (const text of typedStrings(input)) {
    if (wordCount(text) < LONG_TEXT_WORDS) continue;
    if (!isHumanized(jobhuntDir, text)) return { allow: false, message: FORM_GATE_MESSAGE };
  }
  return { allow: true };
}
