/**
 * Page header for Explore: title, the Discover / Wishlist / Catalogs tabs and the Sky map link and the global
 * search on one row, so the pictures start near the top of the window. On a
 * phone it stacks as title, search, tabs, which keeps the tabs sitting on the
 * rule they underline.
 *
 * The observing location is not chosen here: the top-nav location control owns
 * the active site for the whole app, so Explore just reads it.
 */
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

interface Props {
  isDark: boolean;
  /** The tab strip, owned by ExploreShell. */
  tabs: ReactNode;
  /** The search box, rendered by the shell so it can own its handlers. */
  children: ReactNode;
}

export function ExploreHeader({ isDark, tabs, children }: Props) {
  const { t } = useTranslation('catalogs');

  return (
    <header className={`-mt-3 flex flex-wrap items-center gap-x-6 gap-y-2 border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
      <h1 className={`font-display order-1 w-full text-2xl font-bold tracking-tight md:w-auto ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
        {t('explore.hero.title')}
      </h1>
      <div className="order-3 -mb-px w-full self-end md:order-2 md:w-auto">{tabs}</div>
      <div className="order-2 flex w-full items-center gap-2 md:order-3 md:ml-auto md:w-auto md:max-w-xl md:flex-1">
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </header>
  );
}
