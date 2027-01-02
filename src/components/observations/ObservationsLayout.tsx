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
import { TabbedPageHeader } from '../ui/TabbedPageHeader';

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
      <TabbedPageHeader
        title={t('nav.observations')}
        isDark={isDark}
        className="print:hidden"
        tabs={(
          <nav aria-label={t('nav.observationViews')} className="flex items-center gap-1">
            {TABS.map(({ to, labelKey }) => (
              <Link key={to} to={to} aria-current={pathname === to ? 'page' : undefined} className={pageTabClass(pathname === to, isDark)}>
                {t(labelKey)}
              </Link>
            ))}
          </nav>
        )}
      >
        <TabStatsSlot />
      </TabbedPageHeader>
      {/* Its own boundary, so the header stays put while a tab's code loads. */}
      <Suspense fallback={null}>
        <Outlet />
      </Suspense>
    </div>
    </TabStatsSlotProvider>
  );
}
