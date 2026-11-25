import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { appendAudit } from '../../src/http/audit.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('appendAudit', () => {
  it('records the in-process agent as a client', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-'));
    dirs.push(dir);
    appendAudit(dir, { at: 't', client: 'agent', method: 'tools/call', tool: 'get_job', outcome: 'ok' });
    const line = JSON.parse(fs.readFileSync(path.join(dir, 'audit.log'), 'utf8').trim());
    expect(line.client).toBe('agent');
  });
});
