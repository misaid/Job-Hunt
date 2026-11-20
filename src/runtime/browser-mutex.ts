import { AsyncLocalStorage } from 'node:async_hooks';
import { DEFAULT_BROWSER_WAIT_MS } from '../config.js';
import { AppError } from '../errors.js';

export interface BrowserMutexOptions {
  /** How long a caller waits for the lock before BROWSER_BUSY. */
  waitMs?: number;
  /** How long a routine (background) caller waits before BROWSER_BUSY. Default 5 minutes. */
  routineWaitMs?: number;
  onBusyChange?: (busy: boolean, label: string | null) => void;
  /**
   * Called once per run that held the lock (not for a reentrant run, and not for one that never
   * acquired it), after the lock is released. A throwing observer never changes the run.
   */
  onRun?: (e: BrowserRunEvent) => void;
}

export interface BrowserRunEvent {
  label: string;
  priority: BrowserPriority;
  /** From the call until the lock was granted. */
  waitedMs: number;
  /** From the grant until the lock was released. */
  heldMs: number;
  outcome: 'ok' | 'error';
}

/** One per held run. Cleared on release, so a continuation that outlives the run (a stray timer, a
 * fire-and-forget promise) finds it inactive and queues like anyone else. */
interface Hold {
  owner: BrowserMutex;
  active: boolean;
}

export type BrowserPriority = 'interactive' | 'routine';

export interface BrowserQueueSnapshot {
  holding: string | null;
  waiting: { label: string; priority: BrowserPriority }[];
}

export interface BrowserRunOptions {
  priority?: BrowserPriority;
  waitMs?: number;
}

/** The counts form shown by mcp_status and the dashboard status strip. */
export function browserQueueCounts(snapshot: BrowserQueueSnapshot): { holding: string | null; waiting: number } {
  return { holding: snapshot.holding, waiting: snapshot.waiting.length };
}

const ambientPriority = new AsyncLocalStorage<BrowserPriority>();

/** Every `mutex.run` started inside `fn` defaults to routine priority (an explicit `opts.priority` still wins). */
export function runAsRoutine<T>(fn: () => Promise<T>): Promise<T> {
  return ambientPriority.run('routine', fn);
}

interface Waiter {
  label: string;
  priority: BrowserPriority;
  grant: () => void;
}

/**
 * One lock for every browser action. Interactive waiters are granted before routine ones (FIFO within each class; a held lock is never preempted), with a per-waiter timeout. Reentrant within one async
 * context: a `run` nested inside a held `run` executes immediately, so a multi-step action can hold
 * the lock while calling a mutex-wrapped browser.
 */
export class BrowserMutex {
  private readonly waitMs: number;
  private readonly routineWaitMs: number;
  private readonly onBusyChange?: (busy: boolean, label: string | null) => void;
  private readonly onRun?: (e: BrowserRunEvent) => void;
  private readonly held = new AsyncLocalStorage<Hold>();
  private readonly queue: Waiter[] = [];
  private currentLabel: string | null = null;
  private closing = false;
  private idleWaiters: (() => void)[] = [];

  constructor(opts: BrowserMutexOptions = {}) {
    this.waitMs = opts.waitMs ?? DEFAULT_BROWSER_WAIT_MS;
    this.routineWaitMs = opts.routineWaitMs ?? 5 * 60_000;
    this.onBusyChange = opts.onBusyChange;
    this.onRun = opts.onRun;
  }

  current(): string | null {
    return this.currentLabel;
  }

  async run<T>(label: string, fn: () => Promise<T>, opts: BrowserRunOptions = {}): Promise<T> {
    const store = this.held.getStore();
    if (store !== undefined && store.owner === this && store.active) return fn();
    if (this.closing) {
      // Raised before the wrapped action runs: nothing reached the browser.
      throw new AppError('SHUTTING_DOWN', `browser closing: ${label} was not started`, 'This MCP is shutting down. Nothing was sent; try again in the new session.');
    }
    const priority = opts.priority ?? ambientPriority.getStore() ?? 'interactive';
    const waitMs = opts.waitMs ?? (priority === 'routine' ? this.routineWaitMs : this.waitMs);
    const requestedAt = Date.now();
    await this.acquire(label, priority, waitMs);
    const grantedAt = Date.now();
    const hold: Hold = { owner: this, active: true };
    let outcome: BrowserRunEvent['outcome'] = 'ok';
    try {
      return await this.held.run(hold, fn);
    } catch (err) {
      outcome = 'error';
      throw err;
    } finally {
      hold.active = false;
      const releasedAt = Date.now();
      this.release();
      this.report({ label, priority, waitedMs: grantedAt - requestedAt, heldMs: releasedAt - grantedAt, outcome });
    }
  }

  private report(event: BrowserRunEvent): void {
    try {
      this.onRun?.(event);
    } catch {
      // An observer must never change the outcome of a browser action.
    }
  }

  /**
   * Shutdown: refuse every new acquisition (reentrant calls inside a held run and callers already
   * queued still run). Idempotent.
   */
  close(): void {
    this.closing = true;
  }

  /** Who holds the browser and who is waiting, in the order the lock will be granted. */
  snapshot(): BrowserQueueSnapshot {
    return { holding: this.currentLabel, waiting: this.grantOrder().map(({ label, priority }) => ({ label, priority })) };
  }

  /** Interactive waiters first, then routine ones; FIFO within each class (the order `release` grants in). */
  private grantOrder(): Waiter[] {
    return [...this.queue.filter((w) => w.priority === 'interactive'), ...this.queue.filter((w) => w.priority === 'routine')];
  }

  /** Nothing holds the lock and nobody is queued for it. */
  isIdle(): boolean {
    return this.currentLabel === null && this.queue.length === 0;
  }

  /** Resolves once nothing holds the lock and nobody is queued for it. */
  whenIdle(): Promise<void> {
    if (this.isIdle()) return Promise.resolve();
    return new Promise<void>((resolve) => { this.idleWaiters.push(resolve); });
  }

  private acquire(label: string, priority: BrowserPriority, waitMs: number): Promise<void> {
    if (this.currentLabel === null) {
      this.take(label);
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const waiter: Waiter = {
        label,
        priority,
        grant: () => {
          clearTimeout(timer);
          this.take(label);
          resolve();
        },
      };
      const startedAt = Date.now();
      const timer = setTimeout(() => {
        // Position in grant order (1 = next to run), taken before this waiter leaves the queue.
        const position = Math.max(1, this.grantOrder().indexOf(waiter) + 1);
        const i = this.queue.indexOf(waiter);
        if (i >= 0) this.queue.splice(i, 1);
        const seconds = Math.round((Date.now() - startedAt) / 1000);
        reject(new AppError(
          'BROWSER_BUSY',
          `browser busy: queued behind "${this.currentLabel ?? 'another action'}" (position ${position}) and waited ${seconds}s`,
          'Wait for the running browser action to finish, then try again.',
        ));
      }, waitMs);
      this.queue.push(waiter);
    });
  }

  private take(label: string): void {
    const wasIdle = this.currentLabel === null;
    this.currentLabel = label;
    if (wasIdle) this.onBusyChange?.(true, label);
  }

  private release(): void {
    const i = this.queue.findIndex((w) => w.priority === 'interactive');
    const next = this.queue.splice(i >= 0 ? i : 0, 1)[0];
    if (next) {
      next.grant();
      return;
    }
    this.currentLabel = null;
    this.onBusyChange?.(false, null);
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const resolve of waiters) resolve();
  }
}
