import { useSyncExternalStore } from 'react';

/**
 * The Profanity & Slur Filter. It is an inside joke: with the filter on (the default) the product name is written
 * "J*b Hunt"; switching it off in Settings, Themes shows "Job Hunt". The pick is per browser, like the theme.
 */
export const CENSORED_NAME = 'J*b Hunt';
export const PLAIN_NAME = 'Job Hunt';

const FILTER_KEY = 'jh-profanity-filter';

/** True while the filter is on. Anything other than a stored "off" keeps it on, including blocked storage. */
export function readFilter(): boolean {
  try {
    return localStorage.getItem(FILTER_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function brandName(filterOn: boolean): string {
  return filterOn ? CENSORED_NAME : PLAIN_NAME;
}

/** The name as it should read right now, for code outside React (the tab title). */
export function currentBrand(): string {
  return brandName(readFilter());
}

const listeners = new Set<() => void>();
const emit = (): void => { for (const listener of listeners) listener(); };

export function setFilter(on: boolean): void {
  try { localStorage.setItem(FILTER_KEY, on ? 'on' : 'off'); } catch { /* still applied for this page */ }
  memory = on;
  emit();
}

// If storage is blocked the choice still holds for this page.
let memory: boolean | null = null;
const snapshot = (): boolean => {
  const stored = readFilter();
  // Blocked storage always reads "on"; the in-page choice then wins.
  return memory !== null && stored ? memory : stored;
};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent): void => { if (event.key === FILTER_KEY || event.key === null) listener(); };
  window.addEventListener('storage', onStorage);
  return () => { listeners.delete(listener); window.removeEventListener('storage', onStorage); };
}

/** Whether the Profanity & Slur Filter is on. */
export function useProfanityFilter(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => true);
}

/** The product name for the current filter setting. */
export function useBrand(): string {
  return brandName(useProfanityFilter());
}
