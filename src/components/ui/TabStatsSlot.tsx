/**
 * Where a tabbed page's figures go on a wide screen: the right end of the title-and-tabs row, so they do not
 * take a line of their own above the view. A layout wraps itself in `TabStatsSlotProvider` and puts one
 * `TabStatsSlot` at the end of its header row; the tab's `PageTitleRow` finds the slot through context and
 * draws its figures there. Below `lg` the slot is hidden and the figures stay under the tabs, where the long
 * line has room to wrap.
 */
import { useContext, useState, type ReactNode } from 'react';
import { TabStatsSlotContext, TabStatsSlotSetterContext } from './tabStatsSlotContext';

export function TabStatsSlotProvider({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return (
    <TabStatsSlotSetterContext.Provider value={setSlot}>
      <TabStatsSlotContext.Provider value={slot}>{children}</TabStatsSlotContext.Provider>
    </TabStatsSlotSetterContext.Provider>
  );
}

export function TabStatsSlot() {
  const setSlot = useContext(TabStatsSlotSetterContext);
  return <div ref={setSlot} data-tab-stats-slot className="order-4 ml-auto hidden items-center gap-4 self-end pb-1.5 lg:flex print:hidden" />;
}
