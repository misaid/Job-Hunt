import { AppError } from '../errors.js';
import type { Deps } from '../deps.js';
import { recordClaudeCall, runClaudeCli, type ClaudeRunner, type ClaudeUsage } from '../agent/claude-draft.js';
import { humanizeDraft } from '../humanize/pass.js';
import { draftOutreachPrompt } from '../mcp/extras.js';
import type { DraftFn } from './routines.js';
import { errorText } from '../util.js';

const DRAFT_TIMEOUT_MS = 90_000;
const REMEDY = 'Write the draft yourself in the dashboard, or let the next scheduled run try again. Nothing was sent.';

const unavailable = (message: string): AppError => new AppError('DRAFT_UNAVAILABLE', message, REMEDY);

/**
 * The production DraftFn: builds the same context prompt the `draft_outreach` MCP prompt returns and
 * asks the headless, tool-less claude CLI for the text, then runs a second humanizer pass over it. It only returns text; it can send nothing.
 */
export function claudeDraftFn(deps: Deps, runClaude: ClaudeRunner = runClaudeCli): DraftFn {
  return async (personId, stage) => {
    const prompt = await draftOutreachPrompt(deps, { personId, stage }, { forAgent: false });
    const base = prompt.messages[0]?.content.text ?? '';
    if (base === '') throw unavailable('No draft prompt could be built for this person');
    const text = `${base}\n\nReply with the draft message text only: no preamble, no quotes, no markdown.`;
    const target = { dataDir: deps.config.dataDir, purpose: 'scheduled_draft' as const, personId };
    let reported: ClaudeUsage | null | undefined;
    let raw: string;
    try {
      raw = await runClaude(text, { timeoutMs: DRAFT_TIMEOUT_MS, onUsage: (u) => { reported ??= u; } });
      if (reported !== undefined) recordClaudeCall(target, 1, 'ok', reported);
    } catch (err) {
      recordClaudeCall(target, 1, 'error', null);
      if (err instanceof AppError) throw err;
      throw unavailable(`Claude could not draft: ${errorText(err)}`);
    }
    const draft = raw.trim();
    if (draft === '') throw unavailable('Claude returned an empty draft');
    // Second pass with the humanizer rules. A failed pass returns the draft unrecorded, so prepare_* refuses it.
    const settings = deps.store.getSettings();
    const max = stage === 'connection_note' ? settings.noteMaxChars : settings.messageMaxChars;
    return (await humanizeDraft(deps, draft, { personId, max }, runClaude)).text;
  };
}
