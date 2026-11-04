import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { actionLogPath, appendActionLog, readActionLog } from '../../src/tools/log.js';

let dir: string;
let file: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  file = path.join(dir, 'logs', 'actions.jsonl');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('action log', () => {
  it('derives the log path from the config data dir', () => {
    expect(actionLogPath({ dataDir: dir } as never)).toBe(path.join(dir, 'logs', 'actions.jsonl'));
  });

  it('creates the logs directory and appends one JSON object per line, private to the user', () => {
    appendActionLog(file, { at: '2026-10-19T12:00:00.000Z', tool: 'send_connection_request', outcome: 'ok', personId: 'per_1' });
    appendActionLog(file, { at: '2026-10-19T12:01:00.000Z', tool: 'send_message', outcome: 'error', code: 'AMBIGUOUS_WRITE' });
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    const entries = readActionLog(file);
    expect(entries).toHaveLength(2);
    expect(entries[0]?.tool).toBe('send_connection_request');
    expect(entries[1]?.code).toBe('AMBIGUOUS_WRITE');
  });

  it('returns an empty list when nothing has been logged yet', () => {
    expect(readActionLog(file)).toEqual([]);
  });
});

describe('action log resilience', () => {
  it('skips a torn or garbage line instead of failing the whole read', () => {
    appendActionLog(file, { at: '2026-10-19T12:00:00.000Z', tool: 'send_message', outcome: 'ok' });
    fs.appendFileSync(file, '{"at":"2026-10-19T12:01:00.000Z","tool":"send_mess\n');
    fs.appendFileSync(file, 'null\n[]\nnot json\n');
    appendActionLog(file, { at: '2026-10-19T12:02:00.000Z', tool: 'send_message', outcome: 'error' });
    expect(readActionLog(file).map((entry) => entry.at)).toEqual(['2026-10-19T12:00:00.000Z', '2026-10-19T12:02:00.000Z']);
  });

  it('appendActionLogSafe reports failure instead of throwing', async () => {
    const { appendActionLogSafe } = await import('../../src/tools/log.js');
    fs.writeFileSync(path.join(dir, 'logs'), 'a file where the logs directory should be');
    expect(appendActionLogSafe(file, { at: 'x', tool: 'send_message', outcome: 'ok' })).toBe(false);
  });
});
