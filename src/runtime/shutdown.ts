export interface ShutdownSteps {
  /** Synchronous, first: refuse new tools, dashboard actions and browser work from here on. */
  beginDrain?: () => void;
  /** Wait (bounded) for a running browser action or dashboard send to finish and record its outcome. */
  drain?: () => Promise<void>;
  stopDashboard: () => Promise<void>;
  closeSession: () => Promise<void>;
  releaseLock: () => void;
  exit: (code: number) => void;
  log?: (message: string) => void;
}

/**
 * Idempotent: signals, stdin end, and transport close can all fire; only the first one
 * acts, and every later call returns the same promise, so a second signal never skips the drain.
 * Order: refuse new work, drain, stop the dashboard, close the browser, release the lock, exit.
 * Listeners must call it as `() => shutdown()`: an event argument would be taken as the exit code.
 */
export function createShutdown(steps: ShutdownSteps): (exitCode?: number) => Promise<void> {
  let running: Promise<void> | null = null;
  const log = steps.log ?? ((m: string) => console.error(m));
  // `exitCode` is the first caller's: a startup failure exits 1, every other shutdown 0.
  return (exitCode = 0) => {
    running ??= (async () => {
      try {
        steps.beginDrain?.();
      } catch (err) {
        log(`Shutdown problem refusing new work: ${err instanceof Error ? err.message : 'unknown error'}`);
      }
      for (const [name, step] of [
        ['running browser work', steps.drain ?? (async () => undefined)],
        ['dashboard', steps.stopDashboard],
        ['browser', steps.closeSession],
      ] as const) {
        try {
          await step();
        } catch (err) {
          log(`Shutdown problem closing ${name}: ${err instanceof Error ? err.message : 'unknown error'}`);
        }
      }
      try {
        steps.releaseLock();
      } finally {
        steps.exit(exitCode);
      }
    })();
    return running;
  };
}

export const DRAIN_TIMEOUT_MS = 60_000;

export interface DrainTarget {
  /** The browser mutex: closed so nothing new starts, then watched until idle. */
  mutex: { close(): void; isIdle(): boolean };
  /** Dashboard sends still running (including their bookkeeping after the browser call). */
  sends: () => number;
  /** Background chat runs still saving their final state. */
  chatRuns?: () => number;
}

/**
 * Refuse new browser work, then wait until the mutex is idle, no dashboard send is running, and no
 * background chat run is still finishing, so work finishes and records its outcome before the browser
 * closes. Bounded: after `timeoutMs` it logs to stderr and returns. Returns true when idle was reached.
 */
export async function drainBrowserWork(target: DrainTarget, opts: { timeoutMs?: number; pollMs?: number; log?: (m: string) => void } = {}): Promise<boolean> {
  target.mutex.close();
  const timeoutMs = opts.timeoutMs ?? DRAIN_TIMEOUT_MS;
  const pollMs = opts.pollMs ?? 25;
  const log = opts.log ?? ((m: string) => console.error(m));
  const deadline = Date.now() + timeoutMs;
  while (!(target.mutex.isIdle() && target.sends() === 0 && (target.chatRuns?.() ?? 0) === 0)) {
    if (Date.now() >= deadline) {
      const stuck: string[] = [];
      if (!target.mutex.isIdle() || target.sends() > 0) stuck.push('a browser action');
      if ((target.chatRuns?.() ?? 0) > 0) stuck.push('a chat run');
      log(`Shutdown: ${stuck.join(' and ') || 'work'} was still running after ${Math.ceil(timeoutMs / 1000)}s; closing anyway. Check LinkedIn for a message that may have been sent and run check_replies before sending again.`);
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  return true;
}
