import { describe, expect, it, vi } from 'vitest';
import { createShutdown } from '../../src/runtime/shutdown.js';

describe('createShutdown', () => {
  it('closes dashboard, then session, then releases the lock, then exits, once', async () => {
    const order: string[] = [];
    const sd = createShutdown({
      stopDashboard: async () => { order.push('dash'); },
      closeSession: async () => { order.push('session'); },
      releaseLock: () => { order.push('lock'); },
      exit: (c) => { order.push(`exit${c}`); },
    });
    await Promise.all([sd(), sd()]);
    await sd();
    expect(order).toEqual(['dash', 'session', 'lock', 'exit0']);
  });
  it('still releases the lock and exits when a step fails', async () => {
    const release = vi.fn(); const exit = vi.fn(); const log = vi.fn();
    const sd = createShutdown({
      stopDashboard: async () => { throw new Error('d'); },
      closeSession: async () => { throw new Error('s'); },
      releaseLock: release, exit, log,
    });
    await sd();
    expect(release).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
    expect(log).toHaveBeenCalledTimes(2);
  });
});
