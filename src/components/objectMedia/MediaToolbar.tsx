import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Filter, Grid3x3, ImagePlus, LayoutGrid, SlidersHorizontal, Star } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { useClickOutside } from '../../hooks/useClickOutside';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useSunWording } from './solarObjectContext';
import { nightSafeColor } from '../../lib/nightSafeColor';
import { formatDate } from '../../lib/formatLocale';
import { TOOLBAR_BTN, popoverSurface } from '../filters/toolbarStyles';
import { ActiveFilterChips, FilterSection, Pill, PopoverResetButton, type ActiveChip } from '../filters/toolbarParts';
import type { ObjectMedia } from '../../lib/api/library';
import { MEDIA_GROUPS, MEDIA_SORTS, MEDIA_TABS, PHONE_TABS, defaultGroupFor, type MediaCounts, type MediaViewState } from './useObjectMedia';
import { TILE_DEFAULT, TILE_MAX, TILE_MIN, TILE_STEP, type TileSize } from './tileSizing';
import { FILTER_ON, TAB_ACTIVE, TAB_COUNT_ACTIVE, toolbarIdle } from '../filters/selection';

export type NightsLayout = 'list' | 'grid';

interface Props {
  state: MediaViewState;
  update: (patch: Partial<MediaViewState>) => void;
  /** The Nights tab's layout, kept by the page. */
  nightsLayout?: NightsLayout;
  onNightsLayoutChange?: (layout: NightsLayout) => void;
  clearFilters: () => void;
  activeFilterCount: number;
  counts: MediaCounts | undefined;
  facets: ObjectMedia['facets'] | undefined;
  size: TileSize;
  onSizeChange: (size: TileSize) => void;
  /** False when nothing on this view is drawn at the chosen size (every night is a one-row night, say). The slider is
   *  then shown disabled, so the setting is still where people look for it. */
  tileSizeApplies?: boolean;
  /** Admin only: opens the file picker for a processed-image upload. */
  onUpload: (() => void) | null;
}

