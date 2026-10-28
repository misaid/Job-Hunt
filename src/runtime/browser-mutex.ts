import { AsyncLocalStorage } from 'node:async_hooks';
import { AppError } from '../errors.js';

export interface BrowserMutexOptions {
  /** How long a caller waits for the lock before BROWSER_BUSY. */
  waitMs?: number;
  onBusyChange?: (busy: boolean, label: string | null) => void;
}

interface Waiter {
  label: string;
  grant: () => void;
}

/**
 * One lock for every browser action. FIFO, with a per-waiter timeout. Reentrant within one async
 * context: a `run` nested inside a held `run` executes immediately, so a multi-step action can hold
 * the lock while calling a mutex-wrapped browser.
 */
export class BrowserMutex {
  private readonly waitMs: number;
  private readonly onBusyChange?: (busy: boolean, label: string | null) => void;
  private readonly held = new AsyncLocalStorage<BrowserMutex>();
  private readonly queue: Waiter[] = [];
  private currentLabel: string | null = null;

  constructor(opts: BrowserMutexOptions = {}) {
    this.waitMs = opts.waitMs ?? 20_000;
    this.onBusyChange = opts.onBusyChange;
  }

  current(): string | null {
    return this.currentLabel;
  }

  async run<T>(label: string, fn: () => Promise<T>): Promise<T> {
    if (this.held.getStore() === this) return fn();
    await this.acquire(label);
    try {
      return await this.held.run(this, fn);
    } finally {
      this.release();
    }
  }

  private acquire(label: string): Promise<void> {
    if (this.currentLabel === null) {
      this.take(label);
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const waiter: Waiter = {
        label,
        grant: () => {
          clearTimeout(timer);
          this.take(label);
          resolve();
        },
      };
      const timer = setTimeout(() => {
        const i = this.queue.indexOf(waiter);
        if (i >= 0) this.queue.splice(i, 1);
        reject(new AppError(
          'BROWSER_BUSY',
          `browser busy: ${this.currentLabel ?? 'another action'} is running`,
          'Wait for the running browser action to finish, then try again.',
        ));
      }, this.waitMs);
      this.queue.push(waiter);
    });
  }

  private take(label: string): void {
    const wasIdle = this.currentLabel === null;
    this.currentLabel = label;
    if (wasIdle) this.onBusyChange?.(true, label);
  }

  private release(): void {
    const next = this.queue.shift();
    if (next) {
      next.grant();
      return;
    }
    this.currentLabel = null;
    this.onBusyChange?.(false, null);
  }
}
