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

export function appendActionLog(file: string, entry: ActionLogEntry): void {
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
