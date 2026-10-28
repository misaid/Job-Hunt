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
    await expect(second).rejects.toMatchObject({ code: 'BROWSER_BUSY', message: expect.stringContaining('browser busy: sendMessage is running') });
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
});
