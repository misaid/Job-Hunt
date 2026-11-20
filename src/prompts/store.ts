import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../errors.js';
import { MAX_PROMPT_CHARS, PROMPT_IDS, PROMPTS, type PromptId } from './defaults.js';

/** The text in force for every editable prompt: the owner's edit, or the default. */
export type PromptTexts = Record<PromptId, string>;

const FILE = 'prompts.json';
const fileOf = (dataDir: string): string => path.join(dataDir, FILE);

export function isPromptId(value: string): value is PromptId {
  return (PROMPT_IDS as readonly string[]).includes(value);
}

type Overrides = Partial<Record<PromptId, string>>;
/** Parsed overrides per data dir, valid while the file's identity (size, mtime, inode) is unchanged. */
const cache = new Map<string, { key: string; overrides: Overrides }>();

/** The valid entries of the file. A missing, unreadable or malformed file reads as no overrides; it never throws. */
function readOverrides(dataDir: string): Overrides {
  const file = fileOf(dataDir);
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return {};
    const key = `${stat.size}:${stat.mtimeMs}:${stat.ino}`;
    const hit = cache.get(dataDir);
    if (hit?.key === key) return hit.overrides;
    const overrides: Overrides = {};
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    const prompts = parsed !== null && typeof parsed === 'object' ? (parsed as { prompts?: unknown }).prompts : undefined;
    if (prompts !== null && typeof prompts === 'object') {
      for (const id of PROMPT_IDS) {
        const value = (prompts as Record<string, unknown>)[id];
        if (typeof value === 'string' && value.trim() !== '' && value.length <= MAX_PROMPT_CHARS) overrides[id] = value.trim();
      }
    }
    cache.set(dataDir, { key, overrides });
    return overrides;
  } catch {
    cache.delete(dataDir);
    return {};
  }
}

export function loadPrompts(dataDir: string): PromptTexts {
  const overrides = readOverrides(dataDir);
  return Object.fromEntries(PROMPT_IDS.map((id) => [id, overrides[id] ?? PROMPTS[id].defaultText])) as PromptTexts;
}

export function loadCustomized(dataDir: string): ReadonlySet<PromptId> {
  const overrides = readOverrides(dataDir);
  return new Set(PROMPT_IDS.filter((id) => overrides[id] !== undefined));
}

function writeOverrides(dataDir: string, overrides: Overrides): void {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = fileOf(dataDir);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ version: 1, prompts: overrides }, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
  cache.delete(dataDir);
}

/** Saves an edit. Text equal to the default is a reset. Throws INVALID_INPUT for blank or over-long text. */
export function savePrompt(dataDir: string, id: PromptId, text: string): { customized: boolean; text: string } {
  const trimmed = text.trim();
  if (trimmed === '') throw new AppError('INVALID_INPUT', 'a prompt cannot be empty', 'Write some text, or use Reset to default.');
  if (trimmed.length > MAX_PROMPT_CHARS) throw new AppError('INVALID_INPUT', `a prompt can be at most ${MAX_PROMPT_CHARS} characters, this one is ${trimmed.length}`, `Shorten it to ${MAX_PROMPT_CHARS} characters or fewer.`);
  if (trimmed === PROMPTS[id].defaultText) {
    resetPrompt(dataDir, id);
    return { customized: false, text: trimmed };
  }
  writeOverrides(dataDir, { ...readOverrides(dataDir), [id]: trimmed });
  return { customized: true, text: trimmed };
}

/** Back to the default. A prompt that was never customized stays as it is. */
export function resetPrompt(dataDir: string, id: PromptId): void {
  const overrides = readOverrides(dataDir);
  if (overrides[id] === undefined) return;
  const { [id]: _removed, ...rest } = overrides;
  writeOverrides(dataDir, rest);
}

/** Every prompt at its default. For callers that were given no texts. */
export function defaultPromptTexts(): PromptTexts {
  return Object.fromEntries(PROMPT_IDS.map((id) => [id, PROMPTS[id].defaultText])) as PromptTexts;
}
