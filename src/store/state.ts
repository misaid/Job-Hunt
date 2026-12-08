import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../errors.js';
import { CURRENT_STATE_VERSION, defaultState, migrateState } from './migrate.js';
import type { ApplyApplication, ApplyDraftRequest, ApplyProfile } from '../apply/types.js';
import type {
  Approval, Campaign, CandidateProfile, DraftContextSnapshot, Interaction, Job, MediaRecord, Notification, Person,
  ScheduledTask, Settings, Target, TaskRun, Variant,
} from '../types.js';

export { defaultState } from './migrate.js';

export interface StateDoc {
  version: 4;
  profile: CandidateProfile | null;
  campaigns: Campaign[];
  jobs: Job[];
  people: Person[];
  targets: Target[];
  interactions: Interaction[];
  approvals: Approval[];
  variants: Variant[];
  media: MediaRecord[];
  scheduledTasks: ScheduledTask[];
  taskRuns: TaskRun[];
  notifications: Notification[];
  draftContexts: DraftContextSnapshot[];
  applyProfiles: ApplyProfile[];
  applyApplications: ApplyApplication[];
  applyDraftRequests: ApplyDraftRequest[];
  settings: Settings;
}

/** A lock older than this, held by a pid that no longer exists, is broken. */
const LOCK_STALE_MS = 5_000;
/** How long a writer waits for another process to finish its mutation. */
const LOCK_WAIT_MS = 10_000;
const LOCK_RETRY_MS = 10;
/** Hourly snapshots to keep (two days). */
const SNAPSHOTS_KEPT = 48;

/** Synchronous sleep: the store API is synchronous, and mutations are short. */
function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * The JSON document behind the store.
 *
 * Several MCP server processes can point at the same file (a desktop client
 * restarting a session, a terminal client, a leftover process). Writing a whole
 * cached document back is therefore a lost-update hazard: a process that loaded
 * state before another process accepted a connection would erase that
 * acceptance on its next invite. `update` serialises read-modify-write with a
 * sibling lock file and always starts from the file on disk.
 */
export interface StateStore {
  doc(): StateDoc;
  update<T>(fn: (doc: StateDoc) => T): T;
  persist(): void;
  backup(label: string): string | null;
}

export class StateFile implements StateStore {
  private cached: StateDoc | null = null;
  private stamp: string | null = null;
  private loaded = false;
  private inMutation = false;

  constructor(private readonly filePath: string) {}

  doc(): StateDoc {
    if (this.inMutation && this.cached) return this.cached;

    const stamp = this.stampNow();
    if (!this.loaded || stamp !== this.stamp) {
      this.cached = this.read();
      this.stamp = stamp;
      this.loaded = true;
    }
    return this.cached as StateDoc;
  }

