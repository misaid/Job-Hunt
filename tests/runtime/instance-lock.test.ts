import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

describe('lock races', () => {
  it('does not delete or steal a corrupt lock file younger than the grace window', () => {
    fs.writeFileSync(lockFile(), '{"pid":');
    expect(readLockHolder(dir)).toBeNull();
    expect(fs.existsSync(lockFile())).toBe(true);
    expect(acquireInstanceLock(dir).status).toBe('starting');
    expect(fs.readFileSync(lockFile(), 'utf8')).toBe('{"pid":');
  });

  it('clears a corrupt lock file once it is older than the grace window', () => {
    fs.writeFileSync(lockFile(), '{"pid":');
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(lockFile(), old, old);
    expect(acquireInstanceLock(dir).status).toBe('acquired');
  });

  it('does not delete a live lock that replaced the stale one after this starter decided', () => {
    writeLock({ pid: DEAD_PID });
    const realRename = fs.renameSync.bind(fs);
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (String(to).includes('.stale.')) {
        // Another starter wins between our stale decision and our removal.
        fs.rmSync(lockFile());
        writeLock({ pid: process.pid });
        spy.mockRestore();
      }
      return realRename(from, to);
    });
    try {
      readLockHolder(dir);
    } finally {
      spy.mockRestore();
    }
    expect(JSON.parse(fs.readFileSync(lockFile(), 'utf8')).pid).toBe(process.pid);
    expect(fs.readdirSync(dir).filter((f) => f.includes('.stale.'))).toEqual([]);
  });
});

describe('invalid pids', () => {
  for (const pid of [0, -1, 1]) {
    it(`treats a lock naming pid ${pid} as corrupt and never signals it`, async () => {
      const signals: number[] = [];
      writeLock({ pid });
      expect(acquireInstanceLock(dir).status).toBe('starting');
      expect(readLockHolder(dir)).toBeNull();
      const holder = { pid, startedAt: '', lastActivityAt: '', busy: false, dashboardUrl: null };
      expect(await requestTakeOver(dir, holder, { signal: (p) => { signals.push(p); } })).toBe('refused_busy');
      expect(signals).toEqual([]);
      const old = new Date(Date.now() - 60_000);
      fs.utimesSync(lockFile(), old, old);
      expect(acquireInstanceLock(dir).status).toBe('acquired');
    });
  }
});

describe('requestTakeOver', () => {
  it('does not signal when the file names a different pid than the holder', async () => {
    const signals: number[] = [];
    writeLock({ pid: process.pid });
    const holder = { pid: process.ppid, startedAt: '', lastActivityAt: '', busy: false, dashboardUrl: null };
    const r = await requestTakeOver(dir, holder, { signal: (p) => { signals.push(p); } });
    expect(r).toBe('refused_busy');
    expect(signals).toEqual([]);
  });

  it('refuses when the lock file says busy even though the snapshot says idle', async () => {
    let signaled = false;
    const snapshot = writeLock({ busy: false });
    writeLock({ busy: true });
    const r = await requestTakeOver(dir, snapshot, { signal: () => { signaled = true; } });
    expect(r).toBe('refused_busy');
    expect(signaled).toBe(false);
  });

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
    const childWroteLock = () => {
      try { return JSON.parse(fs.readFileSync(lockFile(), 'utf8')).pid === child?.pid; } catch { return false; }
    };
    while (!childWroteLock()) {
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

describe('lock file permissions', () => {
  it.skipIf(process.platform === 'win32')('is private to the owner', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'perm-'));
    const dataDir = path.join(base, 'fresh');
    const { acquireInstanceLock } = await import('../../src/runtime/instance-lock.js');
    const res = acquireInstanceLock(dataDir);
    if (res.status !== 'acquired') throw new Error('lock');
    res.lock.setDashboardUrl('http://127.0.0.1:1/?t=x');
    expect(fs.statSync(path.join(dataDir, 'mcp.lock')).mode & 0o777).toBe(0o600);
    expect(fs.statSync(dataDir).mode & 0o777).toBe(0o700);
    res.lock.release();
    fs.rmSync(base, { recursive: true, force: true });
  });
});

describe('pid reuse', () => {
  it('records the holder\'s process start time in the lock', async () => {
    const { processStartTime } = await import('../../src/runtime/process-identity.js');
    const res = acquireInstanceLock(dir);
    expect(res.status).toBe('acquired');
    const written = JSON.parse(fs.readFileSync(lockFile(), 'utf8')) as LockHolder;
    expect(processStartTime(process.pid)).not.toBeNull();
    expect(written.procStart).toBe(processStartTime(process.pid));
    if (res.status === 'acquired') res.lock.release();
  });

  it('reads a live pid with a different start time as a stale lock, and clears it', () => {
    // process.pid is certainly alive; the recorded start time says it was some earlier process.
    writeLock({ pid: process.pid, procStart: 'linux:1' });
    expect(readLockHolder(dir)).toBeNull();
    expect(fs.existsSync(lockFile())).toBe(false);
  });

  it('still treats a matching start time, and a lock with none recorded, as live', async () => {
    const { processStartTime } = await import('../../src/runtime/process-identity.js');
    writeLock({ pid: process.pid, procStart: processStartTime(process.pid) as string });
    expect(readLockHolder(dir)?.pid).toBe(process.pid);
    writeLock({ pid: process.pid });
    expect(readLockHolder(dir)?.pid).toBe(process.pid);
  });

  it('take_over never signals a process that only reuses the holder\'s pid', async () => {
    const signals: number[] = [];
    const holder = writeLock({ pid: process.pid, procStart: 'linux:1' });
    const r = await requestTakeOver(dir, holder, { signal: (p) => { signals.push(p); } });
    expect(r).toBe('taken_over');
    expect(signals).toEqual([]);
  });

  it('a new instance can acquire over a reused-pid lock', () => {
    writeLock({ pid: process.pid, procStart: 'linux:1' });
    const res = acquireInstanceLock(dir);
    expect(res.status).toBe('acquired');
    if (res.status === 'acquired') res.lock.release();
  });
});
