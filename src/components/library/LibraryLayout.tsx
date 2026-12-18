/**
 * What the three Library views sit inside: the title and the Objects / Gallery / Albums tabs, laid out
 * like Explore's header. Each tab is its own address, so Back steps between them and an album can be
 * bookmarked. The view below brings its own figures, actions and toolbar.
 */
import { Suspense } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import { pageTabClass } from '../ui/pageTabClass';
import { TabStatsSlot, TabStatsSlotProvider } from '../ui/TabStatsSlot';

const TABS = [
  { to: '/library', labelKey: 'nav.objects' },
  { to: '/library/gallery', labelKey: 'nav.gallery' },
  { to: '/library/albums', labelKey: 'nav.albums' },
] as const;

export function LibraryLayout() {
  const { t } = useTranslation('common');
  const { isDark } = useTheme();
  const { pathname } = useLocation();
  // Objects is the index, so it is lit only on its own address; the others also own what is under them.
  // A book is opened from Albums, so it lights that tab.
  const current = pathname.startsWith('/library/books') ? '/library/albums' : pathname;
  const isActive = (to: string) => (to === '/library' ? current === to : current === to || current.startsWith(`${to}/`));

  return (
    <TabStatsSlotProvider>
    <div className="space-y-6">
      <header className={`-mt-3 flex flex-wrap items-center gap-x-6 border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
        <h1 className={`font-display w-full text-2xl font-bold tracking-tight md:w-auto ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
          {t('nav.library')}
        </h1>
        <nav aria-label={t('nav.libraryViews')} className="-mb-px flex items-center gap-1 self-end">
          {TABS.map(({ to, labelKey }) => (
            <Link key={to} to={to} aria-current={isActive(to) ? 'page' : undefined} className={pageTabClass(isActive(to), isDark)}>
              {t(labelKey)}
            </Link>
          ))}
        </nav>
        <TabStatsSlot />
      </header>
      {/* Its own boundary, so the header stays put while a tab's code loads. */}
      <Suspense fallback={null}>
        <Outlet />
      </Suspense>
    </div>
    </TabStatsSlotProvider>
  );
}
