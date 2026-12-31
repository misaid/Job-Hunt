import { useSyncExternalStore } from 'react';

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

export function useIsPhone(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

const WIDE_QUERY = '(min-width: 1024px) and (min-height: 1px)';
const wideQuery = (): MediaQueryList | null => (typeof window === 'undefined' || typeof window.matchMedia !== 'function' ? null : window.matchMedia(WIDE_QUERY));
function subscribeWide(onChange: () => void): () => void {
  const media = wideQuery();
  if (media === null || typeof media.addEventListener !== 'function') return () => {};
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}
export function useIsWide(): boolean {
  return useSyncExternalStore(subscribeWide, () => wideQuery()?.matches ?? false, getServerSnapshot);
}

const FINE_QUERY = '(pointer: fine)';
const fineQuery = (): MediaQueryList | null => (typeof window === 'undefined' || typeof window.matchMedia !== 'function' ? null : window.matchMedia(FINE_QUERY));
function subscribeFine(onChange: () => void): () => void {
  const media = fineQuery();
  if (media === null || typeof media.addEventListener !== 'function') return () => {};
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}
/** A mouse or trackpad is the main pointer, so a whole card can be a drag handle without stealing a finger's scroll. */
export function useIsFinePointer(): boolean {
  return useSyncExternalStore(subscribeFine, () => fineQuery()?.matches ?? false, getServerSnapshot);
}
