/* eslint-disable local/no-off-scale-radius -- 4px inner swatch inside a chip */
/**
 * Sticky control bar for a catalog board.
 *
 * Everything that narrows the grid lives here: the status tabs, the search
 * field, and a Filters popover with the object types and the site-visibility
 * switch. It is what remains pinned under the nav once the header scrolls
 * away, and it has to work for a 400-object board as well as a 110-object one.
 */
import { useRef, useState } from 'react';
import { Check, Filter, Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useClickOutside } from '../../hooks/useClickOutside';
import { POPOVER, TOOLBAR_BTN, popoverSurface } from '../filters/toolbarStyles';
import { FilterSection, Pill } from '../filters/toolbarParts';
import { SortMenu } from '../filters/SortMenu';
import { SORT_KEYS, STATUS_FILTERS, isSortKey } from '../../lib/catalogSort';
import { everyMember } from '../../lib/unionList';
import type { ByTypeStats, ObjectClass } from '../../lib/api/catalogs';
import type { SortKey, StatusFilter } from '../../lib/catalogSort';
import { FILTER_ON, TAB_ACTIVE, TAB_COUNT_ACTIVE, toolbarIdle } from '../filters/selection';

export type { SortKey, StatusFilter };

interface Props {
  filter: StatusFilter;
  onFilterChange: (f: StatusFilter) => void;
  counts: Record<StatusFilter, number>;
  search: string;
  onSearchChange: (v: string) => void;
  sort: SortKey;
  onSortChange: (s: SortKey) => void;
  /** How many tiles the grid is about to render, after every filter. */
  shownCount: number;
  isDark: boolean;
  /** Hide objects that never rise above the site's minimum altitude. */
  observableOnly: boolean;
  onObservableOnlyChange: (v: boolean) => void;
  /** How many objects in the catalog are observable from the active site. */
  observableCount: number;
  /** False when no site coordinates are configured; the toggle is disabled. */
  hasLocation: boolean;
  /** The site's minimum imaging altitude, in degrees. */
  minAlt: number;
  /** Per-type progress, for the type filter's counts. */
  byType: ByTypeStats;
  /** The type the grid is narrowed to, or null for every type. */
  typeFilter: ObjectClass | null;
  onTypeFilterChange: (cls: ObjectClass | null) => void;
}

const FILTER_LABEL_KEYS: Record<StatusFilter, string> = {
  all: 'catalogToolbar.filterAll',
  imaged: 'catalogToolbar.filterImaged',
  remaining: 'catalogToolbar.filterRemaining',
};

const TYPE_LABEL_KEYS: Record<ObjectClass, string> = {
  galaxy: 'objectClass.galaxy',
  nebula: 'objectClass.nebula',
  cluster: 'objectClass.cluster',
  other: 'objectClass.other',
};

const TYPE_ORDER = everyMember<ObjectClass>()(['galaxy', 'nebula', 'cluster', 'other']);

const SORT_LABEL_KEYS: Record<SortKey, string> = {
  catalog: 'catalogToolbar.sortCatalogOrder',
  name: 'catalogToolbar.sortName',
  magnitude: 'catalogToolbar.sortBrightestFirst',
  constellation: 'catalogToolbar.sortConstellation',
  frameFit: 'catalogToolbar.sortFrameFit',
};

