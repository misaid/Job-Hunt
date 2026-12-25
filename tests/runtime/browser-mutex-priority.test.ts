import { describe, expect, it } from 'vitest';
import { BrowserMutex, runAsRoutine } from '../../src/runtime/browser-mutex.js';
import { withBrowserMutex } from '../../src/browser/guarded.js';
import type { Browser } from '../../src/browser/contract.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function gate() {
  let open!: () => void;
  const p = new Promise<void>((r) => { open = r; });
  return { p, open };
}

describe('BrowserMutex priority', () => {
  it('interactive waiter is granted before an earlier routine waiter', async () => {
    const m = new BrowserMutex();
    const g = gate();
    const log: string[] = [];
    const holder = m.run('holder', () => g.p);
    const routine = m.run('routine', async () => { log.push('routine'); }, { priority: 'routine' });
    const interactive = m.run('interactive', async () => { log.push('interactive'); });
    g.open();
    await Promise.all([holder, routine, interactive]);
    expect(log).toEqual(['interactive', 'routine']);
  });

  it('running action is not interrupted', async () => {
    const m = new BrowserMutex();
    const log: string[] = [];
    const routine = m.run('routine', async () => { log.push('routine:start'); await sleep(30); log.push('routine:end'); }, { priority: 'routine' });
    const interactive = m.run('interactive', async () => { log.push('interactive'); });
    await Promise.all([routine, interactive]);
    expect(log).toEqual(['routine:start', 'routine:end', 'interactive']);
  });

  it('routine times out with BROWSER_BUSY', async () => {
    const m = new BrowserMutex({ routineWaitMs: 30, waitMs: 1000 });
    const holder = m.run('holder', () => sleep(150));
    const routine = m.run('routine', async () => 'never', { priority: 'routine' });
    await expect(routine).rejects.toMatchObject({ code: 'BROWSER_BUSY', message: expect.stringContaining('browser busy: queued behind "holder" (position 1)') });
    await holder;
  });

  it('existing FIFO behaviour for same-priority waiters unchanged', async () => {
    const m = new BrowserMutex();
    const g = gate();
    const log: string[] = [];
    const all = [
      m.run('holder', () => g.p),
      m.run('r1', async () => { log.push('r1'); }, { priority: 'routine' }),
      m.run('r2', async () => { log.push('r2'); }, { priority: 'routine' }),
      m.run('i1', async () => { log.push('i1'); }),
      m.run('i2', async () => { log.push('i2'); }),
    ];
    g.open();
    await Promise.all(all);
    expect(log).toEqual(['i1', 'i2', 'r1', 'r2']);
  });
});

describe('runAsRoutine', () => {
  const fakeBrowser = (log: string[]) => ({
    info: async () => { log.push('info'); return {}; },
    isReady: async () => { log.push('isReady'); return true; },
  }) as unknown as Browser;

  it('runAsRoutine marks nested guarded browser calls as routine', async () => {
    const m = new BrowserMutex();
    const log: string[] = [];
    const guarded = withBrowserMutex(fakeBrowser(log), m);
    const g = gate();
    const holder = m.run('holder', () => g.p);
    const routine = runAsRoutine(() => guarded.info());
    const interactive = guarded.isReady();
    g.open();
    await Promise.all([holder, routine, interactive]);
    expect(log).toEqual(['isReady', 'info']);
  });

  it('routine ambient default uses the longer routine wait', async () => {
    const m = new BrowserMutex({ waitMs: 20, routineWaitMs: 500 });
    const holder = m.run('holder', () => sleep(80));
    const routine = runAsRoutine(() => m.run('r', async () => 'ok'));
    await expect(routine).resolves.toBe('ok');
    await holder;
  });

  it('explicit priority overrides ambient', async () => {
    const m = new BrowserMutex();
    const g = gate();
    const log: string[] = [];
    const holder = m.run('holder', () => g.p);
    const a = runAsRoutine(() => m.run('r', async () => { log.push('r'); }));
    const b = runAsRoutine(() => m.run('i', async () => { log.push('i'); }, { priority: 'interactive' }));
    g.open();
    await Promise.all([holder, a, b]);
    expect(log).toEqual(['i', 'r']);
  });

  it('runAsRoutine does not leak to code started outside it', async () => {
    const m = new BrowserMutex();
    const g = gate();
    const log: string[] = [];
    const holder = m.run('holder', () => g.p);
    const routine = runAsRoutine(() => m.run('r', async () => { log.push('r'); }));
    const outside = m.run('outside', async () => { log.push('outside'); });
    g.open();
    await Promise.all([holder, routine, outside]);
    expect(log).toEqual(['outside', 'r']);
  });
});
