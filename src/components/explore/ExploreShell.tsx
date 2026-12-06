import { useEffect, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Map as MapIcon } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { formatNumber } from '../../lib/formatLocale';
import type { ExploreRow, FovParam } from '../../lib/api/explore';
import { TourAnchor } from '../tour/TourAnchor';
import { ExploreHeader } from './ExploreHeader';
import { ExploreSearch } from './ExploreSearch';
import { TAB_ACTIVE, TAB_COUNT_ACTIVE } from '../filters/selection';

export type ExploreTab = 'discover' | 'wishlist';

interface Props {
  /** The app's active observing site, from the top-nav location control. */
  siteId: string | null;
  /** Both site reads have settled, so the search may query. */
  sitesReady: boolean;
  fov: FovParam;
  night: string | null;
  upLabel?: string;
  wishlistIds: Set<string>;
  wishlistCount: number;
  onAddRow: (row: ExploreRow) => void;
  /** A row picked from the search dropdown: the page opens its object sheet. */
  onOpenRow: (row: ExploreRow) => void;
  activeTab: ExploreTab;
  onSelectTab: (tab: ExploreTab) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  /** Pre-fills the search box, e.g. with the query a results list is showing. */
  initialQuery?: string;
  children: ReactNode;
}

/**
 * What every Explore view sits inside: one header row holding the title, the
 * Discover / Wishlist tabs and the catalog search. The landing page and the category lists
 * (/explore/:category) both render through it, so drilling into Galaxies keeps
 * the search and the tabs on screen and reads as a view of Explore rather than
 * a separate page.
 */
export function ExploreShell({
  siteId, sitesReady, fov, night, upLabel, wishlistIds, wishlistCount, onAddRow, onOpenRow,
  activeTab, onSelectTab, searchRef, initialQuery, children,
}: Props) {
  const { t } = useTranslation('catalogs');
  const { t: tc } = useTranslation('common');
  const { isDark } = useTheme();

  // "/" jumps to the search box, the way it does on most sites, unless the
  // user is already typing somewhere.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      e.preventDefault();
      searchRef.current?.focus();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [searchRef]);

  return (
    <div className="space-y-4">
      <TourAnchor id="explore" className="block">
        <ExploreHeader
          isDark={isDark}
          tabs={
            <div className="flex items-center gap-1">
            <div role="tablist" aria-label={t('explore.tabs.label')} className="flex items-center gap-1">
              {(['discover', 'wishlist'] as const).map(id => {
                const isActive = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    id={`explore-tab-${id}`}
                    aria-selected={isActive}
                    aria-controls={`explore-panel-${id}`}
                    onClick={() => onSelectTab(id)}
                    className={`font-display inline-flex h-12 items-center gap-2 whitespace-nowrap border-b-2 px-3.5 text-sm font-medium transition ${
                      isActive
                        ? TAB_ACTIVE
                        : `border-transparent ${isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-800'}`
                    }`}
                  >
                    {t(`explore.tabs.${id}`)}
                    {id === 'wishlist' && wishlistCount > 0 && (
                      <span className={`rounded-full px-1.5 py-0.5 text-[0.6875rem] font-semibold tabular-nums ${isActive ? TAB_COUNT_ACTIVE : isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'}`}>
                        {formatNumber(wishlistCount)}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            {/* The sky map is another view of Explore (by place, not by name or kind). It is a full-screen page, so this is a link. */}
            <Link
              to="/sky"
              state={{ from: '/explore' }}
              className={`font-display inline-flex h-12 items-center gap-2 whitespace-nowrap border-b-2 border-transparent px-3.5 text-sm font-medium transition ${isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-800'}`}
            >
              <MapIcon className="h-4 w-4" aria-hidden="true" />
              {tc('nav.sky')}
            </Link>
            </div>
          }
        >
          <ExploreSearch
            // Keyed on the query so moving between result lists re-seeds the box.
            key={initialQuery ?? ''}
            initialText={initialQuery}
            siteId={siteId}
            night={night}
            upLabel={upLabel}
            fov={fov}
            ready={sitesReady}
            isDark={isDark}
            wishlistIds={wishlistIds}
            onAdd={onAddRow}
            onOpen={onOpenRow}
            inputRef={searchRef}
          />
        </ExploreHeader>
      </TourAnchor>

      <div role="tabpanel" id={`explore-panel-${activeTab}`} aria-labelledby={`explore-tab-${activeTab}`}>
        {children}
      </div>
    </div>
  );
}
