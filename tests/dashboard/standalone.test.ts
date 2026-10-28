import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { standaloneDecision } from '../../src/dashboard/standalone.js';
import { acquireInstanceLock } from '../../src/runtime/instance-lock.js';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('standaloneDecision', () => {
  it('runs when the lock is free', () => {
    expect(standaloneDecision(dir)).toEqual({ run: true });
  });
  it('runs when the lock is stale', () => {
    fs.writeFileSync(path.join(dir, 'mcp.lock'), JSON.stringify({ pid: 2147483646, startedAt: 'x', lastActivityAt: 'x', busy: false, dashboardUrl: 'http://127.0.0.1:1/' }));
    expect(standaloneDecision(dir)).toEqual({ run: true });
  });
  it('does not run and returns the url when a live MCP serves a dashboard', () => {
    const res = acquireInstanceLock(dir);
    if (res.status !== 'acquired') throw new Error('lock');
    res.lock.setDashboardUrl('http://127.0.0.1:8787/?t=abc');
    expect(standaloneDecision(dir)).toEqual({ run: false, url: 'http://127.0.0.1:8787/?t=abc' });
    res.lock.release();
  });
  it('runs read-only when a live MCP has no dashboard url', () => {
    const res = acquireInstanceLock(dir);
    if (res.status !== 'acquired') throw new Error('lock');
    expect(standaloneDecision(dir)).toEqual({ run: true });
    res.lock.release();
  });
});
