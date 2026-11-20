import { describe, expect, it } from 'vitest';
import { BrowserMutex } from '../../src/runtime/browser-mutex.js';

type RunEvent = { label: string; priority: string; waitedMs: number; heldMs: number; outcome: 'ok' | 'error' };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('BrowserMutex onRun', () => {
  it('reports waitedMs and heldMs for a queued caller', async () => {
    const events: RunEvent[] = [];
    const m = new BrowserMutex({ onRun: (e) => events.push(e) });
    const first = m.run('first', () => sleep(30));
    const second = m.run('second', () => sleep(5));
    await Promise.all([first, second]);
    expect(events.map((e) => e.label)).toEqual(['first', 'second']);
    expect(events[0]).toMatchObject({ priority: 'interactive', outcome: 'ok' });
    expect(events[0]!.waitedMs).toBeLessThan(20);
    expect(events[0]!.heldMs).toBeGreaterThanOrEqual(20);
    expect(events[1]!.waitedMs).toBeGreaterThanOrEqual(20);
    expect(events[1]!.heldMs).toBeGreaterThanOrEqual(0);
  });

  it('a reentrant run reports nothing extra', async () => {
    const events: RunEvent[] = [];
    const m = new BrowserMutex({ onRun: (e) => events.push(e) });
    await m.run('outer', async () => { await m.run('inner', async () => 'x'); });
    expect(events.map((e) => e.label)).toEqual(['outer']);
  });

  it('a throwing fn reports outcome error', async () => {
    const events: RunEvent[] = [];
    const m = new BrowserMutex({ onRun: (e) => events.push(e) });
    await expect(m.run('boom', async () => { throw new Error('nope'); })).rejects.toThrow('nope');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ label: 'boom', outcome: 'error' });
  });

  it('a throwing onRun does not break the run', async () => {
    const m = new BrowserMutex({ onRun: () => { throw new Error('observer broke'); } });
    await expect(m.run('a', async () => 42)).resolves.toBe(42);
    await expect(m.run('b', async () => 'next')).resolves.toBe('next');
    await expect(m.run('c', async () => { throw new Error('real'); })).rejects.toThrow('real');
  });

  it('reports nothing when the lock was never acquired', async () => {
    const events: RunEvent[] = [];
    const m = new BrowserMutex({ waitMs: 20, onRun: (e) => events.push(e) });
    const holder = m.run('holder', () => sleep(80));
    await expect(m.run('late', async () => 'never')).rejects.toMatchObject({ code: 'BROWSER_BUSY' });
    await holder;
    expect(events.map((e) => e.label)).toEqual(['holder']);
    m.close();
    await expect(m.run('closed', async () => 'never')).rejects.toMatchObject({ code: 'SHUTTING_DOWN' });
    expect(events.map((e) => e.label)).toEqual(['holder']);
  });
});
