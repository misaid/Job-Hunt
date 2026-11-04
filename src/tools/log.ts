import fs from 'node:fs';
import path from 'node:path';
import type { Config } from '../config.js';

export interface ActionLogEntry {
  at: string;
  tool: string;
  outcome: 'ok' | 'error';
  code?: string;
  personId?: string;
  campaignId?: string;
  approvalId?: string;
  detail?: string;
}

export function actionLogPath(config: Config): string {
  return path.join(config.dataDir, 'logs', 'actions.jsonl');
}

export function rotateLog(file: string): void {
  const maxBytes = 10 * 1024 * 1024;
  const maxFiles = 5;
  if (!fs.existsSync(file)) return;
  const stat = fs.statSync(file);
  if (stat.size < maxBytes) return;
  for (let i = maxFiles - 1; i >= 1; i--) {
    const next = `${file}.${i}`;
    const current = i === 1 ? file : `${file}.${i - 1}`;
    try {
      if (fs.existsSync(current)) fs.renameSync(current, next);
    } catch { /* ignore */ }
  }
  fs.writeFileSync(file, '', { mode: 0o600 });
}

export function appendActionLog(file: string, entry: ActionLogEntry): void {
  rotateLog(file);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
}

/**
 * The log is a diary, not the record: the state file is. A write to it that fails (disk full, a permissions
 * change) must never turn a send that already happened into an error, so callers that follow a send use this.
 * Returns whether the entry was written.
 */
export function appendActionLogSafe(file: string, entry: ActionLogEntry): boolean {
  try {
    appendActionLog(file, entry);
    return true;
  } catch {
    return false;
  }
}

/** Entries oldest first. A line that does not parse (a write torn by a crash) is skipped, not fatal. */
export function readActionLog(file: string): ActionLogEntry[] {
  if (!fs.existsSync(file)) return [];
  const entries: ActionLogEntry[] = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (line.trim().length === 0) continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) entries.push(parsed as ActionLogEntry);
    } catch {
      // a torn or hand-edited line
    }
  }
  return entries;
}