export function MediaTabs({ state, update, counts, isAdmin, solar = false, canSyncSubframes = true, trailing }: Pick<Props, 'state' | 'update' | 'counts'> & {
  isAdmin: boolean;
  /** The Sun: its Nights tab reads Days. */
  solar?: boolean;
  /** False when no telescope could ever supply sub-frames (an object built from uploads alone): the Subframes tab
   *  would be empty for good, so it is left out until something lands in it. */
  canSyncSubframes?: boolean;
  /** The page's controls, shown at the right of the tab row. */
  trailing?: React.ReactNode;
}) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const phone = useMediaQuery(PHONE_TABS);
  const row = useRef<HTMLDivElement>(null);
  // More tabs sit past the right edge: a fade says so, and goes once the row is scrolled to its end.
  const [moreRight, setMoreRight] = useState(false);
  const measure = () => {
    const el = row.current;
    setMoreRight(!!el && el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  };
  // After every render: the tabs or their counts may have changed. Setting the same value again does nothing.
  useEffect(measure);
  useEffect(() => {
    if (!row.current) return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(row.current);
    return () => observer.disconnect();
  }, []);
  // The open tab is never the one past the edge. Only the row scrolls, not the page.
  useEffect(() => {
    const el = row.current;
    const tab = el?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!el || !tab) return;
    const [box, own] = [el.getBoundingClientRect(), tab.getBoundingClientRect()];
    if (own.right > box.right) el.scrollLeft += own.right - box.right;
    else if (own.left < box.left) el.scrollLeft -= box.left - own.left;
  }, [state.tab, counts, phone]);
  // Hide a tab with nothing in it, but never the one you are on, Images, Subframes, Nights, or (for an admin, who can
  // add to it) Projects, which a phone has no room for while it is empty. Subframes explains how to get them when there are none.
  const tabs = MEDIA_TABS.filter(id => id === 'all' || id === 'nights' || (id === 'project' && isAdmin && !phone)
    || (id === 'sub' && (canSyncSubframes || (counts?.[id] ?? 0) > 0))
    || id === state.tab || (counts?.[id] ?? 0) > 0);

  // Same underlined row as the observation page's ObservationTabs, so the two pages navigate alike.
  return (
    <div className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b pb-2 sm:pb-0 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
    <div
      ref={row}
      onScroll={measure}
      role="tablist"
      aria-label={t('objectMedia.tabsLabel')}
      className={`flex min-w-0 items-center overflow-x-auto no-scrollbar sm:gap-1 ${moreRight ? '[mask-image:linear-gradient(to_right,black_calc(100%-3rem),transparent)]' : ''}`}
    >
      {tabs.map(id => {
        const active = id === state.tab;
        const count = counts?.[id] ?? 0;
        return (
          <button
            key={id}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => update({ tab: id })}
            className={`font-display text-[0.8125rem] font-medium inline-flex shrink-0 items-center gap-1 px-1.5 py-2.5 sm:gap-2 sm:px-3.5 border-b-2 -mb-px whitespace-nowrap transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
              active
                ? TAB_ACTIVE
                : `border-transparent ${isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-800'}`
            }`}
          >
            {t(`objectMedia.tab.${solar && id === 'nights' ? 'days' : id}`)}
            {/* Every tab carries its count once the counts are known, zero included: a tab with no badge next to
                tabs with badges read as "not loaded" rather than "empty". */}
            {counts && (
              <span className={`text-[0.6875rem] font-sans tabular-nums px-1.5 py-px rounded-full ${
                active
                  ? TAB_COUNT_ACTIVE
                  : isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-500'
              }`}>
                {count}
              </span>
            )}
          </button>
        );
      })}
    </div>
    {trailing && <div className="sm:pb-1.5">{trailing}</div>}
    </div>
  );
}

/** Popover anchored to its button's right edge, because the controls sit at the right of the row, like the Library's. */
const POPOVER_RIGHT = 'absolute right-0 top-full mt-1.5 z-30 rounded-2xl border shadow-lg';

function ToolbarButton({ icon, label, open, active, badge, onClick }: {
  icon: React.ReactNode;
  label: string;
  open: boolean;
  active: boolean;
  badge?: number;
  onClick: () => void;
}) {
  const { isDark } = useTheme();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-haspopup="dialog"
      aria-expanded={open}
      className={`${TOOLBAR_BTN} h-10 ${active ? FILTER_ON : toolbarIdle(isDark)}`}
    >
      {icon}
      {label}
      {badge ? (
        <span className="min-w-[1.25rem] rounded-full bg-accent-500/25 px-1 text-center text-xs">{badge}</span>
      ) : null}
    </button>
  );
}

/** View, Filters and the tab's add button. Sits at the right of the tab row. */
export function MediaToolbar({
  state, update, clearFilters, activeFilterCount, counts, facets, size, onSizeChange, onUpload,
  nightsLayout = 'list', onNightsLayoutChange, tileSizeApplies = true,
}: Props) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();

  // The same controls on every tab, so the row does not change shape as you move between them.
  return (
    <div className="flex flex-wrap items-center gap-2">
      <ViewPopover state={state} update={update} size={size} onSizeChange={onSizeChange} nightsLayout={nightsLayout} onNightsLayoutChange={onNightsLayoutChange} tileSizeApplies={tileSizeApplies} hasPanels={(facets?.panels?.length ?? 0) > 0} />
      <FilterPopover state={state} update={update} clearFilters={clearFilters} count={activeFilterCount} facets={facets} counts={counts} />
      {state.tab !== 'nights' && onUpload && (
        // Quiet, like View and Filters: the banner's Add observation is the page's one accent button.
        // Not on Subframes: an uploaded picture is not a sub-frame, and that tab is for working through them.
        <button
          type="button"
          onClick={onUpload}
          className={`${TOOLBAR_BTN} h-10 ${toolbarIdle(isDark)}`}
        >
          <ImagePlus className="h-4 w-4" />
          {t('objectMedia.toolbar.addImage')}
        </button>
      )}
    </div>
  );
}

/** One removable chip per active filter, under the tab row. */
export function MediaFilterChips({ state, update, clearFilters, facets, hideNight = false }: Pick<Props, 'state' | 'update' | 'clearFilters' | 'facets'> & {
  /** The page already names the night (one night of sub-frames, with its own heading and way back). */
  hideNight?: boolean;
}) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();

  const chips: ActiveChip[] = [];
  if (state.telescope) {
    chips.push({
      key: 'telescope',
      label: facets?.telescopes.find(s => s.id === state.telescope)?.name ?? t('objectMedia.filters.telescope'),
      clear: () => update({ telescope: '' }),
    });
  }
  if (state.filter) chips.push({ key: 'filter', label: state.filter, clear: () => update({ filter: '' }) });
  if (state.format) chips.push({ key: 'format', label: state.format, clear: () => update({ format: '' }) });
  if (state.night && !hideNight) {
    chips.push({
      key: 'night',
      label: formatDate(new Date(`${state.night}T12:00:00`), { year: 'numeric', month: 'short', day: 'numeric' }),
      clear: () => update({ night: '' }),
    });
  }
  if (state.favorites) chips.push({ key: 'favorites', label: t('objectMedia.filters.favoritesOnly'), clear: () => update({ favorites: false }) });

  return (
    <ActiveFilterChips
      chips={chips}
      isDark={isDark}
      removeLabel={name => t('objectMedia.filters.remove', { name })}
      clearAllLabel={t('objectMedia.filters.clear')}
      onClearAll={clearFilters}
    />
  );
}

/** Group by and sort, as pills in the same "View" popover the Library uses. */
function ViewPopover({ state, update, size, onSizeChange, nightsLayout = 'list', onNightsLayoutChange, tileSizeApplies = true, hasPanels = false }: Pick<Props, 'state' | 'update' | 'size' | 'onSizeChange' | 'nightsLayout' | 'onNightsLayoutChange' | 'tileSizeApplies'> & { hasPanels?: boolean }) {
  const { t } = useTranslation('library');
  const sun = useSunWording();
  const { isDark } = useTheme();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, () => setOpen(false), { enabled: open, closeOnEscape: true });
  // The Nights tab is a list of nights, not a grid of files: its only choices are the layout and the order.
  const nights = state.tab === 'nights';
  const showsTiles = !nights;
  // Tile size is a display preference, so it resets with the rest but doesn't light the dot.
  const custom = nights ? state.sort !== 'newest' || nightsLayout !== 'list' : state.group !== defaultGroupFor(state.tab) || state.sort !== 'newest';

  return (
    <div ref={ref} className="relative">
      <ToolbarButton
        icon={<SlidersHorizontal className="h-4 w-4" />}
        label={t('objectMedia.toolbar.view')}
        open={open}
        active={false}
        onClick={() => setOpen(o => !o)}
      />
      {custom && <span className="pointer-events-none absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-accent-400" aria-hidden="true" />}
      {open && (
        <div className={`${POPOVER_RIGHT} w-[22rem] max-w-[calc(100vw-2rem)] space-y-4 p-4 ${popoverSurface(isDark)}`}>
          <PopoverResetButton
            isDark={isDark}
            label={t('gallery.reset')}
            disabled={!custom && size === TILE_DEFAULT}
            onReset={() => { update({ group: defaultGroupFor(state.tab), sort: 'newest' }); onSizeChange(TILE_DEFAULT); onNightsLayoutChange?.('list'); }}
          />
          {nights ? (
            <FilterSection title={t('objectMedia.toolbar.layout')} isDark={isDark}>
              {(['list', 'grid'] as const).map(id => (
                <Pill kind="choice" key={id} active={nightsLayout === id} isDark={isDark} onClick={() => onNightsLayoutChange?.(id)}>
                  {t(`objectMedia.nightsLayout.${id}`)}
                </Pill>
              ))}
            </FilterSection>
          ) : (
            <FilterSection title={t('objectMedia.toolbar.groupBy')} isDark={isDark}>
              {/* Panel only means something for a mosaic's frames. */}
              {MEDIA_GROUPS.filter(id => id !== 'panel' || hasPanels || state.group === 'panel').map(id => (
                <Pill kind="choice" key={id} active={state.group === id} isDark={isDark} onClick={() => update({ group: id })}>
                  {t(`objectMedia.groupBy.${id}`, sun)}
                </Pill>
              ))}
            </FilterSection>
          )}
          <FilterSection title={t('objectMedia.toolbar.sort')} isDark={isDark}>
            {MEDIA_SORTS.filter(id => !nights || id !== 'time').map(id => (
              <Pill kind="choice" key={id} active={state.sort === id} isDark={isDark} onClick={() => update({ sort: id })}>
                {t(`objectMedia.sort.${id}`)}
              </Pill>
            ))}
          </FilterSection>
          {showsTiles && <FilterSection title={t('objectMedia.toolbar.tileSize')} isDark={isDark}>
            <div className={`flex w-full items-center gap-2 ${tileSizeApplies ? '' : 'opacity-50'}`}>
              <Grid3x3 className={`h-4 w-4 ${isDark ? 'text-slate-500' : 'text-slate-400'}`} />
              <input
                type="range"
                min={TILE_MIN}
                max={TILE_MAX}
                step={TILE_STEP}
                value={size}
                onChange={e => onSizeChange(Number(e.target.value))}
                disabled={!tileSizeApplies}
                aria-label={t('objectMedia.toolbar.tileSize')}
                aria-describedby={tileSizeApplies ? undefined : 'tile-size-unused'}
                className="flex-1 cursor-pointer accent-accent-500 disabled:cursor-not-allowed"
              />
              <LayoutGrid className={`h-4 w-4 ${isDark ? 'text-slate-500' : 'text-slate-400'}`} />
            </div>
            {!tileSizeApplies && (
              <p id="tile-size-unused" className={`mt-1.5 w-full text-[0.6875rem] leading-snug ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
                {t('objectMedia.toolbar.tileSizeUnused')}
              </p>
            )}
          </FilterSection>}
        </div>
      )}
    </div>
  );
}

