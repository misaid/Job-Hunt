import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../../errors.js';

/**
 * Connection storage for the dashboard chat agent (OpenRouter). The API key lives alone in
 * `<dataDir>/openrouter-key` (0600 in a 0700 dir) and is only ever returned by readChatKey.
 * Model and limits live in `<dataDir>/chat-config.json`.
 */
export interface ChatConfig {
  model: string | null;
  maxSteps: number;
  maxSpendUsd: number;
}

export const DEFAULT_CHAT_CONFIG: ChatConfig = { model: null, maxSteps: 20, maxSpendUsd: 0.5 };

const MAX_STEPS_RANGE = { min: 1, max: 50 };
const MAX_SPEND_RANGE = { min: 0.01, max: 20 };

function keyPath(dataDir: string): string {
  return path.join(dataDir, 'openrouter-key');
}

function configPath(dataDir: string): string {
  return path.join(dataDir, 'chat-config.json');
}

function invalid(message: string, remedy: string): AppError {
  return new AppError('INVALID_INPUT', message, remedy);
}

/** Write beside the file and rename, so a crash never leaves a half-written file. */
function writeFile(dataDir: string, file: string, content: string): void {
  // chmod only a directory we created; never loosen or tighten an existing one.
  const created = fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  if (created) fs.chmodSync(dataDir, 0o700);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function readChatKey(dataDir: string): string | null {
  try {
    const key = fs.readFileSync(keyPath(dataDir), 'utf8').trim();
    return key === '' ? null : key;
  } catch {
    return null;
  }
}

/** Accepts a pasted key: surrounding whitespace and one pair of quotes are dropped. */
export function writeChatKey(dataDir: string, key: string): void {
  let clean = key.trim();
  const first = clean[0];
  if (clean.length >= 2 && (first === '"' || first === "'") && clean.endsWith(first)) {
    clean = clean.slice(1, -1).trim();
  }
  if (clean === '') {
    throw invalid('The OpenRouter key is empty.', 'Paste the key from openrouter.ai/keys.');
  }
  if (/\s/.test(clean)) {
    throw invalid('The OpenRouter key contains whitespace.', 'Paste the key again as a single token.');
  }
  writeFile(dataDir, keyPath(dataDir), `${clean}\n`);
}

/** A missing or unreadable file gives the defaults; a bad field falls back to its default. */
export function readChatConfig(dataDir: string): ChatConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(configPath(dataDir), 'utf8'));
  } catch {
    return { ...DEFAULT_CHAT_CONFIG };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return { ...DEFAULT_CHAT_CONFIG };
  const raw = parsed as Record<string, unknown>;
  const model = typeof raw.model === 'string' && raw.model.trim() !== '' ? raw.model.trim() : null;
  const steps = raw.maxSteps;
  const spend = raw.maxSpendUsd;
  return {
    model,
    maxSteps:
      typeof steps === 'number' && Number.isInteger(steps) && steps >= MAX_STEPS_RANGE.min && steps <= MAX_STEPS_RANGE.max
        ? steps
        : DEFAULT_CHAT_CONFIG.maxSteps,
    maxSpendUsd:
      typeof spend === 'number' && spend >= MAX_SPEND_RANGE.min && spend <= MAX_SPEND_RANGE.max
        ? spend
        : DEFAULT_CHAT_CONFIG.maxSpendUsd,
  };
}

export function writeChatConfig(dataDir: string, patch: Partial<ChatConfig>): ChatConfig {
  const next = readChatConfig(dataDir);
  if (patch.model !== undefined) {
    if (patch.model !== null && typeof patch.model !== 'string') {
      throw invalid('The model must be a string or null.', 'Pick a model id such as anthropic/claude-sonnet-4.5.');
    }
    next.model = patch.model === null || patch.model.trim() === '' ? null : patch.model.trim();
  }
  if (patch.maxSteps !== undefined) {
    const steps = patch.maxSteps;
    if (!Number.isInteger(steps) || steps < MAX_STEPS_RANGE.min || steps > MAX_STEPS_RANGE.max) {
      throw invalid(
        `maxSteps must be a whole number from ${MAX_STEPS_RANGE.min} to ${MAX_STEPS_RANGE.max}.`,
        `Use a value between ${MAX_STEPS_RANGE.min} and ${MAX_STEPS_RANGE.max}.`,
      );
    }
    next.maxSteps = steps;
  }
  if (patch.maxSpendUsd !== undefined) {
    const spend = patch.maxSpendUsd;
    if (!Number.isFinite(spend) || spend < MAX_SPEND_RANGE.min || spend > MAX_SPEND_RANGE.max) {
      throw invalid(
        `maxSpendUsd must be from ${MAX_SPEND_RANGE.min} to ${MAX_SPEND_RANGE.max}.`,
        `Use a dollar amount between ${MAX_SPEND_RANGE.min} and ${MAX_SPEND_RANGE.max}.`,
      );
    }
    next.maxSpendUsd = spend;
  }
  writeFile(dataDir, configPath(dataDir), `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

/** What the dashboard may see: whether a key is set and its last four characters, never the key. */
export function chatConnection(dataDir: string): {
  connected: boolean;
  last4: string | null;
  model: string | null;
  maxSteps: number;
  maxSpendUsd: number;
} {
  const key = readChatKey(dataDir);
  const config = readChatConfig(dataDir);
  return { connected: key !== null, last4: key === null ? null : key.slice(-4), ...config };
}

/** Replace every occurrence of the key so it can never reach a log, error or stream. */
export function redact(text: string, key: string | null): string {
  if (!key) return text;
  return text.split(key).join('[key]');
}
