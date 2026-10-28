import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { announceStandby, startStandbyWatch, withdrawStandby } from '../../src/runtime/standby-watch.js';
import { markTakeOverHandedOver, readTakeOverRequest, writeTakeOverRequest, type LockHolder } from '../../src/runtime/instance-lock.js';

let dir: string;
const reqFile = () => path.join(dir, 'takeover-request.json');
const other: LockHolder = { pid: 4242, startedAt: '', lastActivityAt: '', busy: false, dashboardUrl: null };
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'standby-')); vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('announceStandby / withdrawStandby', () => {
  it('writes this process request at startup and clears only its own', () => {
    expect(announceStandby(dir)).toBe(true);
    expect(readTakeOverRequest(dir)?.requesterPid).toBe(process.pid);
    withdrawStandby(dir, process.pid + 1); // someone else's pid: leave it
    expect(fs.existsSync(reqFile())).toBe(true);
    withdrawStandby(dir);
    expect(fs.existsSync(reqFile())).toBe(false);
  });
});

describe('hand-over marking', () => {
  it('sets handedOver, keeps the request and its privacy', () => {
    announceStandby(dir);
    expect(markTakeOverHandedOver(dir)).toBe(true);
    const req = readTakeOverRequest(dir);
    expect(req).toMatchObject({ requesterPid: process.pid, handedOver: true });
    expect(typeof req?.handedOverAt).toBe('string');
    expect(fs.statSync(reqFile()).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(dir)).toEqual(['takeover-request.json']);
  });
  it('is false with no request', () => { expect(markTakeOverHandedOver(dir)).toBe(false); });
});

describe('standby watch', () => {
  const watch = (over: Partial<Parameters<typeof startStandbyWatch>[0]> = {}) => {
    const activate = vi.fn(async () => undefined);
    const onKept = vi.fn();
    const opts = { dataDir: dir, isStandby: () => true, readHolder: () => null, activate, onKept, intervalMs: 1000, ...over };
    return { activate: opts.activate, onKept: opts.onKept, stop: startStandbyWatch(opts) };
  };

  it('does not activate before the owner hands over', async () => {
    announceStandby(dir);
    const w = watch();
    await vi.advanceTimersByTimeAsync(3500);
    expect(w.activate).not.toHaveBeenCalled();
    w.stop();
  });

  it('activates exactly once when handed over and the lock is free', async () => {
    announceStandby(dir);
    markTakeOverHandedOver(dir);
    const w = watch({ activate: vi.fn(async () => { fs.rmSync(reqFile(), { force: true }); }) });
    await vi.advanceTimersByTimeAsync(5000);
    expect(w.activate).toHaveBeenCalledTimes(1);
  });

  it('stays on standby while another pid holds the lock', async () => {
    announceStandby(dir);
    markTakeOverHandedOver(dir);
    const w = watch({ readHolder: () => other });
    await vi.advanceTimersByTimeAsync(4000);
    expect(w.activate).not.toHaveBeenCalled();
    w.stop();
  });

  it('stops and reports kept when the request is cleared (Keep this one)', async () => {
    announceStandby(dir);
    const w = watch();
    fs.rmSync(reqFile());
    await vi.advanceTimersByTimeAsync(1500);
    expect(w.onKept).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(w.onKept).toHaveBeenCalledTimes(1);
    expect(w.activate).not.toHaveBeenCalled();
  });

  it('stops once no longer on standby', async () => {
    announceStandby(dir);
    markTakeOverHandedOver(dir);
    let standby = true;
    const w = watch({ isStandby: () => standby });
    standby = false;
    await vi.advanceTimersByTimeAsync(3000);
    expect(w.activate).not.toHaveBeenCalled();
  });

  it('ignores a handed-over request that belongs to another requester', async () => {
    writeTakeOverRequest(dir, { requesterPid: process.ppid });
    markTakeOverHandedOver(dir);
    const w = watch();
    await vi.advanceTimersByTimeAsync(3000);
    expect(w.activate).not.toHaveBeenCalled();
    w.stop();
  });
});
