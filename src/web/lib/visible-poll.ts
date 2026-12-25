import { useEffect, useState } from 'react';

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
