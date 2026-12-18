import { createContext, useContext } from 'react';

/** The element a tab's figures are drawn into (set once the slot mounts), or null outside a tabbed layout. */
export const TabStatsSlotContext = createContext<HTMLElement | null>(null);
/** How the slot hands its element to the provider. */
export const TabStatsSlotSetterContext = createContext<(el: HTMLElement | null) => void>(() => {});

export function useTabStatsSlot(): HTMLElement | null {
  return useContext(TabStatsSlotContext);
}
