import { MAX_PROMPT_CHARS, PROMPT_IDS, PROMPTS, type PromptId } from '../prompts/defaults.js';
import { loadCustomized, loadPrompts } from '../prompts/store.js';
import type { PromptInfo, PromptsPayload } from '../shared/api-contract.js';

/** One prompt as the dashboard shows it: the text in force, the default beside it, and what the code adds. */
export function promptInfo(dataDir: string, id: PromptId): PromptInfo {
  const meta = PROMPTS[id];
  return {
    id, title: meta.title, usedFor: meta.usedFor, defaultText: meta.defaultText, locked: meta.locked,
    text: loadPrompts(dataDir)[id], customized: loadCustomized(dataDir).has(id),
  };
}

export function promptsPayload(dataDir: string): PromptsPayload {
  return { maxChars: MAX_PROMPT_CHARS, prompts: PROMPT_IDS.map((id) => promptInfo(dataDir, id)) };
}
