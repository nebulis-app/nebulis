import type { ReactNode } from 'react';
import { TAB_COUNT_ACTIVE } from '../filters/selection';

/** The count beside a tab's label: a small pill, neutral while the tab is idle and amber while it is open. */
export function TabCount({ active, isDark, children }: { active: boolean; isDark: boolean; children: ReactNode }) {
  return (
    <span className={`rounded-full px-1.5 py-0.5 font-sans text-[0.6875rem] font-semibold tabular-nums ${
      active ? TAB_COUNT_ACTIVE : isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'
    }`}>
      {children}
    </span>
  );
}
