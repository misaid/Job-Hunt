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

export function readActionLog(file: string): ActionLogEntry[] {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as ActionLogEntry);
}
