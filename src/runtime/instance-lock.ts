import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../errors.js';
import { processStartTime } from './process-identity.js';

export interface LockHolder {
  pid: number;
  startedAt: string;
  lastActivityAt: string;
  busy: boolean;
  dashboardUrl: string | null;
  /** The holder's process start time (see processStartTime). Absent in locks written by older versions. */
  procStart?: string;
}

export interface InstanceLock {
  touch(): void;
  setBusy(busy: boolean): void;
  setDashboardUrl(url: string | null): void;
  release(): void;
}

export type LockResult =
  | { status: 'acquired'; lock: InstanceLock }
  | { status: 'held'; holder: LockHolder }
  /** A lock file exists but is too young to parse: another instance is mid-start; retry. */
  | { status: 'starting' };

const LOCK_FILE = 'mcp.lock';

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

/**
 * The pid is alive *and* is still the process that took the lock. A pid can be reused after a crash; without
 * this a stale lock would look live and keep a standby waiting on a process that is gone.
 * A lock with no recorded start time (older version) or an unreadable one is trusted as before.
 */
function sameProcess(holder: LockHolder): boolean {
  if (holder.procStart === undefined) return true;
  const current = processStartTime(holder.pid);
  return current === null || current === holder.procStart;
}

function holderAlive(holder: LockHolder): boolean {
  return processAlive(holder.pid) && sameProcess(holder);
}

function parseHolder(raw: string): LockHolder | null {
  try {
    const v = JSON.parse(raw) as Partial<LockHolder>;
    if (typeof v.pid !== 'number' || !Number.isInteger(v.pid) || v.pid <= 1) return null;
    return {
      pid: v.pid,
      startedAt: typeof v.startedAt === 'string' ? v.startedAt : '',
      lastActivityAt: typeof v.lastActivityAt === 'string' ? v.lastActivityAt : '',
      busy: v.busy === true,
      dashboardUrl: typeof v.dashboardUrl === 'string' ? v.dashboardUrl : null,
      ...(typeof v.procStart === 'string' && v.procStart !== '' ? { procStart: v.procStart } : {}),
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
  fs.writeFileSync(tmp, JSON.stringify(holder), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/** An unparsable lock file younger than this is assumed to be mid-write by a live starter. */
const CORRUPT_GRACE_MS = 2_000;

type Inspection =
  | { kind: 'none' }
  | { kind: 'live'; holder: LockHolder }
  | { kind: 'unknown' }
  | { kind: 'stale' };

function inspect(file: string): Inspection {
  let raw: string;
  let mtimeMs: number;
  try {
    raw = fs.readFileSync(file, 'utf8');
    mtimeMs = fs.statSync(file).mtimeMs;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'none' };
    throw err;
  }
  const holder = parseHolder(raw);
  if (holder) return holderAlive(holder) ? { kind: 'live', holder } : { kind: 'stale' };
  return Date.now() - mtimeMs < CORRUPT_GRACE_MS ? { kind: 'unknown' } : { kind: 'stale' };
}

/**
 * Remove a lock we judged stale without racing a starter that already replaced it:
 * move it aside, re-check what we actually moved, and put it back if it is live.
 */
function clearStale(file: string): void {
  const aside = `${file}.stale.${process.pid}.${randomBytes(4).toString('hex')}`;
  try {
    fs.renameSync(file, aside);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw err;
  }
  // Residual window: with three starters, one may create a fresh lock between our rename and the link restore below.
  const moved = inspect(aside);
  if (moved.kind === 'live' || moved.kind === 'unknown') {
    try {
      fs.linkSync(aside, file);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }
  removeIfExists(aside);
}

/** Publish the lock atomically: a fully written temp file is hard-linked into place (EEXIST if held). */
function publishExclusive(file: string, holder: LockHolder): void {
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(holder), { mode: 0o600 });
  try {
    fs.linkSync(tmp, file);
  } finally {
    removeIfExists(tmp);
  }
}

/** Returns the live holder, or null after clearing a stale lock. */
export function readLockHolder(dataDir: string): LockHolder | null {
  const file = lockPath(dataDir);
  const r = inspect(file);
  if (r.kind === 'live') return r.holder;
  if (r.kind === 'stale') clearStale(file);
  return null;
}

export function acquireInstanceLock(dataDir: string, now: () => Date = () => new Date()): LockResult {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = lockPath(dataDir);
  const stamp = now().toISOString();
  const procStart = processStartTime(process.pid);
  const state: LockHolder = {
    pid: process.pid, startedAt: stamp, lastActivityAt: stamp, busy: false, dashboardUrl: null,
    ...(procStart === null ? {} : { procStart }),
  };

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      publishExclusive(file, state);
      return { status: 'acquired', lock: makeLock(file, state, now) };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
    const r = inspect(file);
    if (r.kind === 'live') return { status: 'held', holder: r.holder };
    if (r.kind === 'unknown') {
      return { status: 'starting' };
    }
    if (r.kind === 'stale') clearStale(file);
  }
  throw new AppError('MCP_RUNNING', 'Could not acquire the MCP instance lock.', 'Retry in a moment.');
}

function makeLock(file: string, state: LockHolder, now: () => Date): InstanceLock {
  const save = () => {
    // Never resurrect a lock another process has since acquired.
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
