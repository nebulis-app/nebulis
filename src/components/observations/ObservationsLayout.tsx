/**
 * What the two views of the observing record sit inside: the title and the Nights / Retrospective tabs, laid out
 * like Library's header. Each tab is its own address (/observations and /season), so Back steps between them and a
 * period can be bookmarked. The view below brings its own figures, actions and toolbar.
 */
import { Suspense } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import { pageTabClass } from '../ui/pageTabClass';
import { TabStatsSlot, TabStatsSlotProvider } from '../ui/TabStatsSlot';

const TABS = [
  { to: '/observations', labelKey: 'nav.nights' },
  { to: '/season', labelKey: 'nav.season' },
] as const;

export function ObservationsLayout() {
  const { t } = useTranslation('common');
  const { isDark } = useTheme();
  const { pathname } = useLocation();

  return (
    <TabStatsSlotProvider>
    <div className="space-y-6">
      {/* On paper only the view's own page goes out. */}
      <header className={`-mt-3 flex flex-wrap items-center gap-x-6 border-b print:hidden ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
        <h1 className={`font-display w-full text-2xl font-bold tracking-tight md:w-auto ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
          {t('nav.observations')}
        </h1>
        <nav aria-label={t('nav.observationViews')} className="-mb-px flex items-center gap-1 self-end">
          {TABS.map(({ to, labelKey }) => (
            <Link key={to} to={to} aria-current={pathname === to ? 'page' : undefined} className={pageTabClass(pathname === to, isDark)}>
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
