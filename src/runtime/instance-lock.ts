import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../errors.js';

export interface LockHolder {
  pid: number;
  startedAt: string;
  lastActivityAt: string;
  busy: boolean;
  dashboardUrl: string | null;
}

export interface InstanceLock {
  touch(): void;
  setBusy(busy: boolean): void;
  setDashboardUrl(url: string | null): void;
  release(): void;
}

export type LockResult =
  | { status: 'acquired'; lock: InstanceLock }
  | { status: 'held'; holder: LockHolder };

const LOCK_FILE = 'mcp.lock';
const POLL_MS = 100;
const DEFAULT_TAKEOVER_TIMEOUT_MS = 10_000;

function lockPath(dataDir: string): string {
  return path.join(dataDir, LOCK_FILE);
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

function parseHolder(raw: string): LockHolder | null {
  try {
    const v = JSON.parse(raw) as Partial<LockHolder>;
    if (typeof v.pid !== 'number' || !Number.isInteger(v.pid)) return null;
    return {
      pid: v.pid,
      startedAt: typeof v.startedAt === 'string' ? v.startedAt : '',
      lastActivityAt: typeof v.lastActivityAt === 'string' ? v.lastActivityAt : '',
      busy: v.busy === true,
      dashboardUrl: typeof v.dashboardUrl === 'string' ? v.dashboardUrl : null,
    };
  } catch {
    return null;
  }
}

function readRaw(file: string): LockHolder | null {
  try {
    return parseHolder(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function removeIfExists(file: string): void {
  try {
    fs.unlinkSync(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
}

/** Atomic-enough replace of a small JSON file: write a temp file, then rename. */
function writeAtomic(file: string, holder: LockHolder): void {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(holder));
  fs.renameSync(tmp, file);
}

/** Returns the live holder, or null after clearing a stale/unreadable lock. */
export function readLockHolder(dataDir: string): LockHolder | null {
  const file = lockPath(dataDir);
  if (!fs.existsSync(file)) return null;
  const holder = readRaw(file);
  if (holder && processAlive(holder.pid)) return holder;
  // A file that vanished or is mid-write by a live starter is not ours to delete.
  if (!holder && !fs.existsSync(file)) return null;
  removeIfExists(file);
  return null;
}

export function acquireInstanceLock(dataDir: string, now: () => Date = () => new Date()): LockResult {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = lockPath(dataDir);
  const stamp = now().toISOString();
  const state: LockHolder = {
    pid: process.pid, startedAt: stamp, lastActivityAt: stamp, busy: false, dashboardUrl: null,
  };

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      fs.writeFileSync(file, JSON.stringify(state), { flag: 'wx' });
      return { status: 'acquired', lock: makeLock(file, state, now) };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
    const holder = readLockHolder(dataDir);
    if (holder) return { status: 'held', holder };
    // Stale lock was cleared (or vanished): retry the exclusive create.
  }
  const holder = readLockHolder(dataDir);
  if (holder) return { status: 'held', holder };
  throw new AppError('MCP_RUNNING', 'Could not acquire the MCP instance lock.', 'Retry in a moment.');
}

function makeLock(file: string, state: LockHolder, now: () => Date): InstanceLock {
  const save = () => {
    // Never resurrect a lock another process has taken over.
    const current = readRaw(file);
    if (current && current.pid !== process.pid) return;
    writeAtomic(file, state);
  };
  return {
    touch() { state.lastActivityAt = now().toISOString(); save(); },
    setBusy(busy) { state.busy = busy; save(); },
    setDashboardUrl(url) { state.dashboardUrl = url; save(); },
    release() {
      const current = readRaw(file);
      if (current && current.pid === process.pid) removeIfExists(file);
    },
  };
}

export function assertNoRunningMcp(dataDir: string): void {
  const holder = readLockHolder(dataDir);
  if (!holder) return;
  throw new AppError(
    'MCP_RUNNING',
    `The LinkedIn outreach MCP is already running (pid ${holder.pid}).`,
    'Stop that process (or close the Claude session using it) and try again.',
    { pid: holder.pid, dashboardUrl: holder.dashboardUrl },
  );
}

export async function requestTakeOver(
  dataDir: string,
  holder: LockHolder,
  opts: { timeoutMs?: number; signal?: (pid: number) => void } = {},
): Promise<'taken_over' | 'refused_busy' | 'timed_out'> {
  if (holder.busy) return 'refused_busy';
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TAKEOVER_TIMEOUT_MS;
  const signal = opts.signal ?? ((pid: number) => { process.kill(pid, 'SIGTERM'); });
  try {
    signal(holder.pid);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw err;
  }
  const file = lockPath(dataDir);
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (!fs.existsSync(file)) return 'taken_over';
    if (Date.now() >= deadline) return 'timed_out';
    await new Promise((r) => setTimeout(r, Math.min(POLL_MS, Math.max(1, deadline - Date.now()))));
  }
}
