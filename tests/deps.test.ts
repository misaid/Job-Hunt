import { describe, expect, it, vi } from 'vitest';
import { closeDeps, type BuiltDeps } from '../src/deps.js';

describe('closeDeps', () => {
  it('closes the session it built and is otherwise a no-op', async () => {
    const close = vi.fn(async () => undefined);
    const deps = { session: { close }, browser: {} } as unknown as BuiltDeps;
    await closeDeps(deps);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
