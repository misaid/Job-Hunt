import fs from 'node:fs';
import path from 'node:path';
import type { ClientName } from './clients.js';
import { errorText } from '../util.js';

export interface AuditEntry {
  at: string;
  /** `agent` is the in-process dashboard chat agent, which has no bearer token. */
  client: ClientName | 'agent';
  method: string;
  tool?: string;
  outcome: 'ok' | 'error';
}

/** Appends one JSON line to <dataDir>/audit.log (0600, dir 0700). Never throws: auditing must not break a request. */
export function appendAudit(dataDir: string, entry: AuditEntry): void {
  try {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const file = path.join(dataDir, 'audit.log');
    fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    fs.chmodSync(file, 0o600);
  } catch (err) {
    console.error(`audit log write failed: ${errorText(err)}`);
  }
}
