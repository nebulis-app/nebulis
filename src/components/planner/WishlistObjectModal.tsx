/**
 * Full detail popup for one wishlist target, opened by clicking a row in
 * WishlistList. Modeled on CatalogObjectModal (same image/description/best-
 * window-chart shape) so a wishlist target and a catalog-board target read
 * as the same kind of page, just reached from a different list.
 *
 * The wishlist table doesn't store ra/dec, so this resolves them itself: from
 * `target` when the object is one of tonight's, otherwise a DSO catalog
 * lookup by id (same technique WishlistList's "when is this visible" toggle
 * already uses).
 */
import { ObjectBest } from '../best/ObjectBest';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Tip } from '../ui/Tip';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { X, ExternalLink, Telescope, CalendarDays, CalendarPlus, MapPin, ZoomIn, EyeOff, Plus, Trash2, Star, ChevronLeft, ChevronRight, Frame, MoreHorizontal, Map as MapIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getCatalogThumbnailUrl } from '../../lib/catalogImage';
import { getCatalogObjectInfo } from '../../lib/api/catalog';
import { computeBestImagingWindow, isUpTonight } from '../../lib/bestImagingWindow';
import { useActiveWindowPrefs } from '../../hooks/useActiveWindowPrefs';
import { filterRecommendations } from '../../lib/filterRecommendations';
import { bandForObjectType } from '../../lib/filterBands';
import { FilterRecommendationPanel } from '../ui/FilterRecommendationPanel';
import { BestImagingChart } from '../ui/BestImagingChart';
import { TonightAltitudeChart } from '../TonightAltitudeChart';
import { FramingModal } from '../catalogs/FramingModal';
import { FRAMING_MOSAIC_ENABLED } from '../../lib/framingMosaic';
import { useResolvedFov } from '../../hooks/useResolvedFov';
import { classifyFit, fitDisplayStrings, objectExtentArcmin } from '../../lib/telescopeFov';
import { FitBadge } from '../FitBadge';
import { formatHm } from '../../lib/timeFormat';
import { searchDsoCatalog, type PlannerTarget } from '../../lib/api/planner';
import { getActiveSite } from '../../lib/api/sites';
import { useAuth } from '../../contexts/AuthContext';
import { useIntegrationProgress } from '../../hooks/useIntegrationProgress';
import { ObjectIntegrationSection } from '../objectDetail/ObjectIntegrationSection';
import type { WishlistCandidate } from '../../hooks/useWishlist';
import { WISHLIST_PRIORITIES, type WishlistItem, type WishlistPriority } from '../../lib/api/wishlist';
import { BodyScrollLock } from '../ui/BodyScrollLock';
import { choiceSelected } from '../filters/selection';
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
  /** True when `item` is a stand-in for a catalog search result that isn't
   *  on the wishlist yet (e.g. opened from the (i) button in "Find things to
   *  image"), rather than a real row from the server. There's nothing to
   *  persist priority/notes against or remove, so those controls fall back
   *  to local-only state and the footer swaps "Remove from wishlist" for
   *  "Add to wishlist" (via `onAdd`), carrying along whatever priority/notes
   *  were set in this session. Everything else about the modal (image,
   *  description, best-window chart, framing, filter recommendations)
   *  behaves identically either way — that parity is the whole point of
   *  reusing this component instead of a separate lighter-weight popup. */
  isPreview?: boolean;
  /** Required when `isPreview` is true; ignored otherwise. */
  onAdd?: (candidate: WishlistCandidate) => void;
  /** Tonight's live target for this object, when it's up tonight — gives
   *  ra/dec/altitude for free. Undefined otherwise, in which case this modal
   *  resolves coordinates itself for the best-window chart. */
  target?: PlannerTarget;
  isImaged: boolean;
  libraryObjectId: string | null;
  /** The site the popup is about; omitted: the server's active one. */
  siteId?: string | null;
  observerLat: number | null;
  observerLon: number | null;
  minAlt: number;
  /** Tonight's moon illumination (0-100), for the altitude chart's moon
   *  interference strip. */
  moonIllumination?: number;
  observerTimezone?: string;
  isDark: boolean;
  isNight: boolean;
  isSpace: boolean;
  /** Not needed when `isPreview` is true — see `onAdd` above instead. */
  onSetPriority?: (id: string, priority: WishlistPriority) => void;
  onSetNotes?: (id: string, notes: string) => void;
  onRemove?: (id: string) => void;
  /** When set, adds a "Plan a night…" action that opens the caller's night
   *  picker (Explore supplies one). Omitted by every other caller, so the
   *  Wishlist and Planner popups are unchanged. */
  onPlanNight?: () => void;
  onClose: () => void;
  /** Open with the goal editor already active ("Set goal" on a Wishlist card). */
  editGoalsOnOpen?: boolean;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
}

