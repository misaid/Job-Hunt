import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ensureNoMcp } from '../../src/runtime/script-guard.js';
import { acquireInstanceLock } from '../../src/runtime/instance-lock.js';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('ensureNoMcp', () => {
  it('passes when no MCP holds the lock', () => {
    expect(() => ensureNoMcp({ dataDir: dir })).not.toThrow();
  });
  it('throws MCP_RUNNING when one does', () => {
    const res = acquireInstanceLock(dir);
    if (res.status !== 'acquired') throw new Error('lock');
    expect(() => ensureNoMcp({ dataDir: dir })).toThrowError(expect.objectContaining({ code: 'MCP_RUNNING' }));
    res.lock.release();
  });
});
