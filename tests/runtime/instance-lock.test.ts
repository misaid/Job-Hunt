import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../../src/errors.js';
import {
  acquireInstanceLock,
  assertNoRunningMcp,
  readLockHolder,
  requestTakeOver,
  type LockHolder,
} from '../../src/runtime/instance-lock.js';

const DEAD_PID = 2 ** 22 + 12345;
let dir: string;
let child: ChildProcess | null = null;
const lockFile = () => path.join(dir, 'mcp.lock');

function writeLock(h: Partial<LockHolder>): LockHolder {
  const holder: LockHolder = {
    pid: process.pid, startedAt: new Date().toISOString(), lastActivityAt: new Date().toISOString(),
    busy: false, dashboardUrl: null, ...h,
  };
  fs.writeFileSync(lockFile(), JSON.stringify(holder));
  return holder;
}

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-lock-')); });
afterEach(() => {
  if (child && child.exitCode === null) child.kill('SIGKILL');
  child = null;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('instance lock', () => {
  it('acquires in an empty dir and writes the file', () => {
    const r = acquireInstanceLock(dir);
    expect(r.status).toBe('acquired');
    expect(JSON.parse(fs.readFileSync(lockFile(), 'utf8')).pid).toBe(process.pid);
  });

  it('reports held with the holder pid on a second call', () => {
    acquireInstanceLock(dir);
    const r = acquireInstanceLock(dir);
    expect(r.status).toBe('held');
    if (r.status === 'held') expect(r.holder.pid).toBe(process.pid);
  });

  it('clears a lock naming a dead pid', () => {
    writeLock({ pid: DEAD_PID });
    const r = acquireInstanceLock(dir);
    expect(r.status).toBe('acquired');
    expect(readLockHolder(dir)?.pid).toBe(process.pid);
  });

  it('release removes the file, but only if it names this pid', () => {
    const r = acquireInstanceLock(dir);
    if (r.status !== 'acquired') throw new Error('expected acquired');
    r.lock.release();
    expect(fs.existsSync(lockFile())).toBe(false);

    const r2 = acquireInstanceLock(dir);
    if (r2.status !== 'acquired') throw new Error('expected acquired');
    writeLock({ pid: process.pid + 1 });
    r2.lock.release();
    expect(fs.existsSync(lockFile())).toBe(true);
  });

  it('touch advances lastActivityAt; setBusy and setDashboardUrl persist', () => {
    let t = new Date('2026-01-01T00:00:00Z');
    const r = acquireInstanceLock(dir, () => t);
    if (r.status !== 'acquired') throw new Error('expected acquired');
    t = new Date('2026-01-01T00:05:00Z');
    r.lock.touch();
    expect(readLockHolder(dir)?.lastActivityAt).toBe(t.toISOString());
    r.lock.setBusy(true);
    r.lock.setDashboardUrl('http://127.0.0.1:1234');
    const h = readLockHolder(dir);
    expect(h?.busy).toBe(true);
    expect(h?.dashboardUrl).toBe('http://127.0.0.1:1234');
  });

  it('readLockHolder returns null and deletes a stale file', () => {
    writeLock({ pid: DEAD_PID });
    expect(readLockHolder(dir)).toBeNull();
    expect(fs.existsSync(lockFile())).toBe(false);
  });

  it('assertNoRunningMcp throws MCP_RUNNING naming the pid, passes when free', () => {
    expect(() => assertNoRunningMcp(dir)).not.toThrow();
    writeLock({});
    try {
      assertNoRunningMcp(dir);
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      expect((e as AppError).code).toBe('MCP_RUNNING');
      expect((e as AppError).message).toContain(String(process.pid));
    }
  });
});

describe('requestTakeOver', () => {
  it('refuses when busy without signaling', async () => {
    let signaled = false;
    const holder = writeLock({ busy: true });
    const r = await requestTakeOver(dir, holder, { signal: () => { signaled = true; } });
    expect(r).toBe('refused_busy');
    expect(signaled).toBe(false);
  });

  it('takes over a real child that exits on SIGTERM', async () => {
    child = spawn(process.execPath, [path.resolve('tests/fixtures/lock-holder.mjs'), dir], { stdio: 'ignore' });
    const deadline = Date.now() + 5000;
    while (!fs.existsSync(lockFile()) || !readLockHolder(dir)) {
      if (Date.now() > deadline) throw new Error('child never wrote lock');
      await new Promise((r) => setTimeout(r, 25));
    }
    const holder = readLockHolder(dir)!;
    expect(holder.pid).toBe(child.pid);
    expect(await requestTakeOver(dir, holder, { timeoutMs: 5000 })).toBe('taken_over');
    expect(fs.existsSync(lockFile())).toBe(false);
  });

  it('times out when the holder ignores the signal', async () => {
    const holder = writeLock({});
    const r = await requestTakeOver(dir, holder, { timeoutMs: 300, signal: () => {} });
    expect(r).toBe('timed_out');
  });
});
