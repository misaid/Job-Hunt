import { createContext, useContext } from 'react';

/**
 * Whether the dashboard has the running service behind it, so the action routes (checks, read and draft, picks,
 * Personalize, review and send) can answer. False on a view-only dashboard: those buttons are off up front and send
 * nothing. Defaults to true with no provider, so a view rendered on its own behaves as before.
 */
export const ActionsAvailableContext = createContext(true);

export function useActionsAvailable(): boolean {
  return useContext(ActionsAvailableContext);
}
