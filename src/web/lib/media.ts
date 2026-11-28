import { useSyncExternalStore } from 'react';

/** The same breakpoint Tailwind calls `md`; below it the section bar is a phone bar and the buddy is gone. */
const PHONE_QUERY = '(max-width: 767px)';

function query(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null;
  return window.matchMedia(PHONE_QUERY);
}

function subscribe(onChange: () => void): () => void {
  const media = query();
  if (media === null || typeof media.addEventListener !== 'function') return () => {};
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

const getSnapshot = (): boolean => query()?.matches ?? false;
/** Server rendering paints the desktop chrome; the client takes over on hydration. */
const getServerSnapshot = (): boolean => false;

/** Tracks the phone breakpoint, including a rotation or a resized window. */
export function useIsPhone(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
