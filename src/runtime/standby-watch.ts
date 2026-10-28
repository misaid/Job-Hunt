import { clearOwnTakeOverRequest, readTakeOverRequest, writeTakeOverRequest, type LockHolder } from './instance-lock.js';

/** A session that finds the lock held writes its request right away: it is waiting. Best effort. */
export function announceStandby(dataDir: string, pid: number = process.pid): boolean {
  try {
    writeTakeOverRequest(dataDir, { requesterPid: pid });
    return true;
  } catch {
    return false;
  }
}

export function withdrawStandby(dataDir: string, pid: number = process.pid): void {
  try { clearOwnTakeOverRequest(dataDir, pid); } catch { /* best effort */ }
}

export interface StandbyWatchOptions {
  dataDir: string;
  /** Still on standby? The watch stops once this is false. */
  isStandby: () => boolean;
  readHolder: (dataDir: string) => LockHolder | null;
  /** Activate through the same queue take_over uses. Called only when the owner handed over and the lock is free. */
  activate: () => Promise<void>;
  /** The request vanished while we were still waiting: the owner chose "Keep this one". */
  onKept: () => void;
  pid?: number;
  intervalMs?: number;
}

/** Poll while this standby's request exists. Returns stop(). The timer is unref'd. */
export function startStandbyWatch(opts: StandbyWatchOptions): () => void {
  const pid = opts.pid ?? process.pid;
  let stopped = false;
  let ticking = false;
  let timer: NodeJS.Timeout | null = null;
  const stop = (): void => {
    stopped = true;
    if (timer) clearInterval(timer);
    timer = null;
  };
  const tick = async (): Promise<void> => {
    if (stopped || ticking) return;
    ticking = true;
    try {
      if (!opts.isStandby()) { stop(); return; }
      const req = readTakeOverRequest(opts.dataDir);
      if (!req) { stop(); opts.onKept(); return; }
      if (req.requesterPid !== pid || req.handedOver !== true) return;
      // A third session (or the old one, not yet gone) still holds the lock: keep waiting.
      if (opts.readHolder(opts.dataDir)) return;
      await opts.activate();
      if (!opts.isStandby()) stop();
    } catch {
      // activation failed; stay on standby and try again next tick
    } finally {
      ticking = false;
    }
  };
  timer = setInterval(() => { void tick(); }, opts.intervalMs ?? 1_000);
  timer.unref();
  return stop;
}
