import { describe, expect, it, vi } from 'vitest';
import { BrowserMutex } from '../../src/runtime/browser-mutex.js';
import { AppError } from '../../src/errors.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('BrowserMutex', () => {
  it('runs overlapping calls strictly one after another in call order', async () => {
    const m = new BrowserMutex();
    const log: string[] = [];
    const mk = (n: string, ms: number) => m.run(n, async () => { log.push(`${n}:start`); await sleep(ms); log.push(`${n}:end`); return n; });
    const res = await Promise.all([mk('a', 20), mk('b', 5), mk('c', 1)]);
    expect(res).toEqual(['a', 'b', 'c']);
    expect(log).toEqual(['a:start', 'a:end', 'b:start', 'b:end', 'c:start', 'c:end']);
  });

  it('rejects BROWSER_BUSY naming the running label when the wait exceeds waitMs; first call completes', async () => {
    const m = new BrowserMutex({ waitMs: 50 });
    const first = m.run('sendMessage', async () => { await sleep(150); return 'done'; });
    const second = m.run('readThread', async () => 'never');
    await expect(second).rejects.toMatchObject({ code: 'BROWSER_BUSY', message: expect.stringContaining('browser busy: queued behind "sendMessage" (position 1) and waited') });
    await expect(second).rejects.toBeInstanceOf(AppError);
    await expect(first).resolves.toBe('done');
  });

  it('removes a timed-out waiter so it never runs later', async () => {
    const m = new BrowserMutex({ waitMs: 30 });
    const ran = vi.fn();
    const first = m.run('a', () => sleep(100));
    const second = m.run('b', async () => { ran(); });
    await expect(second).rejects.toMatchObject({ code: 'BROWSER_BUSY' });
    await first;
    await sleep(20);
    expect(ran).not.toHaveBeenCalled();
    await expect(m.run('c', async () => 'ok')).resolves.toBe('ok');
  });

  it('releases after a rejected fn', async () => {
    const m = new BrowserMutex();
    await expect(m.run('x', async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(m.current()).toBeNull();
    await expect(m.run('y', async () => 1)).resolves.toBe(1);
  });

  it('current() is the label while running and null after', async () => {
    const m = new BrowserMutex();
    expect(m.current()).toBeNull();
    await m.run('lbl', async () => { expect(m.current()).toBe('lbl'); });
    expect(m.current()).toBeNull();
  });

  it('fires onBusyChange true then false', async () => {
    const calls: Array<[boolean, string | null]> = [];
    const m = new BrowserMutex({ onBusyChange: (b, l) => calls.push([b, l]) });
    await m.run('one', async () => {});
    expect(calls).toEqual([[true, 'one'], [false, null]]);
  });

  it('nested run inside a held run completes without deadlock or BROWSER_BUSY', async () => {
    const calls: Array<[boolean, string | null]> = [];
    const m = new BrowserMutex({ waitMs: 50, onBusyChange: (b, l) => calls.push([b, l]) });
    const out = await m.run('outer', async () => {
      await sleep(120);
      const inner = await m.run('inner', async () => {
        expect(m.current()).toBe('outer');
        return 'in';
      });
      expect(m.current()).toBe('outer');
      return inner;
    });
    expect(out).toBe('in');
    expect(calls).toEqual([[true, 'outer'], [false, null]]);
    expect(m.current()).toBeNull();
  });

  it('an unrelated concurrent caller still waits for the outer run to finish', async () => {
    const m = new BrowserMutex();
    const log: string[] = [];
    const outer = m.run('outer', async () => {
      log.push('outer:start');
      await m.run('inner', async () => { await sleep(20); log.push('inner'); });
      await sleep(20);
      log.push('outer:end');
    });
    await sleep(1);
    const other = m.run('other', async () => { log.push('other'); });
    await Promise.all([outer, other]);
    expect(log).toEqual(['outer:start', 'inner', 'outer:end', 'other']);
  });

  it('a timer scheduled inside a held run that fires after release queues normally', async () => {
    const m = new BrowserMutex();
    const log: string[] = [];
    let late: Promise<void> | null = null;
    let fired!: () => void;
    const firedP = new Promise<void>((r) => { fired = r; });
    await m.run('outer', async () => {
      setTimeout(() => {
        late = m.run('late', async () => { log.push('late'); });
        fired();
      }, 20);
    });
    // Someone else takes the lock before the stray timer fires.
    const other = m.run('other', async () => { await sleep(60); log.push('other'); });
    await firedP;
    expect(m.current()).toBe('other');
    await other;
    await late;
    expect(log).toEqual(['other', 'late']);
  });

  it('close() refuses new callers with SHUTTING_DOWN, lets the running and queued ones finish, and whenIdle resolves after', async () => {
    const m = new BrowserMutex();
    const log: string[] = [];
    const first = m.run('first', async () => {
      await sleep(20);
      await m.run('nested', async () => { log.push('nested'); });
      log.push('first');
    });
    const queued = m.run('queued', async () => { log.push('queued'); });
    m.close();
    m.close();
    await expect(m.run('late', async () => { log.push('late'); })).rejects.toMatchObject({ code: 'SHUTTING_DOWN' });
    let idle = false;
    const idleP = m.whenIdle().then(() => { idle = true; });
    await sleep(5);
    expect(idle).toBe(false);
    await Promise.all([first, queued, idleP]);
    expect(log).toEqual(['nested', 'first', 'queued']);
    expect(idle).toBe(true);
    await expect(m.whenIdle()).resolves.toBeUndefined();
  });

  it('defaults to a patient wait: a second request still waits at 25 s (the old limit was 20 s) and then runs', async () => {
    vi.useFakeTimers();
    try {
      const m = new BrowserMutex();
      const log: string[] = [];
      const first = m.run('first', () => new Promise<void>((r) => { setTimeout(r, 25_000); }));
      const second = m.run('second', async () => { log.push('second'); });
      await vi.advanceTimersByTimeAsync(24_000);
      expect(log).toEqual([]);
      await vi.advanceTimersByTimeAsync(2_000);
      await Promise.all([first, second]);
      expect(log).toEqual(['second']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up at the default 180 s, naming the holder, the queue position and the seconds waited', async () => {
    vi.useFakeTimers();
    try {
      const m = new BrowserMutex();
      const holder = m.run('send', () => new Promise<void>((r) => { setTimeout(r, 400_000); }));
      const first = m.run('read-a', async () => undefined).catch((e: unknown) => e);
      const second = m.run('read-b', async () => undefined).catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(180_001);
      const [a, b] = await Promise.all([first, second]);
      expect(a).toMatchObject({ code: 'BROWSER_BUSY', message: 'browser busy: queued behind "send" (position 1) and waited 180s', remedy: 'Wait for the running browser action to finish, then try again.' });
      expect(b).toMatchObject({ message: expect.stringContaining('(position 1)') });
      await vi.advanceTimersByTimeAsync(300_000);
      await holder;
    } finally {
      vi.useRealTimers();
    }
  });

  it('a timed-out waiter reports its place in the queue, counting the waiters ahead of it', async () => {
    const m = new BrowserMutex({ waitMs: 1000 });
    let open!: () => void;
    const gate = new Promise<void>((r) => { open = r; });
    const holder = m.run('holder', () => gate);
    const ahead = m.run('ahead', async () => undefined, { waitMs: 5000 });
    const late = m.run('late', async () => undefined, { waitMs: 20 });
    await expect(late).rejects.toMatchObject({ message: expect.stringContaining('queued behind "holder" (position 2)') });
    open();
    await Promise.all([holder, ahead]);
  });

  it('snapshot lists the holder and the waiters in grant order, interactive before routine', async () => {
    const m = new BrowserMutex();
    expect(m.snapshot()).toEqual({ holding: null, waiting: [] });
    let open!: () => void;
    const gate = new Promise<void>((r) => { open = r; });
    const holder = m.run('holder', () => gate);
    const r1 = m.run('r1', async () => undefined, { priority: 'routine' });
    const i1 = m.run('i1', async () => undefined);
    const r2 = m.run('r2', async () => undefined, { priority: 'routine' });
    const i2 = m.run('i2', async () => undefined);
    expect(m.snapshot()).toEqual({
      holding: 'holder',
      waiting: [
        { label: 'i1', priority: 'interactive' },
        { label: 'i2', priority: 'interactive' },
        { label: 'r1', priority: 'routine' },
        { label: 'r2', priority: 'routine' },
      ],
    });
    open();
    await Promise.all([holder, r1, i1, r2, i2]);
    expect(m.snapshot()).toEqual({ holding: null, waiting: [] });
  });
});
