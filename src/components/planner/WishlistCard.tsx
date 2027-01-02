/**
 * One wishlist target in the full page's grid. It is the Explore card's shape
 * (picture with the name over it, a flat row of facts, one schedule action) so
 * the same object looks the same on both tabs. This is a management surface as
 * much as a browse one, so priority and schedule stay visible without a hover,
 * and only the remove button and select checkbox stay hover/selection-gated.
 */
import { memo, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { CalendarPlus, Check, ChevronDown, Compass, Crosshair, Ellipsis, Hourglass, Map as MapIcon, Telescope, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { IntegrationRemainingChips } from './IntegrationRemainingChips';
import { Tip } from '../ui/Tip';
import { formatObjectName } from '../../lib/utils';
import { exploreCategoryForType } from '../../lib/exploreCategory';
import { getCatalogThumbnailUrl } from '../../lib/catalogImage';
import { formatHm } from '../../lib/timeFormat';
import { formatPlannerDate } from '../../lib/nightWindow';
import { formatDuration } from '../../lib/plannerNight';
import { useClickOutside } from '../../hooks/useClickOutside';
import { BestImagingChart } from '../ui/BestImagingChart';
import { computeBestImagingWindow } from '../../lib/bestImagingWindow';
import { useActiveWindowPrefs } from '../../hooks/useActiveWindowPrefs';
import { WISHLIST_PRIORITIES, type WishlistItem, type WishlistPriority } from '../../lib/api/wishlist';
import { searchDsoCatalog, type PlannerTarget } from '../../lib/api/planner';
import { usePopupKeys } from '../../hooks/usePopupKeys';
import { CatalogPicture } from '../ui/CatalogPicture';

const PRIORITY_DOT: Record<WishlistPriority, string> = {
  high: 'bg-red-500',
  medium: 'bg-amber-500',
  low: 'bg-slate-400',
};
const PRIORITY_LABEL_KEY: Record<WishlistPriority, string> = {
  high: 'wishlistPanel.priorityHigh',
  medium: 'wishlistPanel.priorityMedium',
  low: 'wishlistPanel.priorityLow',
};

interface Props {
  item: WishlistItem;
  target?: PlannerTarget;
  isImaged: boolean;
  isScheduled: boolean;
  /** "22:30–00:00" for the block this object has tonight, so the card says where it landed. */
  scheduledLabel?: string;
  onPlanAnotherNight?: (item: WishlistItem) => void;
  /** Minutes "Plan tonight" will book (the goal's remaining time, else the default), for the button's tooltip. */
  planMinutes?: number;
  /** Opens the detail view in its goal editor. Omitted for a viewer who cannot edit goals. */
  onEditGoals?: (item: WishlistItem) => void;
  selected: boolean;
  observerTimezone?: string;
  observerLat: number | null;
  observerLon: number | null;
  minAlt: number;
  isDark: boolean;
  isNight: boolean;
  isSpace: boolean;
  onOpen: (id: string) => void;
  onToggleSelected: (id: string) => void;
  onSetPriority: (id: string, priority: WishlistPriority) => void;
  onRemove: (id: string) => void;
  onQuickAdd?: (target: PlannerTarget) => void;
}

export const WishlistCard = memo(function WishlistCard({
  item,
  target,
  isImaged,
  isScheduled,
  scheduledLabel,
  onPlanAnotherNight,
  planMinutes,
  onEditGoals,
  selected,
  observerTimezone,
  observerLat,
  observerLon,
  minAlt,
  isDark,
  isNight,
  isSpace,
  onOpen,
  onToggleSelected,
  onSetPriority,
  onRemove,
  onQuickAdd,
}: Props) {
  const { t } = useTranslation('planner');
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuPanelRef = useRef<HTMLDivElement>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  useClickOutside(menuRef, () => setMenuOpen(false), { enabled: menuOpen, closeOnEscape: true });
  const onMenuKeyDown = usePopupKeys({ open: menuOpen, containerRef: menuPanelRef, triggerRef: menuTriggerRef, onClose: () => setMenuOpen(false) });
  const [priorityOpen, setPriorityOpen] = useState(false);
  const priorityRef = useRef<HTMLDivElement>(null);
  const priorityMenuRef = useRef<HTMLDivElement>(null);
  const priorityTriggerRef = useRef<HTMLButtonElement>(null);
  useClickOutside(priorityRef, () => setPriorityOpen(false), { enabled: priorityOpen, closeOnEscape: true });
  const onPriorityKeyDown = usePopupKeys({ open: priorityOpen, containerRef: priorityMenuRef, triggerRef: priorityTriggerRef, onClose: () => setPriorityOpen(false) });
  // The Explore tile this object is listed under, for "Find similar".
  const similarCategory = exploreCategoryForType(item.type);
  const { t: tCatalogs } = useTranslation('catalogs');
  const border = isDark ? 'border-slate-800' : 'border-slate-200';
  const subtle = isDark ? 'text-slate-400' : 'text-slate-600';
  // The night this schedules into if you click it: whichever night `target`
  // was computed for (tonight on the standalone page, or whatever night the
  // Planner popup currently has open). Spelled out in the tooltip since the
  // button itself never asks.
  const scheduleNightLabel = target?.maxAltTime ? formatPlannerDate(new Date(target.maxAltTime)) : null;

  const altColor = target == null ? undefined
    : target.maxAlt >= 60 ? (isDark ? 'text-emerald-500' : 'text-emerald-700')
    : target.maxAlt >= 30 ? (isDark ? 'text-slate-200' : 'text-slate-700')
    : 'text-amber-500';

  const risesAt = target?.risesAt ? new Date(target.risesAt) : null;
  const setsAt = target?.setsAt ? new Date(target.setsAt) : null;
  const windowLabel = risesAt && setsAt
    ? `${formatHm(risesAt, observerTimezone)}–${formatHm(setsAt, observerTimezone)}`
    : '–';
  const durationMs = risesAt && setsAt ? setsAt.getTime() - risesAt.getTime() : 0;
  const durationValue = durationMs > 0 ? formatDuration(durationMs / 60_000) : '–';

  // Coordinates for the "when is this actually visible" chart below. Free from
  // tonight's target when the object is up tonight; otherwise the same by-id
  // catalog lookup WishlistObjectModal does, under the same query key so
  // opening the card reuses the answer instead of asking again.
  const coordsQuery = useQuery({
    queryKey: ['dso-lookup', item.objectId],
    queryFn: () => searchDsoCatalog(item.objectId, 5),
    enabled: !target,
    staleTime: 5 * 60_000,
  });
  const resolvedEntry = coordsQuery.data?.results.find(r => r.id === item.objectId);
  const ra = target?.ra ?? resolvedEntry?.ra ?? null;
  const dec = target?.dec ?? resolvedEntry?.dec ?? null;

  // Only worth computing for an object that is NOT up tonight, which is exactly
  // the card state this fills in; a card with a target shows stats instead.
  // Cheap either way: 12 monthly night windows at 15-minute sampling measures
  // at under a millisecond.
  const hasLocation = observerLat != null && observerLon != null;
  const windowPrefs = useActiveWindowPrefs();
  const bestWindow = useMemo(
    () => (!target && hasLocation && ra != null && dec != null
      ? computeBestImagingWindow(ra, dec, observerLat, observerLon, minAlt, observerTimezone, windowPrefs)
      : null),
    [target, hasLocation, ra, dec, observerLat, observerLon, minAlt, observerTimezone, windowPrefs],
  );

  const hairline = isDark ? 'border-slate-800' : 'border-slate-200';
  const menuItem = `flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${isDark ? 'text-slate-200 hover:bg-slate-800' : 'text-slate-700 hover:bg-slate-100'}`;
  const facts = [item.type, item.constellation, !target && item.magnitude != null ? t('wishlistPanel.mag', { value: item.magnitude.toFixed(1) }) : null]
    .filter(Boolean).join(' · ');

  return (
    <div
      onClick={() => onOpen(item.id)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter') onOpen(item.id); }}
      className={`group flex h-full cursor-pointer flex-col overflow-hidden rounded-2xl border ${border} ${
        isDark ? 'bg-slate-900 hover:border-slate-700' : 'bg-white hover:shadow-md'
      } transition`}
    >
      <div className="relative aspect-[16/10] shrink-0 overflow-hidden bg-slate-950">
        <CatalogPicture
          src={getCatalogThumbnailUrl(item.objectId, item.majorAxisArcmin)}
          alt=""
          loading="lazy"
          className={`h-full w-full object-cover transition ${!target ? 'opacity-80' : ''}`}
        />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/85 via-black/35 to-transparent" />

        <div className="absolute left-2.5 top-2.5 flex items-center gap-1.5">
          {/* Selection: a quiet box that appears on hover or focus, and stays once checked. */}
          <button
            type="button"
            role="checkbox"
            aria-checked={selected}
            aria-label={t('wishlistPanel.selectItem', { name: item.name })}
            onClick={(e) => { e.stopPropagation(); onToggleSelected(item.id); }}
            className={`flex h-5 w-5 items-center justify-center rounded-lg border transition focus-visible:opacity-100 ${
              selected
                ? 'border-white bg-white text-slate-900 opacity-100'
                : 'border-white/60 bg-black/40 text-transparent opacity-100 hover:border-white sm:opacity-0 sm:group-hover:opacity-100 sm:touch:opacity-100'
            }`}
          >
            <Check className="h-3 w-3" strokeWidth={3} />
          </button>
          <span className="on-dark inline-flex items-center gap-1.5 rounded-full bg-slate-950/70 px-2 py-0.5 text-[0.6875rem] font-medium text-white ring-1 ring-inset ring-white/15">
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${target ? 'bg-emerald-400' : 'bg-slate-500'}`} aria-hidden="true" />
            {target ? tCatalogs('explore.visibility.tonight') : t('wishlistPanel.notVisibleTonight')}
          </span>
          {isScheduled && (
            <Tip
              text={scheduledLabel ? t('wishlistPanel.scheduledAt', { range: scheduledLabel }) : undefined}
              describe={false}
              className="inline-flex"
            >
              <span className="on-dark inline-flex items-center gap-1 rounded-full bg-slate-950/70 px-2 py-0.5 text-[0.6875rem] font-medium text-emerald-300 ring-1 ring-inset ring-white/15">
                <Check className="h-3 w-3" strokeWidth={3} />
                {scheduledLabel ?? t('wishlistPanel.scheduled')}
              </span>
            </Tip>
          )}
        </div>

        {/* The goal's remaining time rides on the picture, so the card body is the same height for every object
            and a row of cards lines up. Clicking it opens the goal editor. */}
        <div className="absolute right-2.5 top-2.5 flex max-w-[65%] flex-wrap items-center justify-end gap-1.5">
          <Tip
            text={t('wishlistPanel.editGoalTitle', { name: item.name })}
            describe={false}
            className="inline-flex has-[button:empty]:hidden"
          >
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); if (onEditGoals) onEditGoals(item); else onOpen(item.id); }}
              aria-label={t('wishlistPanel.editGoalTitle', { name: item.name })}
              className="flex flex-wrap items-center justify-end gap-1 rounded-full empty:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            >
              <IntegrationRemainingChips objectId={item.objectId} isDark={isDark} tone="block" />
            </button>
          </Tip>
          {isImaged && (
            <Tip text={t('wishlistObjectModal.imaged')} describe={false} className="inline-flex shrink-0">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-950/70 text-white/90 ring-1 ring-inset ring-white/15">
                <Telescope className="h-3 w-3" />
              </span>
            </Tip>
          )}
        </div>

        <div className="absolute inset-x-3 bottom-2.5">
          <div className="truncate font-display text-base font-semibold leading-tight text-white drop-shadow">{formatObjectName(item.objectId, item.name)}</div>
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-2.5 p-3">
        <div className="flex items-center gap-2">
          <div className={`min-w-0 flex-1 truncate text-xs ${subtle}`}>{facts}</div>
          {/* One pill for the current priority; the other two are a click away, not eighteen buttons on six cards. */}
          <div ref={priorityRef} className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              ref={priorityTriggerRef}
              onClick={() => setPriorityOpen(o => !o)}
              aria-haspopup="menu"
              aria-expanded={priorityOpen}
              aria-label={t('wishlistPanel.priorityMenu', { priority: t(PRIORITY_LABEL_KEY[item.priority]) })}
              className={`flex items-center gap-1 rounded-full py-0.5 pl-2 pr-1.5 text-[0.6875rem] font-medium transition ${
                isDark ? 'bg-slate-800 text-slate-200 hover:bg-slate-700' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${PRIORITY_DOT[item.priority]}`} aria-hidden="true" />
              {t(PRIORITY_LABEL_KEY[item.priority])}
              <ChevronDown className="h-3 w-3 opacity-60" aria-hidden />
            </button>
            {priorityOpen && (
              <div
                ref={priorityMenuRef}
                onKeyDown={onPriorityKeyDown}
                role="menu"
                className={`absolute right-0 top-full z-20 mt-1 w-32 rounded-xl border p-1 shadow-xl ${
                  isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'
                }`}
              >
                {WISHLIST_PRIORITIES.map(p => (
                  <button
                    key={p}
                    role="menuitemradio"
                    aria-checked={item.priority === p}
                    onClick={() => { setPriorityOpen(false); onSetPriority(item.id, p); }}
                    className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                      item.priority === p
                        ? isDark ? 'bg-slate-800 text-slate-100' : 'bg-slate-100 text-slate-900'
                        : isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${PRIORITY_DOT[p]}`} aria-hidden="true" />
                    {t(PRIORITY_LABEL_KEY[p])}
                    {item.priority === p && <Check className="ml-auto h-3 w-3" />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        {/* Everything below sits at the bottom of the card, so a row of cards lines up
            whether or not an object has an extra chip above. */}
        <div className="mt-auto space-y-2.5">
          {target ? (
            <dl className={`grid grid-cols-2 gap-x-3 gap-y-2 border-t pt-2.5 ${hairline}`}>
              {[
                { label: t('wishlistPanel.maxAlt'), value: <span className={altColor}>{Math.round(target.maxAlt)}°</span> },
                { label: t('wishlistPanel.window'), value: <span className="tabular-nums">{windowLabel}</span> },
                { label: t('wishlistPanel.duration'), value: durationValue },
                { label: t('wishlistPanel.magnitude'), value: item.magnitude != null ? item.magnitude.toFixed(1) : '–' },
              ].map(st => (
                <div key={st.label} className="min-w-0">
                  <dt className="text-[0.625rem] font-semibold uppercase tracking-[0.12em] text-slate-500">{st.label}</dt>
                  <dd className={`font-display break-words text-xs font-semibold tabular-nums ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>{st.value}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <div className={`border-t pt-2.5 ${hairline}`}>
              {/* The chip on the picture already says it is not up tonight; the follow-up ("so when is it?") is
                  answered here, in place: the season in words, and the shape of the year as a chart. */}
              {bestWindow?.windowStart && bestWindow.windowEnd && (
                <p className={`text-[0.625rem] font-semibold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                  {bestWindow.windowStart === bestWindow.windowEnd
                    ? tCatalogs('catalogObjectModal.bestSingle', { date: bestWindow.windowStart })
                    : tCatalogs('catalogObjectModal.bestRange', { start: bestWindow.windowStart, end: bestWindow.windowEnd })}
                </p>
              )}
              {/* An object that never clears the observer's minimum altitude has no season to chart, and one that never
                  rises at all draws twelve zero-height bars, i.e. an empty box. Say it in words instead. */}
              {bestWindow && !bestWindow.everVisible ? (
                <p className={`mt-1 text-[0.625rem] ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
                  {t('wishlistPanel.neverAboveMinimum', { deg: minAlt })}
                </p>
              ) : bestWindow ? (
                <div className="mt-1.5">
                  <BestImagingChart
                    compact
                    months={bestWindow.months}
                    windowStart={bestWindow.windowStart}
                    windowEnd={bestWindow.windowEnd}
                    minAlt={minAlt}
                    isDark={isDark}
                    isNight={isNight}
                    isSpace={isSpace}
                  />
                </div>
              ) : null}
            </div>
          )}

          {item.notes && (
            <p className={`truncate text-[0.6875rem] italic ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>{item.notes}</p>
          )}

          <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
            {target && onQuickAdd ? (
              <Tip
                text={planMinutes ? t('wishlistPanel.planTonightTitle', { length: formatDuration(planMinutes) }) : scheduleNightLabel ? t('wishlistPanel.scheduleAtHighestOn', { date: scheduleNightLabel }) : t('wishlistPanel.scheduleAtHighest')}
                describe={false}
                className="inline-flex min-w-0 flex-1"
              >
                <button
                  type="button"
                  onClick={() => onQuickAdd(target)}
                  className={`flex h-[30px] w-full min-w-0 items-center justify-center gap-1 whitespace-nowrap rounded-lg px-2 text-xs font-medium ring-1 ring-inset transition ${
                    isDark ? 'text-slate-300 ring-slate-700 hover:bg-slate-800 hover:text-slate-100' : 'text-slate-600 ring-slate-200 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <CalendarPlus className="h-3.5 w-3.5" />
                  {isScheduled ? t('wishlistPanel.addAnother') : t('wishlistPanel.schedule')}
                </button>
              </Tip>
            ) : (
              <span className="flex-1" />
            )}
            <div ref={menuRef} className="relative shrink-0">
              <Tip text={t('wishlistPanel.cardActions', { name: item.name })} describe={false} className="inline-flex">
                <button
                  type="button"
                  ref={menuTriggerRef}
                  onClick={() => setMenuOpen(o => !o)}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  aria-label={t('wishlistPanel.cardActions', { name: item.name })}
                  className={`flex h-[30px] w-[30px] items-center justify-center rounded-lg ring-1 ring-inset transition ${
                    menuOpen
                      ? isDark ? 'bg-slate-800 text-slate-100 ring-slate-600' : 'bg-slate-100 text-slate-900 ring-slate-300'
                      : isDark ? 'text-slate-300 ring-slate-700 hover:bg-slate-800 hover:text-slate-100' : 'text-slate-600 ring-slate-200 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Ellipsis className="h-4 w-4" />
                </button>
              </Tip>
              {menuOpen && (
                <div
                  ref={menuPanelRef}
                  onKeyDown={onMenuKeyDown}
                  role="menu"
                  className={`absolute bottom-full right-0 z-20 mb-1.5 w-52 rounded-xl border p-1 shadow-xl ${
                    isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'
                  }`}
                >
                  <button
                    role="menuitem"
                    className={menuItem}
                    aria-label={t('wishlistPanel.openInPlanner', { name: item.name })}
                    onClick={() => { setMenuOpen(false); navigate('/planner', { state: { searchQuery: item.objectId } }); }}
                  >
                    <Crosshair className="h-3.5 w-3.5" />
                    {tCatalogs('catalogObjectModal.openInPlanner')}
                  </button>
                  <button
                    role="menuitem"
                    className={menuItem}
                    aria-label={t('wishlistPanel.openInSkyMapNamed', { name: item.name })}
                    onClick={() => {
                      setMenuOpen(false);
                      // The map's back button returns to this page, with its tab and filters.
                      navigate(`/sky?object=${encodeURIComponent(item.objectId)}`, { state: { from: `${location.pathname}${location.search}` } });
                    }}
                  >
                    <MapIcon className="h-3.5 w-3.5" />
                    {t('wishlistPanel.openInSkyMap')}
                  </button>
                  {onEditGoals && (
                    <button
                      role="menuitem"
                      className={menuItem}
                      onClick={() => { setMenuOpen(false); onEditGoals(item); }}
                    >
                      <Hourglass className="h-3.5 w-3.5" />
                      {t('wishlistPanel.setGoal')}
                    </button>
                  )}
                  {onPlanAnotherNight && (
                    <button
                      role="menuitem"
                      className={menuItem}
                      onClick={() => { setMenuOpen(false); onPlanAnotherNight(item); }}
                    >
                      <CalendarPlus className="h-3.5 w-3.5" />
                      {t('wishlistPanel.planAnotherNight')}
                    </button>
                  )}
                  {similarCategory && (
                    <button
                      role="menuitem"
                      className={menuItem}
                      aria-label={t('wishlistPanel.findSimilar', { name: item.name })}
                      onClick={() => { setMenuOpen(false); navigate(`/explore/${similarCategory}`); }}
                    >
                      <Compass className="h-3.5 w-3.5" />
                      {t('wishlistPanel.findSimilarShort')}
                    </button>
                  )}
                  <button
                    role="menuitem"
                    className={`${menuItem} ${isDark ? 'hover:!text-red-400' : 'hover:!text-red-600'}`}
                    aria-label={t('wishlistPanel.remove', { name: item.name })}
                    onClick={() => { setMenuOpen(false); onRemove(item.id); }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {t('wishlistObjectModal.removeFromWishlist')}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
