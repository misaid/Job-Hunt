import type { ClearStore } from './today-clear.js';

export const SNOOZE_DAYS = [1, 3, 7] as const;
const DAY_MS = 86_400_000;

export interface SnoozeResult {
  personId: string;
  /** When the person comes back to the queue (ISO). */
  until: string;
}

/**
 * "Not now" for someone in the queue. Writes one `snoozed` interaction and changes no target status,
 * so the funnel is untouched and the person returns on their own. Nothing is sent or read.
 */
export function snoozePerson(store: Pick<ClearStore, 'appendInteraction'>, personId: string, days: number, now: Date): SnoozeResult {
  const until = new Date(now.getTime() + days * DAY_MS).toISOString();
  store.appendInteraction({ type: 'snoozed', personId, until, at: now });
  return { personId, until };
}

/** Ends a snooze early (the Undo). The latest of `snoozed` and `snooze_cleared` wins. */
export function unsnoozePerson(store: Pick<ClearStore, 'appendInteraction'>, personId: string, now: Date): void {
  store.appendInteraction({ type: 'snooze_cleared', personId, at: now });
}
