import { createContext, useContext } from 'react';

export const ActionsAvailableContext = createContext(true);

export function useActionsAvailable(): boolean {
  return useContext(ActionsAvailableContext);
}