export function CatalogToolbar({
  filter, onFilterChange, counts,
  search, onSearchChange,
  sort, onSortChange,
  shownCount, isDark,
  observableOnly, onObservableOnlyChange, observableCount, hasLocation, minAlt,
  byType, typeFilter, onTypeFilterChange,
}: Props) {
  const { t } = useTranslation('catalogs');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersRef = useRef<HTMLDivElement>(null);
  const closeFilters = () => setFiltersOpen(false);
  useClickOutside(filtersRef, closeFilters, { enabled: filtersOpen, closeOnEscape: true });
  const activeFilterCount = (observableOnly ? 1 : 0) + (typeFilter ? 1 : 0);
  const visibleTypes = TYPE_ORDER.filter(cls => (byType[cls]?.total ?? 0) > 0);
  const controlBase = isDark
    ? 'bg-slate-800/70 ring-slate-700 text-slate-200 placeholder:text-slate-500'
    : 'bg-white ring-slate-200 text-slate-800 placeholder:text-slate-400';

  return (
    <div
      className={`sticky top-16 z-20 -mx-4 sm:-mx-6 lg:-mx-8 px-4 sm:px-6 lg:px-8
        border-b backdrop-blur-xl
        ${isDark ? 'border-slate-800 bg-slate-950/80' : 'border-slate-200 bg-slate-50/85'}`}
    >
      <div className="flex flex-wrap items-center gap-x-4">

        {/* Status tabs: underline style, the amber rule sits on the bar's own bottom border */}
        <div
          role="group"
          aria-label={t('catalogToolbar.filterByStatus')}
          className="-mb-px -ml-3.5 inline-flex items-stretch gap-1 self-stretch"
        >
          {STATUS_FILTERS.map((f) => {
            const active = filter === f;
            return (
              <button
                key={f}
                onClick={() => onFilterChange(f)}
                aria-pressed={active}
                className={`font-display inline-flex items-center gap-2 whitespace-nowrap border-b-2 px-3.5 py-4 text-sm font-medium transition-colors
                  ${active
                    ? TAB_ACTIVE
                    : `border-transparent ${isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-800'}`
                  }`}
              >
                {t(FILTER_LABEL_KEYS[f])}
                <span className={`rounded-full px-1.5 py-0.5 text-[0.6875rem] font-semibold tabular-nums ${
                  active ? TAB_COUNT_ACTIVE : isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'
                }`}>
                  {counts[f]}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex-1" />

        {/* Result count, shown only once a filter is actually narrowing things */}
        {shownCount !== counts.all && (
          <span className={`py-3 text-sm tabular-nums ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
            {t('catalogToolbar.shownOfTotal', { shown: shownCount, total: counts.all })}
          </span>
        )}

        {/* Search, Filters and Sort share one row: on a phone the search takes the rest of it, so its placeholder is not cut
            off and Sort does not drop to a line of its own. */}
        <div className="flex w-full items-center gap-2 sm:w-auto">
        {/* Search */}
        <div className="relative my-3 min-w-0 flex-1">
          <Search className={`pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 ${isDark ? 'text-slate-500' : 'text-slate-400'}`} />
          <input
            type="search"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={t('catalogToolbar.searchPlaceholder')}
            aria-label={t('catalogToolbar.searchAriaLabel')}
            className={`w-full sm:w-80 rounded-xl py-2.5 pl-10 ${search ? 'pr-9' : 'pr-3'} text-sm ring-1 ring-inset transition
              focus:outline-none focus:ring-2 focus:ring-accent-500/40
              [&::-webkit-search-cancel-button]:appearance-none ${controlBase}`}
          />
          {search && (
            <button
              onClick={() => onSearchChange('')}
              aria-label={t('catalogToolbar.clearSearch')}
              className={`absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-0.5 transition-colors ${
                isDark ? 'text-slate-500 hover:text-slate-200' : 'text-slate-400 hover:text-slate-700'
              }`}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Filters: visibility lives here so the bar stays to the status switch */}
        <div ref={filtersRef} className="relative my-3 shrink-0">
          <button
            type="button"
            onClick={() => setFiltersOpen((o) => !o)}
            aria-haspopup="dialog"
            aria-expanded={filtersOpen}
            className={`${TOOLBAR_BTN} ${
              activeFilterCount > 0
                ? FILTER_ON
                : toolbarIdle(isDark)
            }`}
          >
            <Filter className="w-4 h-4" />
            <span className="sr-only sm:not-sr-only">{t('catalogToolbar.filters')}</span>
            {activeFilterCount > 0 && (
              <span className={`min-w-[1.25rem] px-1 rounded-full text-xs text-center ${isDark ? 'bg-accent-500/25' : 'bg-white/25'}`}>
                {activeFilterCount}
              </span>
            )}
          </button>
          {filtersOpen && (
            <div className={`${POPOVER} w-72 max-w-[calc(100vw-2rem)] p-3 ${popoverSurface(isDark)}`}>
              {/* Types narrow the grid, so they belong with the other filters rather than as a strip under the header. */}
              {visibleTypes.length > 1 && (
                <FilterSection title={t('catalogToolbar.filterType')} isDark={isDark}>
                  <Pill active={typeFilter === null} isDark={isDark} onClick={() => onTypeFilterChange(null)}>
                    {t('catalogToolbar.allTypes')}
                  </Pill>
                  {visibleTypes.map(cls => (
                    <Pill
                      key={cls}
                      active={typeFilter === cls}
                      isDark={isDark}
                      onClick={() => onTypeFilterChange(typeFilter === cls ? null : cls)}
                    >
                      {t(TYPE_LABEL_KEYS[cls])}
                      <span className="text-xs tabular-nums opacity-60">{byType[cls].imaged}/{byType[cls].total}</span>
                    </Pill>
                  ))}
                </FilterSection>
              )}
              <div className={`border-t pt-2 ${visibleTypes.length > 1 ? 'mt-3' : ''} ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                <label
                  title={hasLocation
                    ? t('catalogToolbar.observableOnlyHelp', { deg: minAlt })
                    : t('catalogToolbar.observableOnlyNoLocation')}
                  className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm ${
                    hasLocation
                      ? `cursor-pointer ${isDark ? 'text-slate-200 hover:bg-slate-800' : 'text-slate-700 hover:bg-slate-50'}`
                      : 'cursor-not-allowed opacity-45'
                  }`}
                >
                  <input
                    type="checkbox"
                    className="peer sr-only"
                    checked={observableOnly}
                    disabled={!hasLocation}
                    onChange={() => onObservableOnlyChange(!observableOnly)}
                  />
                  <span
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] ring-1 ring-inset peer-focus-visible:ring-2 peer-focus-visible:ring-accent-500 ${
                      observableOnly ? 'bg-accent-500 ring-transparent' : isDark ? 'ring-slate-600' : 'ring-slate-300'
                    }`}
                  >
                    {observableOnly && <Check className="h-3 w-3 text-slate-950" strokeWidth={3.5} />}
                  </span>
                  <span className="flex-1">{t('catalogToolbar.observableOnly', { deg: minAlt })}</span>
                  <span className={`text-xs tabular-nums ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{observableCount}</span>
                </label>
                <p className={`px-3 pb-1.5 pt-0.5 text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                  {hasLocation
                    ? t('catalogToolbar.observableOnlyHelp', { deg: minAlt })
                    : t('catalogToolbar.observableOnlyNoLocation')}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Sort */}
        <SortMenu
          isDark={isDark}
          value={sort}
          options={SORT_KEYS.filter(isSortKey).map(key => ({ value: key, label: t(SORT_LABEL_KEYS[key]) }))}
          onChange={onSortChange}
          ariaLabel={t('catalogToolbar.sortObjects')}
          className="my-3"
        />
        </div>
      </div>
    </div>
  );
}
