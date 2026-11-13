// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { lazyView } from '@/lib/lazy-views';

describe('lazyView', () => {
  it('hands out the lazy stand-in until the module has loaded, then the real component', async () => {
    const Real = () => null;
    const view = lazyView<object>(async () => ({ default: Real }));
    const stand = view.current();
    expect(stand).not.toBe(Real);
    expect(view.ready()).toBe(false);
    await view.preload();
    expect(view.ready()).toBe(true);
    expect(view.current()).toBe(Real);
  });

  it('loads once however many times it is preloaded, and retries after a failure', async () => {
    let loads = 0;
    const view = lazyView<object>(async () => { loads += 1; if (loads === 1) throw new Error('offline'); return { default: () => null }; });
    await view.preload();
    expect(view.ready()).toBe(false);
    await Promise.all([view.preload(), view.preload()]);
    expect(view.ready()).toBe(true);
    expect(loads).toBe(2);
  });
});
