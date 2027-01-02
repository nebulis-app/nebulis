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
import { TabbedPageHeader } from '../ui/TabbedPageHeader';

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
    <TabbedPageHeader title={t('explore.hero.title')} isDark={isDark} tabs={tabs}>
      <div className="order-2 flex w-full items-center gap-2 py-1 md:order-3 md:ml-auto md:w-auto md:max-w-xl md:flex-1">
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </TabbedPageHeader>
  );
}
