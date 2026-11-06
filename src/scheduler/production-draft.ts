import { AppError } from '../errors.js';
import type { Deps } from '../deps.js';
import { runClaudeCli, type ClaudeRunner } from '../agent/claude-draft.js';
import { draftOutreachPrompt } from '../mcp/extras.js';
import type { DraftFn } from './routines.js';

const DRAFT_TIMEOUT_MS = 90_000;
const REMEDY = 'Write the draft yourself in the dashboard, or let the next scheduled run try again. Nothing was sent.';

const unavailable = (message: string): AppError => new AppError('DRAFT_UNAVAILABLE', message, REMEDY);

/**
 * The production DraftFn: builds the same context prompt the `draft_outreach` MCP prompt returns and
 * asks the headless, tool-less claude CLI for the text. It only returns text; it can send nothing.
 */
export function claudeDraftFn(deps: Deps, runClaude: ClaudeRunner = runClaudeCli): DraftFn {
  return async (personId, stage) => {
    const prompt = await draftOutreachPrompt(deps, { personId, stage });
    const base = prompt.messages[0]?.content.text ?? '';
    if (base === '') throw unavailable('No draft prompt could be built for this person');
    const text = `${base}\n\nReply with the draft message text only: no preamble, no quotes, no markdown.`;
    let raw: string;
    try {
      raw = await runClaude(text, { timeoutMs: DRAFT_TIMEOUT_MS });
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw unavailable(`Claude could not draft: ${err instanceof Error ? err.message : String(err)}`);
    }
    const draft = raw.trim();
    if (draft === '') throw unavailable('Claude returned an empty draft');
    return draft;
  };
}
