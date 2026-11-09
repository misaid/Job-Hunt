import { useEffect, useState } from 'react';

/**
 * A counter that goes up every `intervalMs` while the tab is visible, and once more the moment a hidden
 * tab becomes visible again. Add it to a `useEndpoint` reload key to refresh a transient status in the
 * background: the endpoint keeps the previous payload on screen until the new one lands.
 */
export function useVisiblePollTick(intervalMs: number): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    const bump = (): void => setTick((value) => value + 1);
    const stop = (): void => {
      if (timer === null) return;
      clearInterval(timer);
      timer = null;
    };
    const start = (): void => {
      if (timer === null) timer = setInterval(bump, intervalMs);
    };
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') {
        bump();
        stop();
        start();
      } else {
        stop();
      }
    };
    if (document.visibilityState === 'visible') start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [intervalMs]);
  return tick;
}
