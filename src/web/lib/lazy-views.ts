import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

/**
 * Views that stay out of the first load (they pull in the charting library). React holds back the reveal of a
 * Suspense boundary for up to 300 ms, even when a lazy module is already cached, so a plain `lazy()` made the
 * first visit to Insights feel slow. Each view is therefore loaded once when the browser is idle and kept here;
 * once it has arrived it is rendered directly, with nothing to suspend on. Before then the `lazy()` component
 * is the fallback, so a fast click still works.
 */
export interface LazyView<P> {
  /** Starts the download if it has not started. Safe to call many times. */
  preload: () => Promise<unknown>;
  /** The resolved component when it is here, else the lazy stand-in. Read at render time. */
  current: () => ComponentType<P> | LazyExoticComponent<ComponentType<P>>;
  /** True once the module has arrived (render without a Suspense boundary). */
  ready: () => boolean;
}

export function lazyView<P>(load: () => Promise<{ default: ComponentType<P> }>): LazyView<P> {
  let resolved: ComponentType<P> | null = null;
  let pending: Promise<unknown> | null = null;
  const stand = lazy(() => load().then((mod) => { resolved = mod.default; return mod; }));
  return {
    preload: () => {
      pending ??= load().then((mod) => { resolved = mod.default; }).catch(() => { pending = null; });
      return pending;
    },
    current: () => resolved ?? stand,
    ready: () => resolved !== null,
  };
}

/** Runs `fn` once the browser is idle after first paint. */
export function whenIdle(fn: () => void): () => void {
  const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
  if (typeof w.requestIdleCallback === 'function') {
    const id = w.requestIdleCallback(fn, { timeout: 2000 });
    return () => w.cancelIdleCallback?.(id);
  }
  const id = window.setTimeout(fn, 300);
  return () => window.clearTimeout(id);
}

/** Runs `fn` a short while after the page's load event, so the preload never competes with the first paint. */
export function afterLoad(fn: () => void, delayMs: number): () => void {
  let timer: number | undefined;
  const start = (): void => { timer = window.setTimeout(fn, delayMs); };
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
  return () => { window.removeEventListener('load', start); if (timer !== undefined) window.clearTimeout(timer); };
}
