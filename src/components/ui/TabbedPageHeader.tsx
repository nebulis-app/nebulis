/**
 * The one header of a page with tabs: the title, then the tabs, then what belongs to the whole page (figures, search or
 * buttons), on one row over one rule. On a phone the title and that right-hand part share the first line and the tabs
 * sit under them, on the rule.
 */
import type { ReactNode } from 'react';

interface Props {
  title: string;
  isDark: boolean;
  /** The tab strip. It brings no rule of its own: the header's is the one it sits on. */
  tabs?: ReactNode;
  /** The right-hand part. It places itself with `TAB_HEADER_RIGHT`, or its own order classes. */
  children?: ReactNode;
  className?: string;
}

/** Beside the title on a phone, at the far end of the row from `md` up. */
export const TAB_HEADER_RIGHT = 'order-2 ml-auto flex shrink-0 items-center gap-2 pb-1.5 md:order-3';

export function TabbedPageHeader({ title, isDark, tabs, children, className = '' }: Props) {
  return (
    <header className={`-mt-3 flex flex-wrap items-center gap-x-6 border-b ${isDark ? 'border-slate-800' : 'border-slate-200'} ${className}`}>
      <h1 className={`font-display order-1 text-2xl font-bold tracking-tight ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
        {title}
      </h1>
      {tabs && <div className="order-3 -mb-px w-full min-w-0 self-end md:order-2 md:w-auto">{tabs}</div>}
      {children}
    </header>
  );
}
