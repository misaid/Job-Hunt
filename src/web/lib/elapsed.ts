import { useEffect, useState } from 'react';

export const SLOW_LOAD_MS = 1200;

export function formatElapsed(ms: number): string {
  const total = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0;
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${minutes}m ${total % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function isSlow(elapsedMs: number, thresholdMs: number = SLOW_LOAD_MS): boolean {
  return Number.isFinite(elapsedMs) && elapsedMs >= thresholdMs;
}

export function useSlowLoad(active: boolean, thresholdMs: number = SLOW_LOAD_MS): number | null {
  const [elapsed, setElapsed] = useState<number | null>(null);
  useEffect(() => {
    if (!active) {
      setElapsed(null);
      return undefined;
    }
    const started = Date.now();
    let timer: ReturnType<typeof setInterval> | undefined;
    const tick = (): void => setElapsed(Date.now() - started);
    const wait = setTimeout(() => {
      tick();
      timer = setInterval(tick, 1000);
    }, thresholdMs);
    return () => {
      clearTimeout(wait);
      if (timer !== undefined) clearInterval(timer);
    };
  }, [active, thresholdMs]);
  return elapsed;
}
