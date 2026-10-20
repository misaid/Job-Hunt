import { describe, expect, it, vi } from 'vitest';
import { closeDeps, type BuiltDeps } from '../src/deps.js';

describe('closeDeps', () => {
  it('closes the session it built and leaves the browser alone', async () => {
    const close = vi.fn(async () => undefined);
    const browser = { ensure: vi.fn() };
    const deps = { session: { close }, browser } as unknown as BuiltDeps;
    await closeDeps(deps);
    expect(close).toHaveBeenCalledTimes(1);
    expect(browser.ensure).not.toHaveBeenCalled();
  });

  it('propagates a failure to close so the caller can report it', async () => {
    const close = vi.fn(async () => { throw new Error('browser already gone'); });
    const deps = { session: { close }, browser: {} } as unknown as BuiltDeps;
    await expect(closeDeps(deps)).rejects.toThrow('browser already gone');
  });
});