  /**
   * Run a mutation against a freshly loaded document while holding the lock,
   * then persist atomically. The callback may read through `doc()` as usual.
   */
  update<T>(fn: (doc: StateDoc) => T): T {
    if (this.inMutation && this.cached) return fn(this.cached);

    fs.mkdirSync(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    // Pre-mutation backup for durability
    const bakPre = `${this.filePath}.bak-pre`;
    try {
      fs.copyFileSync(this.filePath, bakPre);
      fs.chmodSync(bakPre, 0o600);
    } catch {
      // Best-effort: proceed if backup fails
    }
    const release = this.acquireLock();
    try {
      this.cached = this.read();
      this.stamp = this.stampNow();
      this.loaded = true;
      this.inMutation = true;
      try {
        const result = fn(this.cached);
        this.write(this.cached);
        this.rotateBackups();
        this.takeHourlySnapshot();
        this.stamp = this.stampNow();
        return result;
      } catch (err) {
        // The on-disk document is still the truth; discard the partial mutation.
        this.loaded = false;
        throw err;
      } finally {
        this.inMutation = false;
      }
    } finally {
      release();
    }
  }

  /** Persist the current document. Used by tests and by update's write path. */
  persist(): void {
    const doc = this.inMutation && this.cached ? this.cached : this.doc();
    this.write(doc);
    this.stamp = this.stampNow();
    this.loaded = true;
  }

  private write(doc: StateDoc): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    const tmp = `${this.filePath}.tmp`;
    // Flush the bytes to disk before the rename makes them the state: a power cut after a rename of
    // unflushed data can leave a zero-length or partial file where the only copy used to be.
    const fd = fs.openSync(tmp, 'w', 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(doc, null, 2));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, this.filePath);
    this.syncDirectory();
  }

  /** Make the rename itself durable. Best effort: not every platform can open a directory. */
  private syncDirectory(): void {
    let dirFd: number | undefined;
    try {
      dirFd = fs.openSync(path.dirname(this.filePath), 'r');
      fs.fsyncSync(dirFd);
    } catch {
      // unsupported (Windows) or not permitted
    } finally {
      if (dirFd !== undefined) { try { fs.closeSync(dirFd); } catch { /* ignore */ } }
    }
  }

  private rotateBackups(): void {
    const maxBackups = 5;
    const backups: string[] = [];
    for (let i = 1; i <= maxBackups; i++) {
      const pathName = `${this.filePath}.bak-${i}`;
      try {
        fs.accessSync(pathName);
        backups.push(pathName);
      } catch {
        // missing
      }
    }
    // Remove oldest (highest number) if over limit
    if (backups.length >= maxBackups) {
      backups.sort();
      const oldest = backups[backups.length - 1]!;
      try { fs.unlinkSync(oldest); } catch { /* ignore */ }
    }
    // Rotate: .bak-1 -> .bak-2, etc.
    for (let i = backups.length - 1; i >= 1; i--) {
      try {
        fs.renameSync(backups[i - 1]!, backups[i]!);
      } catch {
        // ignore rotation errors
      }
    }
    // Move current .bak-pre to .bak-1
    const pre = `${this.filePath}.bak-pre`;
    try {
      fs.renameSync(pre, `${this.filePath}.bak-1`);
    } catch {
      // ignore
    }
  }

  /**
   * The numbered backups above only reach back a few writes, which can be a few seconds in a busy
   * session. An hourly snapshot (the state as it was before the first write of that hour) gives a
   * restore point from earlier in the day or last week. Pruned to the newest SNAPSHOTS_KEPT.
   */
  private takeHourlySnapshot(): void {
    try {
      const bucket = new Date().toISOString().slice(0, 13).replace(/[-:]/g, '');
      const snap = `${this.filePath}.snap-${bucket}`;
      const source = `${this.filePath}.bak-1`;
      if (!fs.existsSync(snap) && fs.existsSync(source)) {
        fs.copyFileSync(source, snap);
        fs.chmodSync(snap, 0o600);
      }
      const dir = path.dirname(this.filePath);
      const prefix = `${path.basename(this.filePath)}.snap-`;
      const snaps = fs.readdirSync(dir).filter((name) => name.startsWith(prefix)).sort();
      for (const old of snaps.slice(0, Math.max(0, snaps.length - SNAPSHOTS_KEPT))) {
        try { fs.unlinkSync(path.join(dir, old)); } catch { /* ignore */ }
      }
    } catch {
      // A snapshot is a convenience; never let it fail a write that already succeeded.
    }
  }

  private read(): StateDoc {
    if (!fs.existsSync(this.filePath)) return defaultState();
    const raw = fs.readFileSync(this.filePath, 'utf8');
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new AppError(
        'INVALID_INPUT',
        `State file at ${this.filePath} is not valid JSON for this server.`,
        `Inspect or move ${this.filePath} aside, then retry. The file has been left untouched.`,
        { statePath: this.filePath },
      );
    }
    const version = (parsed as { version?: unknown } | null)?.version ?? 1;
    // Keep the pre-migration document once per version. If a later write is wrong, the
    // original is still recoverable without git or a manual copy.
    if (typeof version === 'number' && Number.isInteger(version) && version >= 1 && version < CURRENT_STATE_VERSION) {
      const backup = `${this.filePath}.v${version}.bak`;
      if (!fs.existsSync(backup)) {
        try { fs.copyFileSync(this.filePath, backup); fs.chmodSync(backup, 0o600); } catch { /* best effort */ }
      }
    }
    return migrateState(parsed);
  }

  /** Copy the current file beside itself. Returns the path, or null when no file exists. */
  backup(label: string): string | null {
    if (!fs.existsSync(this.filePath)) return null;
    const target = `${this.filePath}.${label}`;
    fs.copyFileSync(this.filePath, target);
    fs.chmodSync(target, 0o600);
    return target;
  }

  private stampNow(): string | null {
    try {
      const stat = fs.statSync(this.filePath);
      return `${stat.mtimeMs}:${stat.size}`;
    } catch {
      return null;
    }
  }

  private acquireLock(): () => void {
    return acquireFileLock(`${this.filePath}.lock`, this.filePath);
  }
}

/**
 * Take the sibling lock file `lockPath` (exclusive create, `pid token`), waiting up to LOCK_WAIT_MS and
 * breaking a lock whose holder died. Returns the release function. `guarded` names the file the
 * lock protects, for the error message.
 */
export function acquireFileLock(lockPath: string, guarded: string): () => void {
  const token = randomUUID();
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      const fd = fs.openSync(lockPath, 'wx', 0o600);
      fs.writeFileSync(fd, `${process.pid} ${token}`);
      fs.closeSync(fd);
      return () => releaseFileLock(lockPath, token);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      if (breakDeadLock(lockPath)) continue;
      if (Date.now() >= deadline) {
        throw new AppError(
          'STATE_BUSY',
          `Another process is still writing ${guarded}.`,
          'Close duplicate jobhunt servers (or wait a moment) and retry. No data was changed.',
          { statePath: guarded, lockPath },
        );
      }
      sleepSync(LOCK_RETRY_MS);
    }
  }
}

function breakDeadLock(lockPath: string): boolean {
  try {
    const stat = fs.statSync(lockPath);
    if (Date.now() - stat.mtimeMs < LOCK_STALE_MS) return false;
    const [rawPid] = fs.readFileSync(lockPath, 'utf8').split(' ');
    const pid = Number(rawPid);
    if (Number.isInteger(pid) && pid > 0 && processAlive(pid)) return false;
    fs.unlinkSync(lockPath);
    return true;
  } catch {
    return false;
  }
}

function releaseFileLock(lockPath: string, token: string): void {
  try {
    if (!fs.readFileSync(lockPath, 'utf8').endsWith(token)) return;
    fs.unlinkSync(lockPath);
  } catch {
    // Already gone: a stale-lock sweep or a crash cleanup won the race.
  }
}
