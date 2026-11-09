import { isHumanized } from '../humanize/ledger.js';

// Import rule: this module is in the CLI import graph (`jobhunt hook form-gate`), so it may reach only
// src/humanize/ledger.ts. Never node:sqlite.

/** The one tool this hook gates. Also the `matcher` in hooks/hooks.json. */
export const FORM_INPUT_TOOL = 'mcp__claude-in-chrome__form_input';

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
 * The text a form_input call will type. The tool's schema could not be read when this was written, so
 * instead of trusting one field name (the tool takes `ref`, `value` and `tabId`), this takes the longest
 * string among the input values. Refs and tab ids are short, so the answer text wins. Numbers, booleans
 * and other non-strings are not checked.
 */
function longestString(toolInput: Record<string, unknown>): string {
  let best = '';
  for (const value of Object.values(toolInput)) {
    if (typeof value === 'string' && value.length > best.length) best = value;
  }
  return best;
}

/** Block a long free-text answer typed into a form unless it was recorded with `record_humanized`. */
export function decideFormGate(input: FormGateInput, jobhuntDir: string): FormGateDecision {
  if (input.tool_name !== FORM_INPUT_TOOL) return { allow: true };
  const toolInput = input.tool_input;
  if (typeof toolInput !== 'object' || toolInput === null) return { allow: true };
  const text = longestString(toolInput);
  if (wordCount(text) < LONG_TEXT_WORDS) return { allow: true };
  if (isHumanized(jobhuntDir, text)) return { allow: true };
  return { allow: false, message: FORM_GATE_MESSAGE };
}
