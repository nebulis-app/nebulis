/**
 * The wishlist's toolbar (search/sort/bulk actions) and row list. Shared by
 * `WishlistModal` (a small popup opened from the Planner) and the full
 * `/wishlist` page (reached via the modal's expand button, or directly from
 * the top nav, where it is on by default) — the list itself doesn't care which
 * chrome it's sitting in.
 *
 * Clicking a row opens `WishlistObjectModal` with the same full-detail view
 * regardless of which chrome hosts this list, with prev/next over the
 * currently sorted/filtered order.
 */
import { useMemo, useState } from 'react';
import { Tip } from '../ui/Tip';
import { Checkbox } from '../ui/Checkbox';
import { ArrowUp, CalendarPlus, Check, Search, Sparkles, Star, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { IntegrationRemainingChips } from './IntegrationRemainingChips';
import { formatObjectName } from '../../lib/utils';
import { getCatalogThumbnailUrl } from '../../lib/catalogImage';
import { formatHm } from '../../lib/timeFormat';
import { formatPlannerDate } from '../../lib/nightWindow';
import { useLibraryIdByObjectId } from '../../hooks/useLibraryIdByObjectId';
import type { WishlistItem, WishlistPriority } from '../../lib/api/wishlist';
import type { PlannerTarget } from '../../lib/api/planner';
import { WishlistObjectModal } from './WishlistObjectModal';
import { WishlistCard } from './WishlistCard';
import { useAuth } from '../../contexts/AuthContext';
import { choiceSelected, toolbarIdle } from '../filters/selection';
import { SortMenu } from '../filters/SortMenu';
import { ViewMenu } from '../filters/ViewMenu';
import { CatalogPicture } from '../ui/CatalogPicture';

const FILTER_MIN_ITEMS = 12;

export interface WishlistListProps {
  items: WishlistItem[];
  /** 'list' (default): compact rows, used by the popup where space is tight.
   *  'grid': picture-forward cards that fill the available width, used by
   *  the full wishlist on Explore. */
  layout?: 'list' | 'grid';
  /** Given only by a page that lets the person pick the layout: the toolbar then shows one View button
   *  (layout and order) instead of Sort, and nothing sticks (a page has the main nav above it). */
  onLayoutChange?: (next: 'list' | 'grid') => void;
  /** Tonight's observable targets, used to say which wishlist items are up
   *  tonight and to feed "add to plan" real coordinates. An item not in here
   *  either isn't visible tonight or the site/night hasn't loaded yet. */
  targets: PlannerTarget[];
  /** The wishlist itself has not arrived, so `items` is `[]` without meaning "nothing on your wishlist". */
  itemsPending?: boolean;
  /** Tonight's targets have not arrived, so an item missing from `targets` is not yet known to be
   *  invisible: no "Not visible tonight" and no "Add 0 to tonight's plan" until they do. */
  targetsPending?: boolean;
  /** Object ids already on tonight's timeline, so a scheduled item shows a
   *  check instead of an add button. */
  scheduledIds: Set<string>;
  /** When each scheduled object is on the night ("22:30–00:00"), shown on a grid card so it says where its block landed. */
  scheduledTimes?: Map<string, string>;
  /** Opens a night picker for one item; adds "Plan another night…" to a grid card's menu. */
  onPlanAnotherNight?: (item: WishlistItem) => void;
  /** How long "Plan tonight" will book for an object (its goal's remaining time, else the default), in minutes. */
  planMinutesFor?: (objectId: string) => number;
  observerLat: number | null;
  observerLon: number | null;
  minAlt: number;
  /** Tonight's moon illumination (0-100), threaded to WishlistObjectModal's
   *  altitude chart for its moon interference strip. */
  moonIllumination?: number;
  observerTimezone?: string;
  isDark: boolean;
  isNight: boolean;
  isSpace: boolean;
  onSetPriority: (id: string, priority: WishlistPriority) => void;
  onSetNotes: (id: string, notes: string) => void;
  onRemove: (id: string) => void;
  /** Schedule one target at its highest free point tonight. Undefined when
   *  there's no night window to schedule into, in which case the per-row
   *  schedule button is omitted rather than shown disabled. */
  onQuickAdd?: (target: PlannerTarget) => void;
  /** Schedule every wishlist item that's visible tonight and not already
   *  scheduled, in one pass. */
  onAddAllVisibleToPlan: (items: WishlistItem[]) => void;
  /** Tonight's plan could not be read, so nothing is offered that would be placed as if the night were free. */
  planUnknown?: boolean;
  addingAll: boolean;
  /** Extra controls at the right end of the toolbar, after "Add to plan"
   *  (the Explore tab puts its Import / Export menu here). */
  toolbarEnd?: React.ReactNode;
}

type SortKey = 'priority' | 'name' | 'magnitude' | 'added';

const PRIORITY_RANK: Record<WishlistPriority, number> = { high: 0, medium: 1, low: 2 };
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
const SORT_LABEL_KEY: Record<SortKey, string> = {
  priority: 'wishlistPanel.sortPriority',
  name: 'wishlistPanel.sortName',
  magnitude: 'wishlistPanel.sortMagnitude',
  added: 'wishlistPanel.sortAdded',
};
const SORT_ORDER: readonly SortKey[] = ['priority', 'name', 'magnitude', 'added'];

function normalize(s: string): string {
  return s.toLowerCase().replace(/\s+/g, '');
}

function matchesQuery(item: WishlistItem, needle: string): boolean {
  const n = normalize(needle);
  return [item.objectId, item.name, item.type, item.constellation ?? '']
    .some(field => normalize(field).includes(n));
}

export function WishlistList({
  items,
  layout = 'list',
  onLayoutChange,
  targets,
  itemsPending = false,
  targetsPending = false,
  scheduledIds,
  scheduledTimes,
  onPlanAnotherNight,
  planMinutesFor,
  observerLat,
  observerLon,
  minAlt,
  moonIllumination,
  observerTimezone,
  isDark,
  isNight,
  isSpace,
  onSetPriority,
  onSetNotes,
  onRemove,
  onQuickAdd,
  onAddAllVisibleToPlan,
  planUnknown = false,
  addingAll,
  toolbarEnd,
}: WishlistListProps) {
  const { t } = useTranslation('planner');
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('priority');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  // Set when the card's "Set goal" opened the detail view, so it lands in the goal editor; cleared on any other open.
  const [editGoals, setEditGoals] = useState(false);
  const { isAdmin } = useAuth();
  const openItemById = (id: string | null) => { setEditGoals(false); setOpenId(id); };

  const targetsById = useMemo(() => {
    const map = new Map<string, PlannerTarget>();
    for (const target of targets) map.set(target.id, target);
    return map;
  }, [targets]);

  // Which wishlist objects have already been imaged, so a row can badge it and
  // the detail modal can offer "View observations" instead of just "Plan".
  // A wishlist entry's objectId is always the canonical catalog id.
  const libraryIdByObjectId = useLibraryIdByObjectId();

  const visibleTonightItems = useMemo(
    () => items.filter(i => targetsById.has(i.objectId)),
    [items, targetsById],
  );
  const schedulableTonight = useMemo(
    () => visibleTonightItems.filter(i => !scheduledIds.has(i.objectId)),
    [visibleTonightItems, scheduledIds],
  );

  const filtered = useMemo(() => {
    const needle = search.trim();
    return needle ? items.filter(i => matchesQuery(i, needle)) : items;
  }, [items, search]);

  const sorted = useMemo(() => {
    const copy = [...filtered];
    switch (sortKey) {
      case 'name':
        copy.sort((a, b) => formatObjectName(a.objectId, a.name).localeCompare(formatObjectName(b.objectId, b.name)));
        break;
      case 'magnitude':
        copy.sort((a, b) => (a.magnitude ?? Infinity) - (b.magnitude ?? Infinity));
        break;
      case 'added':
        copy.sort((a, b) => b.addedAt.localeCompare(a.addedAt));
        break;
      case 'priority':
      default:
        copy.sort((a, b) => {
          const rank = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
          return rank !== 0 ? rank : b.addedAt.localeCompare(a.addedAt);
        });
        break;
    }
    return copy;
  }, [filtered, sortKey]);

  const allFilteredSelected = sorted.length > 0 && sorted.every(i => selected.has(i.id));
  const openIndex = openId ? sorted.findIndex(i => i.id === openId) : -1;
  const openItem = openIndex >= 0 ? sorted[openIndex] : null;

  function toggleSelected(id: string) {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    setSelected(allFilteredSelected ? new Set() : new Set(sorted.map(i => i.id)));
  }

  function removeSelected() {
    for (const id of selected) onRemove(id);
    setSelected(new Set());
  }

  const [filterFocused, setFilterFocused] = useState(false);
  const subtle = isDark ? 'text-slate-400' : 'text-slate-600';
  const hasItems = items.length > 0;
  // A short list is all on screen already; a filter box above six cards is noise. It stays while the person is in it,
  // so emptying the box does not pull the field out from under the cursor, and while a filter is typed so it can be cleared.
  const showFilter = items.length >= FILTER_MIN_ITEMS || search !== '' || filterFocused;
  const border = isDark ? 'border-slate-800' : 'border-slate-200';

  return (
    <div>
      {/* Toolbar. Not sticky: this list tops out around a few dozen items, so
          scrolling it away with the rest of the body (the same tradeoff
          CatalogPlanModal's simpler slider-then-list body already makes) beats
          the extra layout machinery a pinned header needs in both the modal
          and the plain page this component renders inside of. "Select all"
          lives here now instead of as its own row above the grid, so the
          toolbar is the one place bulk actions live. */}
      <div className={`pb-3 border-b ${border} flex flex-wrap items-center gap-2 ${
        layout === 'list' && !onLayoutChange ? `sticky top-0 z-10 pt-3 ${isDark ? 'bg-slate-900' : 'bg-white'}` : ''
      }`}>
        {hasItems && (
          <button
            type="button"
            role="checkbox"
            aria-checked={allFilteredSelected}
            onClick={toggleSelectAll}
            className={`inline-flex h-10 shrink-0 items-center gap-2 rounded-xl px-4 text-sm font-medium ring-1 ring-inset transition-colors ${
              allFilteredSelected ? `${choiceSelected(isDark)} ring-transparent` : toolbarIdle(isDark)
            }`}
          >
            {allFilteredSelected && <Check className="h-4 w-4" strokeWidth={3} />}
            {t('wishlistPanel.selectAll')}
          </button>
        )}
        {showFilter && (
          <div className="relative min-w-[160px] flex-1 sm:w-64 sm:flex-none">
            <Search className={`pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 ${subtle}`} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onFocus={() => setFilterFocused(true)}
              onBlur={() => setFilterFocused(false)}
              placeholder={t('wishlistPanel.searchPlaceholder')}
              aria-label={t('wishlistPanel.searchPlaceholder')}
              className={`h-10 w-full rounded-xl border pl-10 pr-3 text-sm outline-none transition ${
                isDark
                  ? 'border-slate-700 bg-slate-800/70 text-slate-100 placeholder:text-slate-500 focus:border-accent-500'
                  : 'border-slate-200 bg-white text-slate-900 placeholder:text-slate-500 focus:border-accent-500'
              }`}
            />
          </div>
        )}
        {hasItems && (onLayoutChange ? (
          <ViewMenu
            labels={{
              view: t('wishlistPanel.viewLabel'), button: t('wishlistPanel.viewButton'),
              layoutHeading: t('wishlistPanel.layoutHeading'), sortHeading: t('wishlistPanel.sortHeading'),
              grid: t('wishlistPanel.layoutGrid'), list: t('wishlistPanel.layoutList'),
            }}
            className="ml-auto"
            isDark={isDark}
            layout={layout}
            onLayoutChange={onLayoutChange}
            sort={sortKey}
            sortOptions={SORT_ORDER.map(key => ({ value: key, label: t(SORT_LABEL_KEY[key]) }))}
            onSortChange={setSortKey}
          />
        ) : (
          <SortMenu
            className="ml-auto"
            isDark={isDark}
            value={sortKey}
            options={SORT_ORDER.map(key => ({ value: key, label: t(SORT_LABEL_KEY[key]) }))}
            onChange={setSortKey}
            ariaLabel={`${t('wishlistPanel.sortLabel').replace(/:$/, '')}: ${t(SORT_LABEL_KEY[sortKey])}`}
          />
        ))}
        <div className={`flex items-center gap-2 ${hasItems ? '' : 'ml-auto'}`}>
          {selected.size > 0 && (
            <button
              onClick={removeSelected}
              className="inline-flex h-10 items-center gap-2 rounded-xl px-4 text-sm font-medium bg-red-500/15 text-red-400 hover:bg-red-500/25 transition"
            >
              <Trash2 className="h-4 w-4" />
              {t('wishlistPanel.removeSelected', { count: selected.size })}
            </button>
          )}
          {hasItems && !planUnknown && (
          <Tip
            text={!targetsPending && schedulableTonight.length === 0 ? t('wishlistPanel.nothingToAddTonight') : undefined}
            describe={false}
            className="inline-flex"
          >
            <button
              onClick={() => onAddAllVisibleToPlan(schedulableTonight)}
              disabled={schedulableTonight.length === 0 || addingAll || targetsPending}
              className="inline-flex h-10 items-center gap-2 rounded-xl px-4 text-sm font-semibold bg-action hover:bg-action-hover disabled:opacity-40 disabled:cursor-not-allowed text-action-ink transition"
            >
              <Sparkles className="h-4 w-4" />
              {addingAll
                ? t('wishlistPanel.addingAll')
                : targetsPending
                  ? t('wishlistPanel.checkingTonight')
                  : t('wishlistPanel.addAllVisibleTonight', { count: schedulableTonight.length })}
            </button>
          </Tip>
          )}
          {toolbarEnd}
        </div>
      </div>

      {/* List */}
      <div>
        {sorted.length === 0 ? (
          <div className={`text-center py-16 ${subtle}`}>
            <Star className="w-10 h-10 mx-auto mb-4 opacity-50" />
            <p className="text-sm max-w-sm mx-auto">
              {itemsPending ? '\u00a0' : items.length === 0 ? t('wishlistPanel.empty') : t('wishlistPanel.noSearchMatch')}
            </p>
            {!itemsPending && items.length === 0 && (
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                <Link
                  to="/catalogs"
                  className={`inline-flex h-10 items-center rounded-xl px-4 text-sm font-medium ring-1 ring-inset transition-colors ${toolbarIdle(isDark)}`}
                >
                  {t('wishlistPanel.openCatalogs')}
                </Link>
                <Link
                  to="/planner"
                  className={`inline-flex h-10 items-center rounded-xl px-4 text-sm font-medium ring-1 ring-inset transition-colors ${toolbarIdle(isDark)}`}
                >
                  {t('wishlistPanel.openPlanner')}
                </Link>
              </div>
            )}
          </div>
        ) : (
          <div className="pt-3">
            <div className={layout === 'grid' ? 'grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3 sm:gap-4' : 'space-y-2'}>
              {layout === 'grid' ? sorted.map(item => (
                <WishlistCard
                  key={item.id}
                  item={item}
                  target={targetsById.get(item.objectId)}
                  isImaged={libraryIdByObjectId.has(item.objectId)}
                  isScheduled={scheduledIds.has(item.objectId)}
                  scheduledLabel={scheduledTimes?.get(item.objectId)}
                  onPlanAnotherNight={onPlanAnotherNight}
                  selected={selected.has(item.id)}
                  observerTimezone={observerTimezone}
                  observerLat={observerLat}
                  observerLon={observerLon}
                  minAlt={minAlt}
                  isDark={isDark}
                  isNight={isNight}
                  isSpace={isSpace}
                  onOpen={openItemById}
                  planMinutes={planMinutesFor?.(item.objectId)}
                  onEditGoals={isAdmin ? (it) => { setEditGoals(true); setOpenId(it.id); } : undefined}
                  onToggleSelected={toggleSelected}
                  onSetPriority={onSetPriority}
                  onRemove={onRemove}
                  onQuickAdd={onQuickAdd}
                />
              )) : sorted.map(item => {
                const target = targetsById.get(item.objectId);
                const isScheduled = scheduledIds.has(item.objectId);
                const isImaged = libraryIdByObjectId.has(item.objectId);
                const peakAt = target?.maxAltTime ? formatHm(new Date(target.maxAltTime), observerTimezone) : null;
                // The night "Schedule" actually targets: whatever night `target`
                // was computed for (see WishlistCard's identical note).
                const scheduleNightLabel = target?.maxAltTime ? formatPlannerDate(new Date(target.maxAltTime)) : null;
                const meta = [item.type, item.constellation, item.magnitude != null ? t('wishlistPanel.mag', { value: item.magnitude.toFixed(1) }) : null]
                  .filter(Boolean).join(' · ');
                // One row per target: the popup is for picking tonight's targets. Priority is shown, not edited, and
                // notes and removal live in the detail view a click opens (and on the full Wishlist).
                return (
                  <div
                    key={item.id}
                    onClick={() => setOpenId(item.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => { if (e.key === 'Enter') setOpenId(item.id); }}
                    className={`rounded-xl border ${border} ${isDark ? 'bg-slate-900/60 hover:bg-slate-900' : 'bg-slate-50 hover:bg-slate-100'} cursor-pointer transition`}
                  >
                    <div className="flex items-center gap-3 px-3 py-2">
                      <Checkbox
                        ariaLabel={t('wishlistPanel.selectItem', { name: item.name })}
                        checked={selected.has(item.id)}
                        onChange={() => toggleSelected(item.id)}
                        inputProps={{ onClick: e => e.stopPropagation() }}
                        className="!m-0 !min-h-0 shrink-0"
                      />
                      <div className="relative shrink-0">
                        <CatalogPicture
                          src={getCatalogThumbnailUrl(item.objectId, item.majorAxisArcmin)}
                          alt=""
                          loading="lazy"
                          className={`w-10 h-10 rounded-lg object-cover bg-slate-800 ${!target ? 'opacity-80' : ''}`}
                        />
                        {isImaged && (
                          <Tip text={t('wishlistObjectModal.imaged')} describe={false} className="absolute -bottom-1 -right-1 inline-flex">
                            <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full bg-emerald-500 text-white ring-2 ring-slate-900">
                              <Check className="h-2 w-2" />
                            </span>
                          </Tip>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <Tip text={t(PRIORITY_LABEL_KEY[item.priority])} describe={false} className="inline-flex shrink-0">
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${PRIORITY_DOT[item.priority]}`}
                              role="img"
                              aria-label={t(PRIORITY_LABEL_KEY[item.priority])}
                            />
                          </Tip>
                          <span className="font-medium text-sm truncate">{formatObjectName(item.objectId, item.name)}</span>
                        </div>
                        <div className={`text-xs truncate ${subtle}`}>{item.notes ? `${meta} · ${item.notes}` : meta}</div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1 empty:hidden">
                          <IntegrationRemainingChips objectId={item.objectId} isDark={isDark} />
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {target ? (
                          <span className="hidden sm:flex items-center gap-1 text-[0.625rem] tabular-nums text-emerald-500">
                            <ArrowUp className="h-2.5 w-2.5" />
                            {peakAt ? t('wishlistPanel.visibleTonightAt', { deg: Math.round(target.maxAlt), time: peakAt }) : t('wishlistPanel.visibleTonight', { deg: Math.round(target.maxAlt) })}
                          </span>
                        ) : targetsPending ? null : (
                          <span className={`text-[0.625rem] ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                            {t('wishlistPanel.notVisibleTonight')}
                          </span>
                        )}

                        {target && (
                          isScheduled ? (
                            <span className="flex items-center gap-2">
                              <span className={`flex items-center gap-1 text-[0.625rem] font-medium ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`}>
                                <Check className="h-3 w-3" />
                                {t('wishlistPanel.scheduled')}
                              </span>
                              {onQuickAdd && (
                                <Tip
                                  text={scheduleNightLabel ? t('wishlistPanel.scheduleAtHighestOn', { date: scheduleNightLabel }) : t('wishlistPanel.scheduleAtHighest')}
                                  describe={false}
                                  className="inline-flex"
                                >
                                  <button
                                    onClick={(e) => { e.stopPropagation(); onQuickAdd(target); }}
                                    className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.625rem] font-medium border border-accent-500/50 text-accent-400 hover:bg-accent-500/10 transition"
                                  >
                                    <CalendarPlus className="h-2.5 w-2.5" />
                                    {t('wishlistPanel.addAnother')}
                                  </button>
                                </Tip>
                              )}
                            </span>
                          ) : onQuickAdd ? (
                            <Tip
                              text={scheduleNightLabel ? t('wishlistPanel.scheduleAtHighestOn', { date: scheduleNightLabel }) : t('wishlistPanel.scheduleAtHighest')}
                              describe={false}
                              className="inline-flex"
                            >
                              <button
                                onClick={(e) => { e.stopPropagation(); onQuickAdd(target); }}
                                className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.625rem] font-medium border border-accent-500/50 text-accent-400 hover:bg-accent-500/10 transition"
                              >
                                <CalendarPlus className="h-2.5 w-2.5" />
                                {t('wishlistPanel.schedule')}
                              </button>
                            </Tip>
                          ) : null
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {openItem && (
        <WishlistObjectModal
          item={openItem}
          target={targetsById.get(openItem.objectId)}
          isImaged={libraryIdByObjectId.has(openItem.objectId)}
          libraryObjectId={libraryIdByObjectId.get(openItem.objectId) ?? null}
          observerLat={observerLat}
          observerLon={observerLon}
          minAlt={minAlt}
          moonIllumination={moonIllumination}
          observerTimezone={observerTimezone}
          isDark={isDark}
          isNight={isNight}
          isSpace={isSpace}
          onSetPriority={onSetPriority}
          onSetNotes={onSetNotes}
          onRemove={onRemove}
          onClose={() => openItemById(null)}
          editGoalsOnOpen={editGoals}
          hasPrev={openIndex > 0}
          hasNext={openIndex < sorted.length - 1}
          onPrev={() => openItemById(sorted[Math.max(0, openIndex - 1)].id)}
          onNext={() => openItemById(sorted[Math.min(sorted.length - 1, openIndex + 1)].id)}
        />
      )}
    </div>
  );
}