function FilterPopover({ state, update, clearFilters, count, facets, counts }: {
  state: MediaViewState;
  update: (patch: Partial<MediaViewState>) => void;
  clearFilters: () => void;
  count: number;
  facets: ObjectMedia['facets'] | undefined;
  counts: MediaCounts | undefined;
}) {
  const { t } = useTranslation('library');
  const sun = useSunWording();
  const { isDark, isNight } = useTheme();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, () => setOpen(false), { enabled: open, closeOnEscape: true });

  // A facet with a single value cannot change what you see, so it is not offered
  // (unless it is the one currently selected, which must stay removable).
  const telescopes = (facets?.telescopes.length ?? 0) > 1 || state.telescope ? facets?.telescopes ?? [] : [];
  const lightFilters = (facets?.filters.length ?? 0) > 1 || state.filter ? facets?.filters ?? [] : [];
  const formats = (facets?.formats.length ?? 0) > 1 || state.format ? facets?.formats ?? [] : [];
  const nights = (facets?.nights.length ?? 0) > 1 || state.night ? facets?.nights ?? [] : [];
  // Frames are not favorited, so Subframes has nothing to narrow by it (unless the filter is somehow already on).
  const showFavorites = state.favorites || (counts?.all ?? 0) > 0;
  const countStyle = 'tabular-nums opacity-60';

  return (
    <div ref={ref} className="relative">
      <ToolbarButton
        icon={<Filter className="h-4 w-4" />}
        label={t('objectMedia.toolbar.filters')}
        open={open}
        active={count > 0}
        badge={count}
        onClick={() => setOpen(o => !o)}
      />
      {open && (
        <div className={`${POPOVER_RIGHT} max-h-[75vh] w-[22rem] max-w-[calc(100vw-2rem)] space-y-4 overflow-y-auto p-4 ${popoverSurface(isDark)}`}>
          <PopoverResetButton isDark={isDark} label={t('gallery.reset')} disabled={count === 0} onReset={clearFilters} />

          {telescopes.length > 0 && (
            <FilterSection title={t('objectMedia.filters.telescope')} isDark={isDark}>
              {telescopes.map(s => (
                <Pill key={s.id} active={state.telescope === s.id} isDark={isDark} onClick={() => update({ telescope: state.telescope === s.id ? '' : s.id })}>
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: nightSafeColor(s.color, isNight) }} />
                  {s.name}
                  <span className={countStyle}>{s.count}</span>
                </Pill>
              ))}
            </FilterSection>
          )}

          {lightFilters.length > 0 && (
            <FilterSection title={t('objectMedia.filters.lightFilter')} isDark={isDark}>
              {lightFilters.map(f => (
                <Pill key={f.value} active={state.filter === f.value} isDark={isDark} onClick={() => update({ filter: state.filter === f.value ? '' : f.value })}>
                  {f.value}
                  <span className={countStyle}>{f.count}</span>
                </Pill>
              ))}
            </FilterSection>
          )}

          {formats.length > 0 && (
            <FilterSection title={t('objectMedia.filters.format')} isDark={isDark}>
              {formats.map(f => (
                <Pill key={f.value} active={state.format === f.value} isDark={isDark} onClick={() => update({ format: state.format === f.value ? '' : f.value })}>
                  {f.value}
                  <span className={countStyle}>{f.count}</span>
                </Pill>
              ))}
            </FilterSection>
          )}

          {nights.length > 0 && (
            <FilterSection title={t('objectMedia.filters.night', sun)} isDark={isDark}>
              <div className="flex max-h-40 w-full flex-wrap gap-1.5 overflow-y-auto">
                {nights.map(n => (
                  <Pill key={n.date} active={state.night === n.date} isDark={isDark} onClick={() => update({ night: state.night === n.date ? '' : n.date })}>
                    {formatDate(new Date(`${n.date}T12:00:00`), { year: 'numeric', month: 'short', day: 'numeric' })}
                    <span className={countStyle}>{n.count}</span>
                  </Pill>
                ))}
              </div>
            </FilterSection>
          )}

          {showFavorites && (
            <FilterSection title={t('objectMedia.filters.favorites')} isDark={isDark}>
              <Pill active={state.favorites} isDark={isDark} onClick={() => update({ favorites: !state.favorites })}>
                <Star className={`h-3.5 w-3.5 ${state.favorites ? 'fill-current' : ''}`} />
                {t('objectMedia.filters.favoritesOnly')}
              </Pill>
            </FilterSection>
          )}
        </div>
      )}
    </div>
  );
}