export function WishlistObjectModal({
  item,
  isPreview = false,
  onAdd,
  target,
  isImaged,
  libraryObjectId,
  siteId = null,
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
  onPlanNight,
  onClose,
  editGoalsOnOpen = false,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
}: Props) {
  const { t } = useTranslation('planner');
  const { t: tCatalogs } = useTranslation('catalogs');
  const navigate = useNavigate();
  const location = useLocation();
  const { isAdmin } = useAuth();
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [framingOpen, setFramingOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const moreTriggerRef = useRef<HTMLButtonElement>(null);
  const onMoreKeyDown = usePopupKeys({ open: moreOpen, containerRef: moreMenuRef, triggerRef: moreTriggerRef, onClose: () => setMoreOpen(false) });
  const [notesDraft, setNotesDraft] = useState(item.notes);
  // Preview-only: a not-yet-added candidate has no server row to persist a
  // priority pick against, so the picked priority lives here instead until
  // "Add to wishlist" carries it into the actual create call.
  const [previewPriority, setPreviewPriority] = useState<WishlistPriority>(item.priority);
  const currentPriority = isPreview ? previewPriority : item.priority;
  const hasLocation = observerLat != null && observerLon != null;

  // Render-phase reset (not an effect + extra render) when prev/next switches
  // to a different item — same trick CatalogObjectModal's shownObjectId uses.
  const [shownItemId, setShownItemId] = useState(item.id);
  if (shownItemId !== item.id) {
    setShownItemId(item.id);
    setNotesDraft(item.notes);
    setPreviewPriority(item.priority);
    setLightboxOpen(false);
  }

  // Same fit-from-live-FOV-setup computation as SessionDetailsModal (the
  // Planner's (i) popup) — Wishlist has no precomputed per-object fit map
  // the way CatalogBoard does, so it resolves the active rig itself.
  const fov = useResolvedFov();
  const fit = useMemo(() => classifyFit(fov, objectExtentArcmin(null, item.majorAxisArcmin, item.minorAxisArcmin)), [fov, item.majorAxisArcmin, item.minorAxisArcmin]);
  const fitStrings = useMemo(() => (fit ? fitDisplayStrings(fit, tCatalogs) : null), [fit, tCatalogs]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); if (hasPrev) onPrev(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); if (hasNext) onNext(); }
      else if (e.key === 'Escape') {
        // FramingModal is a nested overlay with its own window-level Escape
        // handler — see the identical guard in CatalogObjectModal/SessionDetailsModal.
        if (moreOpen) setMoreOpen(false);
        else if (lightboxOpen) setLightboxOpen(false);
        else if (!framingOpen) onClose();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hasPrev, hasNext, onPrev, onNext, onClose, lightboxOpen, framingOpen, moreOpen]);

  useEffect(() => {
    if (!moreOpen) return;
    function onDown(e: MouseEvent) {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false);
    }
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [moreOpen]);

  // Not Infinity: a freshly-imported object's description/wikiUrl often
  // aren't populated yet — the server kicks off background enrichment
  // (Wikipedia/SIMBAD lookups) and fills them in a few seconds to minutes
  // later. An infinite staleTime would cache that first, incomplete
  // response for the rest of the tab's life (and this query key is shared
  // with CatalogObjectModal/PlannerPage, so the empty result would follow
  // the object between the Catalogs board, Planner, and here too), showing
  // "No description available." forever even after the server has the real
  // one. A short staleTime lets the next open pick it up without needing a
  // hard reload.
  const { data: info } = useQuery({
    queryKey: ['catalog-info', item.objectId],
    queryFn: () => getCatalogObjectInfo(item.objectId),
    staleTime: 5 * 60_000,
  });

  // Coordinates: free from tonight's target when visible, otherwise a DSO
  // lookup by id — the same fallback WishlistList's expandable row uses.
  const coordsQuery = useQuery({
    queryKey: ['dso-lookup', item.objectId],
    queryFn: () => searchDsoCatalog(item.objectId, 5),
    enabled: !target,
    staleTime: 5 * 60_000,
  });
  const resolvedEntry = coordsQuery.data?.results.find(r => r.id === item.objectId);
  const ra = target?.ra ?? resolvedEntry?.ra ?? null;
  const dec = target?.dec ?? resolvedEntry?.dec ?? null;

  const windowPrefs = useActiveWindowPrefs();
  const bestWindow = useMemo(() => {
    if (!hasLocation || ra == null || dec == null) return null;
    return computeBestImagingWindow(ra, dec, observerLat, observerLon, minAlt, observerTimezone, windowPrefs);
  }, [ra, dec, observerLat, observerLon, minAlt, hasLocation, observerTimezone, windowPrefs]);

  const upTonight = useMemo(
    () => (ra != null && dec != null ? isUpTonight(ra, dec, observerLat, observerLon, 0, new Date(), observerTimezone, windowPrefs) : null),
    [ra, dec, observerLat, observerLon, observerTimezone, windowPrefs],
  );
  const notVisibleTonight = upTonight === false;
  // Drives the hoverable tonight-only altitude curve, next to the filter
  // recommendations. Independent of `notVisibleTonight`: the curve is still
  // useful for an object that's below the horizon right now but rises later,
  // or one whose peak this window just misses the minimum-altitude line.
  const tonightAltitudeAvailable = hasLocation && ra != null && dec != null;

  const imgUrl = getCatalogThumbnailUrl(item.objectId, item.majorAxisArcmin);
  const lightboxImgUrl = getCatalogThumbnailUrl(item.objectId, item.majorAxisArcmin, 800, 800);
  const description = info?.description?.trim() || '';
  const wikiUrl = info?.wikiUrl || null;
  const filterRec = (info?.type ?? item.type)?.trim() ? filterRecommendations(info?.type || item.type) : null;

  // Hours to plan for a target that may not be in the library yet. The object
  // page, the usual home of goals, is only linked once something is imported,
  // so a new target would otherwise have nowhere to set one. Goals are keyed by
  // object id and need no frames; an imported object keeps its library id.
  const goalObjectId = libraryObjectId ?? item.objectId;
  // A preview is something browsed, not chosen: no editor, so browsing cannot
  // leave goals behind for targets that never get shot. It still shows the
  // progress of a goal that already exists.
  const hasGoals = !!useIntegrationProgress()(goalObjectId);
  const showGoals = !isPreview || hasGoals;
  const { data: site } = useQuery({ queryKey: ['active-site'], queryFn: getActiveSite, staleTime: 60_000 });
  const goalType = (info?.type || item.type)?.trim();
  const suggestionTarget = goalType
    ? { objectType: goalType, magnitude: item.magnitude, majorAxisArcmin: item.majorAxisArcmin, minorAxisArcmin: item.minorAxisArcmin ?? null, bortleClass: site?.bortleClass ?? null }
    : null;

  const borderColor = isDark ? 'border-slate-700/40' : 'border-slate-200';

  function handlePlannerClick() {
    navigate('/planner', { state: { searchQuery: item.objectId } });
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4"
      onClick={onClose}
    >
      <BodyScrollLock />
      <div className="flex items-center gap-1.5 sm:gap-3 w-full max-w-[820px]" onClick={(e) => e.stopPropagation()}>
        {/* Smaller and tighter on a phone: at a 375px viewport, two full-size
            circular buttons plus their gaps were eating a quarter of the
            width the card itself needed. */}
        <button
          onClick={onPrev}
          className={`shrink-0 p-1.5 sm:p-2.5 rounded-full text-white border border-white/20 transition-all ${
            hasPrev ? 'bg-black/50 hover:bg-black/70' : 'invisible pointer-events-none'
          }`}
          aria-label={t('wishlistObjectModal.previousObject')}
        >
          <ChevronLeft className="w-4 h-4 sm:w-5 sm:h-5" />
        </button>

        <div
          className={`flex flex-1 min-w-0 flex-col rounded-3xl shadow-2xl max-h-[92vh] ${
            isDark ? 'bg-slate-900 text-slate-100' : 'bg-white text-slate-900'
          }`}
        >
          {/* Header — stays pinned so the object identity and close button
              are always visible, even when the body below scrolls. */}
          <div className={`shrink-0 flex items-start justify-between p-5 border-b ${borderColor} gap-4`}>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-xl font-display font-bold tracking-tight">{item.objectId}</h2>
                {item.name !== item.objectId && (
                  <span className={`text-base font-medium ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                    {item.name}
                  </span>
                )}
                {isImaged && (
                  <span className={`inline-flex items-center rounded-full border px-1.5 py-0.5 text-[0.625rem] font-medium leading-none whitespace-nowrap ${isDark ? 'bg-slate-800 text-slate-300 border-slate-700' : 'bg-slate-100 text-slate-600 border-slate-200'}`}>
                    {t('wishlistObjectModal.imaged')}
                  </span>
                )}
                {fit && fitStrings && (
                  <FitBadge tag={fit.tag} label={fitStrings.short} title={fitStrings.label} isDark={isDark} />
                )}
              </div>
              <p className={`mt-1 text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                {[
                  item.type,
                  item.constellation,
                  item.magnitude != null ? tCatalogs('catalogObjectModal.mag', { value: item.magnitude.toFixed(1) }) : null,
                  ra != null && dec != null ? tCatalogs('catalogObjectModal.raDec', { ra: ra.toFixed(2), dec: dec.toFixed(2) }) : null,
                ].filter(Boolean).join(' · ')}
              </p>
              <div className="flex items-center gap-1 mt-2.5" role="group" aria-label={t('wishlistObjectModal.priorityLabel')}>
                <span className={`mr-1 text-[0.6875rem] ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>{t('wishlistObjectModal.priorityLabel')}</span>
                {WISHLIST_PRIORITIES.map(p => (
                  <button
                    key={p}
                    onClick={() => { if (isPreview) setPreviewPriority(p); else onSetPriority?.(item.id, p); }}
                    aria-pressed={currentPriority === p}
                    className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.6875rem] font-medium transition ${
                      currentPriority === p
                        ? choiceSelected(isDark)
                        : isDark ? 'text-slate-500 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'
                    }`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${PRIORITY_DOT[p]}`} />
                    {t(PRIORITY_LABEL_KEY[p])}
                  </button>
                ))}
              </div>
            </div>
            <button
              onClick={onClose}
              className={`shrink-0 p-2 rounded-lg transition ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}
              aria-label={t('wishlistObjectModal.close')}
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Body — the part that scrolls when everything doesn't fit the
              viewport. Actions stay out of this div, pinned below instead,
              so they're always reachable without hunting for a scrollbar
              (macOS hides them by default). */}
          <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
            <div className="flex flex-col sm:flex-row gap-4 items-start">
              <button
                onClick={() => setLightboxOpen(true)}
                className={`w-24 h-24 sm:w-36 sm:h-36 shrink-0 rounded-xl overflow-hidden border group relative cursor-pointer ${
                  isDark ? 'border-slate-800 bg-slate-950' : 'border-slate-200 bg-slate-100'
                }`}
                aria-label={t('wishlistObjectModal.viewLargerImage')}
              >
                <CatalogPicture
                  src={imgUrl}
                  alt={t('wishlistObjectModal.referenceImageAlt', { id: item.objectId })}
                  loading="lazy"
                  className="w-full h-full object-cover transition-opacity group-hover:opacity-75"
                />
                {/* No hover on a touchscreen, so this hint stays visible there
                    rather than only on the mouse-driven `group-hover`. */}
                <div className="absolute inset-0 flex items-center justify-center opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100">
                  <div className="bg-black/50 rounded-full p-1.5">
                    <ZoomIn className="w-4 h-4 text-white" />
                  </div>
                </div>
              </button>
              <div className="min-w-0">
                {description ? (
                  <p className={`text-sm leading-relaxed ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                    {description}
                  </p>
                ) : (
                  <p className={`text-sm ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                    {tCatalogs('catalogObjectModal.noDescription')}
                  </p>
                )}
                {wikiUrl && (
                  <a
                    href={wikiUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex items-center gap-1 text-xs mt-2 underline-offset-2 hover:underline ${isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-800'}`}
                  >
                    <ExternalLink className="w-3 h-3" />
                    {tCatalogs('catalogObjectModal.wikipedia')}
                  </a>
                )}
              </div>
            </div>

            {(filterRec || tonightAltitudeAvailable) && (
              <div className={filterRec && tonightAltitudeAvailable ? 'grid grid-cols-1 sm:grid-cols-2 gap-4' : ''}>
                {filterRec && <FilterRecommendationPanel recommendations={filterRec} isDark={isDark} bare className="sm:pt-3" />}
                {tonightAltitudeAvailable && (
                  <TonightAltitudeChart
                    ra={ra}
                    dec={dec}
                    lat={observerLat}
                    lon={observerLon}
                    minAlt={minAlt}
                    moonIllumination={moonIllumination}
                    moonBand={bandForObjectType(info?.type || item.type)}
                    moonCaption
                    timeZone={observerTimezone}
                    isDark={isDark}
                  />
                )}
              </div>
            )}

            <ObjectBest objectId={item.objectId} siteId={siteId} />

            {target && (
              <div className={`flex items-start gap-2 text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                <Star className="w-3.5 h-3.5 shrink-0 mt-px" />
                <span>
                  {target.maxAltTime
                    ? t('wishlistPanel.visibleTonightAt', { deg: Math.round(target.maxAlt), time: formatHm(new Date(target.maxAltTime), observerTimezone) })
                    : t('wishlistPanel.visibleTonight', { deg: Math.round(target.maxAlt) })}
                </span>
              </div>
            )}
            {notVisibleTonight && !target && (
              <div className={`flex items-start gap-2 text-xs ${isDark ? 'text-red-400' : 'text-red-700'}`}>
                <EyeOff className="w-3.5 h-3.5 shrink-0 mt-px" />
                <span>{tCatalogs('catalogObjectModal.notVisibleTonight')}</span>
              </div>
            )}

            {showGoals && (
              <ObjectIntegrationSection
                key={goalObjectId}
                objectId={goalObjectId}
                isAdmin={isAdmin && !isPreview}
                suggestionTarget={suggestionTarget}
                autoEdit={editGoalsOnOpen}
              />
            )}

            {hasLocation && bestWindow ? (
              <div className={`border-t pt-5 ${borderColor}`}>
                <BestImagingChart
                  months={bestWindow.months}
                  windowStart={bestWindow.windowStart}
                  windowEnd={bestWindow.windowEnd}
                  minAlt={minAlt}
                  isDark={isDark}
                  isNight={isNight}
                  isSpace={isSpace}
                />
                {!bestWindow.everVisible && (
                  <p className={`text-xs mt-2 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                    {tCatalogs('catalogObjectModal.belowMinimumAltitude', { deg: minAlt })}
                  </p>
                )}
              </div>
            ) : !hasLocation ? (
              <div className={`border-t pt-5 flex items-center gap-2 text-sm ${borderColor} ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                <MapPin className="w-4 h-4 shrink-0" />
                {tCatalogs('catalogObjectModal.setLocationForWindow')}
              </div>
            ) : ra == null ? (
              <p className={`text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{t('wishlistPanel.windowUnavailable')}</p>
            ) : null}

            <div className="pt-2">
              <label htmlFor="wishlist-object-modal-notes" className={`block text-xs font-medium mb-1.5 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                {t('wishlistObjectModal.notesLabel')}
              </label>
              <textarea id="wishlist-object-modal-notes"
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                onBlur={() => { if (!isPreview && notesDraft !== item.notes) onSetNotes?.(item.id, notesDraft); }}
                placeholder={t('wishlistPanel.notesPlaceholder')}
                rows={2}
                className={`w-full rounded-lg px-3 py-2 text-sm outline-none transition resize-none ${
                  isDark
                    ? 'bg-slate-800 text-slate-200 placeholder:text-slate-500 focus:ring-1 focus:ring-accent-500/50'
                    : 'bg-slate-100 text-slate-800 placeholder:text-slate-500 focus:ring-1 focus:ring-accent-500/50'
                }`}
              />
            </div>
          </div>

          {/* Actions — pinned footer, never part of the scrolling body. One filled
              action at the right, chosen by what the user most likely came to do,
              up to two quiet outlines beside it, and everything else behind "More"
              so the row stays on one line. */}
          {(() => {
            type Action = { key: string; label: string; icon: ReactNode; onClick: () => void; disabled?: boolean; title?: string; danger?: boolean };
            const actions: Record<string, Action | null> = {
              add: isPreview ? {
                key: 'add', label: t('wishlistObjectModal.addToWishlist'), icon: <Plus className="w-4 h-4" />,
                onClick: () => {
                  onAdd?.({
                    objectId: item.objectId,
                    name: item.name,
                    type: item.type,
                    constellation: item.constellation,
                    magnitude: item.magnitude,
                    majorAxisArcmin: item.majorAxisArcmin,
                    priority: previewPriority,
                    notes: notesDraft,
                  });
                  onClose();
                },
              } : null,
              observations: isImaged && libraryObjectId ? {
                key: 'observations', label: tCatalogs('catalogObjectModal.viewObservations'), icon: <Telescope className="w-4 h-4" />,
                onClick: () => { navigate(`/object/${encodeURIComponent(libraryObjectId)}`); onClose(); },
              } : null,
              plan: onPlanNight ? {
                key: 'plan', label: t('wishlistObjectModal.planNight'), icon: <CalendarPlus className="w-4 h-4" />, onClick: onPlanNight,
              } : null,
              planner: {
                key: 'planner', label: tCatalogs('catalogObjectModal.openInPlanner'), icon: <CalendarDays className="w-4 h-4" />,
                onClick: handlePlannerClick, disabled: notVisibleTonight,
                title: notVisibleTonight ? tCatalogs('catalogObjectModal.notVisibleTitle') : undefined,
              },
              // Where it is in tonight's sky, with the rest of the user's objects around it.
              sky: {
                key: 'sky', label: t('wishlistObjectModal.showOnSkyMap'), icon: <MapIcon className="w-4 h-4" />,
                onClick: () => {
                  // The map's back button returns to this page, with its tab and filters.
                  navigate(`/sky?object=${encodeURIComponent(item.objectId)}`, { state: { from: `${location.pathname}${location.search}` } });
                  onClose();
                },
              },
              framing: FRAMING_MOSAIC_ENABLED ? {
                key: 'framing', label: tCatalogs('catalogObjectModal.framingButton'), icon: <Frame className="w-4 h-4" />,
                onClick: () => setFramingOpen(true), title: tCatalogs('catalogObjectModal.framingButtonTitle'),
              } : null,
              remove: !isPreview ? {
                key: 'remove', label: t('wishlistObjectModal.removeFromWishlist'), icon: <Trash2 className="w-4 h-4" />,
                onClick: () => { onRemove?.(item.id); onClose(); }, danger: true,
              } : null,
            };
            const primaryKey = isPreview ? 'add'
              : actions.observations ? 'observations'
              : actions.plan ? 'plan'
              : !notVisibleTonight ? 'planner'
              : null;
            const primary = primaryKey ? actions[primaryKey] : null;
            const rest = ['observations', 'plan', 'planner', 'sky']
              .filter(k => k !== primaryKey)
              .map(k => actions[k])
              .filter((a): a is Action => !!a);
            const visible = rest.slice(0, 2);
            const overflow = [...rest.slice(2), actions.framing, actions.remove].filter((a): a is Action => !!a);

            const base = 'inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition';
            const filled = `${base} font-semibold bg-action hover:bg-action-hover ${isDark ? 'text-slate-950' : 'text-action-ink'}`;
            const outline = `${base} border ${isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`;
            const disabledCls = `${base} border cursor-not-allowed ${isDark ? 'bg-slate-800 text-slate-500 border-slate-700' : 'bg-slate-100 text-slate-400 border-slate-200'}`;

            return (
              <div className={`shrink-0 flex flex-wrap items-center gap-2 p-5 pt-3 border-t ${borderColor}`}>
                {visible.map(a => (
                  <Tip key={a.key} text={a.title} describe={false} className="inline-flex">
                    <button onClick={a.onClick} disabled={a.disabled} className={a.disabled ? disabledCls : outline}>
                      {a.icon}
                      {a.label}
                    </button>
                  </Tip>
                ))}
                {overflow.length > 0 && (
                  <div ref={moreRef} className="relative">
                    <button
                      ref={moreTriggerRef}
                      onClick={() => setMoreOpen(o => !o)}
                      aria-haspopup="menu"
                      aria-expanded={moreOpen}
                      className={`${outline} px-3`}
                    >
                      <MoreHorizontal className="w-4 h-4" />
                      {t('wishlistObjectModal.more')}
                    </button>
                    {moreOpen && (
                      <div
                        ref={moreMenuRef}
                        onKeyDown={onMoreKeyDown}
                        role="menu"
                        className={`absolute bottom-full left-0 z-10 mb-1.5 min-w-[13rem] rounded-xl border p-1 shadow-xl ${
                          isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'
                        }`}
                      >
                        {overflow.map(a => (
                          <Tip key={a.key} text={a.title} describe={false} className="block w-full">
                            <button
                              role="menuitem"
                              disabled={a.disabled}
                              onClick={() => { setMoreOpen(false); a.onClick(); }}
                              className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition disabled:cursor-not-allowed disabled:opacity-50 ${
                                a.danger
                                  ? isDark ? 'text-slate-300 hover:bg-slate-800 hover:text-red-400' : 'text-slate-600 hover:bg-slate-100 hover:text-red-600'
                                  : isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'
                              }`}
                            >
                              {a.icon}
                              {a.label}
                            </button>
                          </Tip>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {primary && (
                  <Tip text={primary.title} describe={false} className="inline-flex ml-auto">
                    <button onClick={primary.onClick} disabled={primary.disabled} className={filled}>
                      {primary.icon}
                      {primary.label}
                    </button>
                  </Tip>
                )}
              </div>
            );
          })()}
        </div>

        <button
          onClick={onNext}
          className={`shrink-0 p-1.5 sm:p-2.5 rounded-full text-white border border-white/20 transition-all ${
            hasNext ? 'bg-black/50 hover:bg-black/70' : 'invisible pointer-events-none'
          }`}
          aria-label={t('wishlistObjectModal.nextObject')}
        >
          <ChevronRight className="w-4 h-4 sm:w-5 sm:h-5" />
        </button>
      </div>

      {lightboxOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/85"
          onClick={() => setLightboxOpen(false)}
        >
          <BodyScrollLock />
          <div className="relative" onClick={(e) => e.stopPropagation()}>
            <CatalogPicture
              src={lightboxImgUrl}
              alt={t('wishlistObjectModal.referenceImageAlt', { id: item.objectId })}
              className="max-w-[85vw] max-h-[85vh] rounded-2xl object-contain shadow-2xl"
            />
            <button
              onClick={() => setLightboxOpen(false)}
              className="absolute -top-3 -right-3 p-1.5 bg-black/80 hover:bg-black rounded-full text-white transition"
              aria-label={t('wishlistObjectModal.close')}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {framingOpen && (
        <FramingModal
          catalogId={item.objectId}
          objectName={item.name}
          isDark={isDark}
          onClose={() => setFramingOpen(false)}
        />
      )}
    </div>
  );
}
