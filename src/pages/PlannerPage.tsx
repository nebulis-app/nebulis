/**
 * The planner.
 *
 *   Night hero      rating, Moon, the night's numbers, the fortnight ahead
 *   Targets (left)  everything up this night, searchable, drag or tap to add
 *   Schedule (right) a dusk-to-dawn canvas with weather, moon and a live now-line
 *
 * The hero answers "is this night worth it" before any scheduling starts, which
 * is why the weather forecast is read here and not just on the Sky Forecast
 * page. Both pages score a night with the same engine (lib/forecastScore via
 * lib/plannerNight) so they can never disagree.
 *
 * The "Set visible sky" polar editor captures which patches of sky the observer
 * can actually see (trees, neighbors, rooflines). Each scheduled block is
 * checked against that map and indicated with a green / amber / red stripe.
 */
import { bestOrder } from '../lib/best';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Tip } from '../components/ui/Tip';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient, keepPreviousData, skipToken } from '@tanstack/react-query';
import { isRecord } from '../lib/typeGuards';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { CalendarRange, CalendarPlus, Check, Copy, Loader2, ListTree, Frame, Moon, Play, Share2, Sparkles, Telescope } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../contexts/AuthContext';
import { useNowMinute } from '../hooks/useNowMinute';
import { useTheme } from '../hooks/useTheme';
import { Button } from '../components/ui/Button';
import { getPlannerTargets, getPlannerComets, getForecastForSite, getBlockVerdicts, type EphemerisRow, type ForecastHour, type PlannerTarget } from '../lib/api/planner';
import { useActiveSite } from '../hooks/useActiveSite';
import { QueryFailure } from '../components/ui/QueryFailure';
import { failedQueries, heldFailure } from '../lib/failedQuery';
import { DEFAULT_WINDOW_PREFS, noWindowReason, resolveWindow, windowPrefsOf } from '../lib/imagingWindow';
import type { NightLevel } from '../lib/api/planner';
import { listPlannedSessions, createPlannedSession, updatePlannedSession, deletePlannedSession, type PlannedSession, type PlannedSessionCreate } from '../lib/api/plannedSessions';
import { getCatalogObjectInfo } from '../lib/api/catalog';
import { getSettings } from '../lib/api/settings';
import { getCatalogThumbnailUrl, getCatalogFullImageUrl } from '../lib/catalogImage';
import { CatalogImageViewer } from '../components/catalogs/CatalogImageViewer';
import { LocationPrompt } from '../components/LocationPrompt';
import { TonightAltitudeChart } from '../components/TonightAltitudeChart';
import { BestImagingChart } from '../components/ui/BestImagingChart';
import { computeBestImagingWindow } from '../lib/bestImagingWindow';
import { useActiveWindowPrefs } from '../hooks/useActiveWindowPrefs';
import { SkyChart } from '../components/planner/SkyChart';
import { computeAltitudeCurve, buildObservingWindow } from '../lib/altaz';
import { LibraryPanel } from '../components/planner/LibraryPanel';
import { nightLeftFrom, targetsStillUp } from '../lib/tonightLeft';
import { placeBlock } from '../components/planner/planSlot';
import { ScheduleTimeline, type GapSuggestion } from '../components/planner/ScheduleTimeline';
import { AltitudeBandChart } from '../components/planner/AltitudeBandChart';
import { PlanCalendar } from '../components/planner/PlanCalendar';
import { NightHero } from '../components/planner/NightHero';
import { NightStrip, type StripNight } from '../components/planner/NightStrip';
import { NightStripCompact } from '../components/planner/NightStripCompact';
import { PlannerActions } from '../components/planner/PlannerActions';
import { WishlistPanel } from '../components/planner/WishlistPanel';
import { useWishlist } from '../hooks/useWishlist';
import type { WishlistItem } from '../lib/api/wishlist';
import { parsePlannerDragData } from '../components/planner/dragData';
import { NightWeatherModal, type NightAstro } from '../components/planner/NightWeatherModal';
import { LightPollutionPill } from '../components/forecast/LightPollutionPill';
import { FramingModal } from '../components/catalogs/FramingModal';
import { FRAMING_MOSAIC_ENABLED } from '../lib/framingMosaic';
import { useResolvedFov } from '../hooks/useResolvedFov';
import { telescopeIdOfFovProfile } from '../lib/telescopeFov';
import { shootsNarrowband } from '../lib/shootsNarrowband';
import { flipInBlock, flipSettingsFor, type BlockFlip } from '../lib/meridianFlip';
import { listTelescopes } from '../lib/api/telescopes';
import { bodyPositionFor, placeMovingBody, cometMatches } from '../lib/cometPosition';
import { CometsPanel } from '../components/planner/CometsPanel';
import { classifyFit, fitDisplayStrings, objectExtentArcmin } from '../lib/telescopeFov';
import { FitBadge } from '../components/FitBadge';
import { filterRecommendations } from '../lib/filterRecommendations';
import { FilterRecommendationPanel } from '../components/ui/FilterRecommendationPanel';
import { ObjectIntegrationSection } from '../components/objectDetail/ObjectIntegrationSection';
import {
  dateFromKey,
  formatPlannerDate,
  localDateKey,
  nightWindowFor,
  darkestMoment,
  nextDarkDate,
  plannerDateKeyForInstant,
  plannerToday,
  sameLocalDay,
} from '../lib/nightWindow';
import {
  findGaps,
  formatDuration,
  hoursInWindow,
  noDarknessHours,
  moonPhaseNameFor,
  plannedMinutes as sumPlannedMinutes,
  scoreNight,
  sunStaysUp,
  twilightMarksFor,
  type Interval,
  type NightGap,
} from '../lib/plannerNight';
import {
  DEFAULT_BLOCK_MINUTES,
  MIN_BLOCK_MINUTES,
  PX_PER_MINUTE,
  SNAP_MINUTES,
  clampTime,
  minutesBetween,
  snapToGrid,
} from '../components/planner/scheduleGeometry';
import {
  SKY_MAP_CELLS,
  type BlockVisibilityResult,
  type VisibleSkyMap,
} from '../lib/visibilityCheck';
import { blockVerdictFor, checkMoonProximity, type FilterBand, type MoonProximityResult } from '../lib/moonProximity';
import { arrangeNight } from '../lib/arrangeNight';
import { nightFilterAdvice } from '../lib/nightFilterAdvice';
import { suggestFilter } from '../lib/filterSuggestion';
import { useIntegrationProgress } from '../hooks/useIntegrationProgress';
import { FilterSuggestionPanel } from '../components/planner/FilterSuggestionPanel';
import { AutoPlanModal } from '../components/planner/AutoPlanModal';
import { PlanShareModal } from '../components/planner/PlanShareModal';
import { RunPlanModal } from '../components/planner/RunPlanModal';
import { TourAnchor } from '../components/tour/TourAnchor';
import type { PlanBlock } from '../lib/planTypes';
import { formatObjectName } from '../lib/utils';
import { formatHm } from '../lib/timeFormat';
import { moveBlock, resizeBlock, type Span } from '../components/planner/blockTimes';
import SunCalc from 'suncalc';
import { BodyScrollLock } from '../components/ui/BodyScrollLock';
import { choiceSelected } from '../components/filters/selection';
import { CatalogPicture } from '../components/ui/CatalogPicture';

const TIMELINE_BUFFER_MS = 30 * 60_000; // 30-min padding beyond sunset/sunrise
// Monotonic source of optimistic-row ids. `-Date.now()` collided when two
// creates landed in the same millisecond (both temp rows then mapped to the
// same server row in onSuccess); a decrementing counter can't.
let nextTempId = -Date.now();
const makeTempId = () => nextTempId--;
/** How many nights the picker strip offers by default. */
const STRIP_NIGHTS = 14;
/** Shortest empty stretch worth offering to fill. */
const MIN_GAP_MINUTES = 40;

/** Two presses of a target's plus button closer together than this are one double click. */
const DOUBLE_PRESS_MS = 600;

export function PlannerPage() {
  const { t } = useTranslation('planner');
  const { isDark, isNight, isSpace } = useTheme();
  const { isAdmin } = useAuth();
  // The hero and the schedule canvas are night-side in every theme, so they
  // take the bright accent value rather than the light-mode-darkened token.
  // The brand amber on a dark panel, the dark amber (accent-500 in the light theme) on a pale one.
  const accent = isNight ? '#ee4242' : isSpace ? '#a78bfa' : isDark ? '#fbbf24' : '#9a5b00';
  const queryClient = useQueryClient();
  const wishlist = useWishlist();
  const location = useLocation();
  const navigate = useNavigate();
  // Router state is untyped; each field is read with its own check.
  const navState: unknown = location.state;
  const navRecord = isRecord(navState) ? navState : null;
  const initialSearch = typeof navRecord?.searchQuery === 'string' ? navRecord.searchQuery : '';
  // When arriving from "Plan Tonight" on a catalog, open on the night the plan
  // was scheduled into rather than the planner's own default "today".
  const initialFocusDate = typeof navRecord?.focusDate === 'string' ? navRecord.focusDate : undefined;

  // ── Observing site ───────────────────────────────────────────────────────
  // Every location/sky value below (coordinates, minAlt, horizon, visible-sky
  // mask) comes from the app's active site. The top-nav picker switches it; a
  // fresh read plus an interval means an edit from another tab/device (or a
  // sky map redrawn there) shows up here without a manual reload.
  const {
    site: currentSite,
    siteId: effectiveSiteId,
    ready: sitesReady,
    loading: sitesLoading,
    failed: sitesFailed,
    queries: siteQueries,
  } = useActiveSite({ staleTime: 0, refetchInterval: 60_000 });

  // The viewed site's imaging window: what "dark" means on this page (src/lib/imagingWindow.ts).
  const windowPrefs = useMemo(
    () => windowPrefsOf(currentSite),
    [currentSite?.darkness, currentSite?.windowStartOffsetMin, currentSite?.windowEndOffsetMin], // eslint-disable-line react-hooks/exhaustive-deps -- `currentSite` changes identity on every refetch
  );

  const observerLat = currentSite?.latitude ?? null;
  const observerLon = currentSite?.longitude ?? null;

  // ── Date / night window ────────────────────────────────────────────────
  const [selectedDate, setSelectedDate] = useState<Date>(() =>
    initialFocusDate ? dateFromKey(initialFocusDate) : plannerToday(),
  );
  // Treat an explicit focus date as a user choice so the timezone effect below
  // doesn't snap the view back to "today" once settings load.
  const [dateTouched, setDateTouched] = useState(!!initialFocusDate);
  const selectedDateKey = localDateKey(selectedDate);

  // Server is now date-aware: /planner/tonight?date=YYYY-MM-DD returns the
  // catalog filtered for that night's visibility. For today, we omit the
  // param so the server uses "now" semantics (correct altNow/azNow).
  const settingsTimezone = currentSite?.timezone || undefined;
  const settingsToday = useMemo(() => plannerToday(new Date(), settingsTimezone), [settingsTimezone]);
  const isToday = sameLocalDay(selectedDate, settingsToday);
  const plannerQuery = useQuery({
    queryKey: ['planner-targets', effectiveSiteId, isToday ? 'today' : selectedDateKey],
    queryFn: () => getPlannerTargets({
      ...(isToday ? {} : { date: selectedDateKey }),
      ...(effectiveSiteId ? { siteId: effectiveSiteId } : {}),
    }),
    enabled: sitesReady,
    // Switching the selected night changes the query key (targets/altitudes
    // are night-specific), which would otherwise blank the whole page back to
    // the top-level loading screen below on every day click. Keep showing the
    // previous night's data while the new one fetches instead.
    placeholderData: keepPreviousData,
  });
  const planner = plannerQuery.data;
  const observerTimezone = planner?.observerTimezone || settingsTimezone;

  // Comets and asteroids (JPL Horizons, opt-in): the server answers with the list even when the setting is off, so the
  // Comets tab can say how to turn it on. Tonight's ones join the targets like any other.
  const cometsQuery = useQuery({
    queryKey: ['planner-comets', effectiveSiteId, isToday ? 'today' : selectedDateKey],
    queryFn: () => getPlannerComets({
      ...(isToday ? {} : { date: selectedDateKey }),
      ...(effectiveSiteId ? { siteId: effectiveSiteId } : {}),
    }),
    enabled: sitesReady,
    staleTime: 10 * 60_000,
    placeholderData: keepPreviousData,
  });
  const comets = cometsQuery.data;
  const plannerTargets = useMemo(() => {
    const base = planner?.targets ?? [];
    const moving = (comets?.bodies ?? []).flatMap(b => (b.target ? [b.target] : []));
    return moving.length > 0 ? [...base, ...moving] : base;
  }, [planner?.targets, comets]);
  // A comet moves through the night: a block takes the position at its middle, from tonight's hourly rows.
  const bodyRowsRef = useRef(new Map<string, EphemerisRow[]>());
  useEffect(() => {
    bodyRowsRef.current = new Map((comets?.bodies ?? []).filter(b => b.tonight.length > 0).map(b => [b.body.designation, b.tonight]));
  }, [comets]);
  const placeBody = useCallback(<T extends PlannedSessionCreate>(block: T): T => placeMovingBody(block, bodyRowsRef.current), []);
  // The same for a block moved to other times (drag, resize, Optimize plan, its Undo): the position to save with the
  // new times, or nothing for a fixed object.
  const movedBodyPosition = useCallback(
    (objectId: string, startTime: string, endTime: string): { ra: number; dec: number } | Record<string, never> =>
      bodyPositionFor(objectId, startTime, endTime, bodyRowsRef.current) ?? {},
    [],
  );
  useEffect(() => {
    if (!observerTimezone || dateTouched) return;
    setSelectedDate(plannerToday(new Date(), observerTimezone));
  }, [observerTimezone, dateTouched]);

  // Immutable string forms of the server's dark window. Callbacks depend on
  // these rather than on `planner?.nightStart` directly.
  const darkStartIso = planner?.nightStart ?? null;
  const darkEndIso = planner?.nightEnd ?? null;

  const plannerTimelineStartIso = planner?.timelineStart ?? null;
  const plannerTimelineEndIso = planner?.timelineEnd ?? null;
  const sunsetIso = planner?.sunset ?? null;
  const sunriseIso = planner?.sunrise ?? null;

  // Each of these is a fresh `Date` derived from server strings. They're
  // memoized individually (not recomputed every render) because ~8 downstream
  // memos and 3 child components depend on nightStart/timelineStart, and the
  // page re-renders once per pointer frame during a drag.
  //
  // Server response is authoritative for the night window of the requested
  // date; fall back to client-side SunCalc when the server didn't return one
  // (e.g. location not set).
  const nightWindow = useMemo<{ start: Date; end: Date } | null>(() => (
    darkStartIso && darkEndIso
      ? { start: new Date(darkStartIso), end: new Date(darkEndIso) }
      : observerLat == null || observerLon == null
        ? null
        : nightWindowFor(selectedDate, observerLat, observerLon, windowPrefs)
  ), [darkStartIso, darkEndIso, observerLat, observerLon, selectedDate, windowPrefs]);
  const nightStart = nightWindow?.start ?? null;
  const nightEnd = nightWindow?.end ?? null;

  // Timeline spans from sunset to sunrise so users can schedule sessions in
  // twilight. Fall back to nightStart ± 2h when sunset/sunrise aren't available
  // (polar regions). A 10-hour minimum keeps the window from feeling cramped in
  // high-latitude summers.
  const timelineStart = useMemo<Date | null>(() => {
    if (plannerTimelineStartIso) return new Date(new Date(plannerTimelineStartIso).getTime() - TIMELINE_BUFFER_MS);
    if (sunsetIso) return new Date(new Date(sunsetIso).getTime() - TIMELINE_BUFFER_MS);
    return nightStart ? new Date(nightStart.getTime() - 2 * 60 * 60_000) : null;
  }, [plannerTimelineStartIso, sunsetIso, nightStart]);
  const timelineEnd = useMemo<Date | null>(() => {
    const MIN_TIMELINE_MS = 10 * 60 * 60_000;
    const raw = plannerTimelineEndIso
      ? new Date(new Date(plannerTimelineEndIso).getTime() + TIMELINE_BUFFER_MS)
      : sunriseIso
      ? new Date(new Date(sunriseIso).getTime() + TIMELINE_BUFFER_MS)
      : nightEnd ? new Date(nightEnd.getTime() + 2 * 60 * 60_000) : null;
    return timelineStart && raw
      ? new Date(Math.max(raw.getTime(), timelineStart.getTime() + MIN_TIMELINE_MS))
      : raw;
  }, [plannerTimelineEndIso, sunriseIso, nightEnd, timelineStart]);
  const timelineStartIso = timelineStart?.toISOString() ?? null;
  const timelineEndIso = timelineEnd?.toISOString() ?? null;

  // Load sessions across the full extended window. Poll on an interval so a plan
  // edited on another device (phone in the field, a second browser tab) shows up
  // here without a manual reload. Unlike the library queries, listing sessions is
  // a cheap indexed SQLite read, not a filesystem walk, so a 30s refetch is fine.
  const sessionsQuery = useQuery({
    queryKey: ['planned-sessions', timelineStartIso, timelineEndIso],
    enabled: timelineStartIso != null && timelineEndIso != null,
    refetchInterval: 30_000,
    queryFn: () =>
      timelineStartIso && timelineEndIso
        ? listPlannedSessions({ from: timelineStartIso, to: timelineEndIso })
        : Promise.resolve([]),
  });
  const sessions = useMemo(() => sessionsQuery.data ?? [], [sessionsQuery.data]);
  // Not knowing the plan is not an empty plan: nothing may be shown or added as if the night were free.
  const sessionsFailed = failedQueries([heldFailure(sessionsQuery)]).length > 0;

  // How many blocks the night before holds, so "Copy last night" can say what it will copy and stay out of the way when
  // there is nothing to copy. Shifted from this night's server window by the same day the copy itself uses.
  const prevNightQuery = useQuery({
    queryKey: ['planned-sessions', 'prev', timelineStartIso, timelineEndIso],
    enabled: timelineStartIso != null && timelineEndIso != null,
    staleTime: 30_000,
    queryFn: () => {
      const DAY = 24 * 60 * 60 * 1000;
      return timelineStartIso && timelineEndIso
        ? listPlannedSessions({
            from: new Date(new Date(timelineStartIso).getTime() - DAY).toISOString(),
            to: new Date(new Date(timelineEndIso).getTime() - DAY).toISOString(),
          })
        : Promise.resolve([]);
    },
  });
  const prevNightCount = prevNightQuery.data?.length ?? 0;

  const visibleSkyMap: VisibleSkyMap | null =
    currentSite?.visibleSkyMap?.length === SKY_MAP_CELLS ? currentSite.visibleSkyMap : null;

  // ── Weather ────────────────────────────────────────────────────────────
  // The forecast reaches a few days out. Past that the hero degrades to moon
  // and altitude rather than showing a made-up rating.
  const forecastQuery = useQuery({
    queryKey: ['forecast', effectiveSiteId],
    queryFn: effectiveSiteId != null && observerLat != null && observerLon != null
      ? () => getForecastForSite(effectiveSiteId)
      : skipToken,
    staleTime: 600_000,
  });
  const forecastHourly = useMemo(() => forecastQuery.data?.hourly ?? [], [forecastQuery.data]);

  // Temperature and wind units are app-wide preferences rather than per-site,
  // so they come off settings, the same as on the Sky Forecast page.
  const appSettingsQuery = useQuery({ queryKey: ['settings'], queryFn: getSettings, staleTime: Infinity });
  const tempUnit = appSettingsQuery.data?.temperatureUnit ?? 'fahrenheit';
  const windUnit = appSettingsQuery.data?.windSpeedUnit ?? 'mph';

  const nightForecastHours = useMemo(() => {
    if (forecastHourly.length === 0 || !timelineStart || !timelineEnd) return [];
    return hoursInWindow(forecastHourly, timelineStart, timelineEnd, 0);
  }, [forecastHourly, timelineStart, timelineEnd]);

  const twilight = useMemo(
    () => (observerLat != null && observerLon != null ? twilightMarksFor(selectedDate, observerLat, observerLon) : null),
    [selectedDate, observerLat, observerLon],
  );

  // The night's imaging window from the same twilight, and why there is none.
  const astroWindow = useMemo(() => {
    if (!twilight) return null;
    const t = {
      astronomicalDusk: twilight.astroEnd, astronomicalDawn: twilight.astroStart,
      nauticalDusk: twilight.nauticalEnd, nauticalDawn: twilight.nauticalStart,
      brightDusk: twilight.brightEnd, brightDawn: twilight.brightStart,
    };
    const w = resolveWindow(t, windowPrefs);
    const reason = noWindowReason(t, windowPrefs, !twilight.sunset && sunStaysUp(selectedDate, observerLat!, observerLon!));
    const level: NightLevel | null = w ? w.darkness : reason === 'sun_up' ? 'sun_up' : reason === 'twilight' && twilight.sunset ? 'too_bright' : null;
    const darkest = darkestMoment(selectedDate, observerLat!, observerLon!);
    return {
      reason,
      level,
      darkestAt: darkest.at.toISOString(),
      sunDepth: darkest.sunDepth,
      nextDarkDate: level === 'too_bright' || level === 'sun_up' ? nextDarkDate(selectedDate, observerLat!, observerLon!) : null,
      imagingWindow: w && {
        start: w.start.toISOString(), end: w.end.toISOString(), darkness: w.darkness,
        startOffsetMin: windowPrefs.startOffsetMin, endOffsetMin: windowPrefs.endOffsetMin,
      },
    };
  }, [twilight, windowPrefs, selectedDate, observerLat, observerLon]);

  // Everything about tonight counts from here on: what is free, what is still up, which hours are over.
  const nowMs = useNowMinute();
  const conditions = useMemo(() => {
    if (nightForecastHours.length === 0 || astroWindow?.level === 'sun_up' || astroWindow?.level === 'too_bright') return null;
    const darkWindow = nightStart && nightEnd
      ? { start: nightStart.getTime(), end: nightEnd.getTime() }
      : null;
    return scoreNight(nightForecastHours, planner?.moonIllumination ?? 0, observerTimezone, darkWindow, t, nowMs);
  }, [nightForecastHours, nightStart, nightEnd, planner?.moonIllumination, observerTimezone, t, nowMs, astroWindow?.level]);

  // ── The fortnight ahead ────────────────────────────────────────────────
  // One extra sessions read covering the whole strip, so each night can show
  // whether it already has blocks on it. Indexed by start time, so it is cheap.
  const stripStart = useMemo(
    () => (selectedDate.getTime() < settingsToday.getTime() ? selectedDate : settingsToday),
    [selectedDate, settingsToday],
  );
  const stripNightCount = useMemo(() => {
    const spanDays = Math.round((selectedDate.getTime() - stripStart.getTime()) / 86_400_000);
    return Math.max(STRIP_NIGHTS, spanDays + 3);
  }, [selectedDate, stripStart]);
  const stripFromIso = useMemo(() => new Date(stripStart.getTime() - 12 * 3_600_000).toISOString(), [stripStart]);
  const stripToIso = useMemo(
    () => new Date(stripStart.getTime() + (stripNightCount + 1) * 86_400_000).toISOString(),
    [stripStart, stripNightCount],
  );
  const stripSessionsQuery = useQuery({
    queryKey: ['planned-sessions', 'strip', stripFromIso, stripToIso],
    queryFn: () => listPlannedSessions({ from: stripFromIso, to: stripToIso, outcomes: false }),
    staleTime: 30_000,
  });

  const nights: StripNight[] = useMemo(() => {
    const plannedByNight = new Map<string, number>();
    for (const s of stripSessionsQuery.data ?? []) {
      const key = plannerDateKeyForInstant(new Date(s.startTime), observerTimezone);
      plannedByNight.set(key, (plannedByNight.get(key) ?? 0) + 1);
    }

    const out: StripNight[] = [];
    for (let i = 0; i < stripNightCount; i++) {
      const date = new Date(stripStart.getFullYear(), stripStart.getMonth(), stripStart.getDate() + i, 12, 0, 0);
      const key = localDateKey(date);
      const window = observerLat != null && observerLon != null
        ? nightWindowFor(date, observerLat, observerLon, windowPrefs)
        : null;
      const midpoint = window
        ? new Date((window.start.getTime() + window.end.getTime()) / 2)
        : new Date(date.getTime() + 11 * 3_600_000);
      const illum = SunCalc.getMoonIllumination(midpoint);

      let score: number | null = null;
      // No score where the Sun stays up or twilight never fades; a window the settings emptied is still a dark night.
      const unrateable = !window && observerLat != null && observerLon != null
        && (sunStaysUp(date, observerLat, observerLon)
          || (!nightWindowFor(date, observerLat, observerLon, DEFAULT_WINDOW_PREFS) && !!twilightMarksFor(date, observerLat, observerLon).sunset));
      if (observerLat != null && observerLon != null && forecastHourly.length > 0 && !unrateable) {
        // A window the settings emptied is scored from sunset to sunrise, as the hero scores it.
        const hours = window
          ? hoursInWindow(forecastHourly, window.start, window.end, 0)
          : noDarknessHours(forecastHourly, date, observerLat, observerLon);
        score = hours.length >= 2
          ? scoreNight(hours, Math.round(illum.fraction * 100), observerTimezone,
              window ? { start: window.start.getTime(), end: window.end.getTime() } : null, t)?.score ?? null
          : null;
      }

      out.push({
        date,
        key,
        score,
        moonIllumination: Math.round(illum.fraction * 100),
        moonPhase: moonPhaseNameFor(illum.phase),
        plannedCount: plannedByNight.get(key) ?? 0,
        isToday: sameLocalDay(date, settingsToday),
      });
    }
    return out;
  }, [stripStart, stripNightCount, observerLat, observerLon, forecastHourly, observerTimezone, settingsToday, stripSessionsQuery.data, t, windowPrefs]);

  // ── Mutations ──────────────────────────────────────────────────────────
  // A change is drawn before the server answers. When the server refuses it, it is taken back and the page says so.
  const [planChangeFailed, setPlanChangeFailed] = useState(false);
  const createMut = useMutation({
    mutationFn: (vars: PlannedSessionCreate) => createPlannedSession(placeBody(vars)),
    // Optimistically add the block so it appears on the timeline immediately,
    // even while catalog thumbnails are still loading. Those image requests can
    // saturate the browser's per-host connection pool, which otherwise delays
    // both this POST and the follow-up refetch, making a dropped block look
    // stuck on "Saving" and never appear. The real row replaces the temp one as
    // soon as the server responds.
    onMutate: async (rawVars: PlannedSessionCreate) => {
      setPlanChangeFailed(false);
      const vars = placeBody(rawVars);
      await queryClient.cancelQueries({ queryKey: ['planned-sessions'] });
      const tempId = makeTempId();
      const now = new Date().toISOString();
      const optimistic: PlannedSession = {
        id: tempId,
        objectId: vars.objectId,
        objectName: vars.objectName,
        ra: vars.ra,
        dec: vars.dec,
        startTime: vars.startTime,
        endTime: vars.endTime,
        notes: vars.notes ?? '',
        framingSetup: null,
        createdAt: now,
        updatedAt: now,
      };
      // Scope the optimistic ADD to the exact timeline query. A prefix match on
      // ['planned-sessions'] also appended the block to the strip query and any
      // other date range, none of which had checked that the block falls inside
      // their window. update/delete stay prefix-matched — they touch rows by id,
      // so hitting every copy is correct.
      const timelineKey = ['planned-sessions', timelineStartIso, timelineEndIso];
      const previous = queryClient.getQueriesData<PlannedSession[]>({ queryKey: timelineKey });
      queryClient.setQueryData<PlannedSession[]>(timelineKey, old =>
        old ? [...old, optimistic] : [optimistic],
      );
      return { previous, tempId };
    },
    onError: (_err, _vars, context) => {
      context?.previous?.forEach(([key, data]) => queryClient.setQueryData(key, data));
      setPlanChangeFailed(true);
    },
    onSuccess: (created, _vars, context) => {
      // Swap the temp row for the server row (with the real id) right away, so
      // drag/resize/delete work without waiting for the connection-starved
      // refetch in onSettled.
      queryClient.setQueriesData<PlannedSession[]>({ queryKey: ['planned-sessions'] }, old =>
        old ? old.map(s => (s.id === context?.tempId ? created : s)) : old,
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['planned-sessions'] }),
  });
  const updateMut = useMutation({
    mutationKey: ['planned-session-update'],
    mutationFn: (vars: { id: number; patch: { startTime?: string; endTime?: string; framingSetup?: string; filterBand?: FilterBand | null; filter?: string | null; ra?: number; dec?: number } }) =>
      updatePlannedSession(vars.id, vars.patch),
    onMutate: async (vars) => {
      setPlanChangeFailed(false);
      await queryClient.cancelQueries({ queryKey: ['planned-sessions'] });
      const previous = queryClient.getQueriesData<PlannedSession[]>({ queryKey: ['planned-sessions'] });
      queryClient.setQueriesData<PlannedSession[]>({ queryKey: ['planned-sessions'] }, old =>
        old ? old.map(s => s.id === vars.id ? { ...s, ...vars.patch } : s) : old,
      );
      return { previous };
    },
    onError: (_err, _vars, context) => {
      context?.previous?.forEach(([key, data]) => queryClient.setQueryData(key, data));
      setPlanChangeFailed(true);
    },
    // Refetch after the last save only: a refetch between two quick ones brings back the older time.
    onSettled: () => (queryClient.isMutating({ mutationKey: ['planned-session-update'] }) === 1
      ? queryClient.invalidateQueries({ queryKey: ['planned-sessions'] })
      : undefined),
  });
  const deleteMut = useMutation({
    mutationFn: deletePlannedSession,
    onMutate: async (id) => {
      setPlanChangeFailed(false);
      await queryClient.cancelQueries({ queryKey: ['planned-sessions'] });
      const previous = queryClient.getQueriesData<PlannedSession[]>({ queryKey: ['planned-sessions'] });
      queryClient.setQueriesData<PlannedSession[]>({ queryKey: ['planned-sessions'] }, old =>
        old ? old.filter(s => s.id !== id) : old,
      );
      return { previous };
    },
    onError: (_err, _vars, context) => {
      context?.previous?.forEach(([key, data]) => queryClient.setQueryData(key, data));
      setPlanChangeFailed(true);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['planned-sessions'] }),
  });
  // useMutation returns a fresh wrapper object every render; `.mutate` is the
  // stable reference. Callbacks passed to memo'd children (ScheduledImagingBlock)
  // must depend on these, not on the mutation objects.
  const createMutate = createMut.mutate;
  const updateMutate = updateMut.mutate;
  const deleteMutate = deleteMut.mutate;

  // ── Drag state ─────────────────────────────────────────────────────────
  const timelineRef = useRef<HTMLDivElement | null>(null);
  // The timeline scale is computed at runtime (it fills the viewport), so the
  // drop/drag handlers read it from this ref to convert pointer pixels to time.
  // ScheduleTimeline keeps it current via onScaleChange. Falls back to the
  // static default until the first measurement.
  const pxPerMinuteRef = useRef(PX_PER_MINUTE);
  const [activeBlockDrag, setActiveBlockDrag] = useState<{ id: number; deltaY: number } | null>(null);
  const [activeLibraryDrag, setActiveLibraryDrag] = useState<{
    objectId: string;
    objectName: string;
    ra: number;
    dec: number;
  } | null>(null);
  /** Live pointer Y in viewport coordinates. Maintained by a window listener
   *  during a drag so we can compute the correct drop time even when the
   *  timeline is scrolled. Falls back to activatorEvent.clientY + delta. */
  const pointerYRef = useRef<number | null>(null);
  const [resizePreview, setResizePreview] = useState<Map<number, { edge: 'top' | 'bottom'; deltaMinutes: number }>>(new Map());
  const [copyingPrevNight, setCopyingPrevNight] = useState(false);
  const [copyPrevNightError, setCopyPrevNightError] = useState<string | null>(null);
  const [addAllWishlistError, setAddAllWishlistError] = useState<string | null>(null);
  // Optimize plan: its own busy flag, a line saying what happened, and the
  // times to put back if the one-click re-time was not what the user wanted.
  const [arrangingPlan, setArrangingPlan] = useState(false);
  const [arrangeNotice, setArrangeNotice] = useState<string | null>(null);
  const [arrangeUndo, setArrangeUndo] = useState<
    { id: number; startTime: string; endTime: string; ra?: number; dec?: number }[] | null
  >(null);
  // handleQuickAdd (the target list's "+" button, the only way to schedule on
  // a phone where drag-and-drop isn't available) used to fail several of its
  // checks in total silence: tap it with no free slot left tonight and
  // nothing happened at all, with no way to tell that from the tap simply not
  // registering. This surfaces exactly which of those checks failed.
  const [quickAddNotice, setQuickAddNotice] = useState<string | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [autoPlanOpen, setAutoPlanOpen] = useState(false);
  const [autoPlanRange, setAutoPlanRange] = useState<{ start: Date; end: Date; clearFirst: boolean } | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [runOpen, setRunOpen] = useState(false);
  const [wishlistOpen, setWishlistOpen] = useState(false);
  const [addingAllWishlist, setAddingAllWishlist] = useState(false);
  const [weatherOpen, setWeatherOpen] = useState(false);
  const [weatherHourTime, setWeatherHourTime] = useState<string | null>(null);
  const [refreshingForecast, setRefreshingForecast] = useState(false);
  const [mobilePane, setMobilePane] = useState<'targets' | 'schedule'>('targets');
  const [detailsSession, setDetailsSession] = useState<{
    /** The scheduled block's id, so a mosaic can be saved to it. Null when
     *  opened from an unscheduled target candidate, which has no block yet. */
    sessionId: number | null;
    objectId: string;
    objectName: string;
    ra: number;
    dec: number;
    majorAxisArcmin: number | null;
    minorAxisArcmin?: number | null;
    framingSetup: string | null;
    filterBand?: FilterBand | null;
    filter?: string | null;
    start?: Date;
    end?: Date;
  } | null>(null);
  // Jumped straight to from the timeline block's own framing shortcut icon
  // (only shown when that block already has a saved mosaic), bypassing the
  // session-details peek entirely. Independent of `detailsSession` above so
  // opening one doesn't disturb the other.
  const [framingSession, setFramingSession] = useState<PlannedSession | null>(null);

  // Track pointer Y at the window level while a drag is in progress. dnd-kit
  // does not surface live cursor position to onDragEnd, and computing it from
  // activatorEvent + delta has been unreliable when the timeline is scrolled.
  useEffect(() => {
    if (!activeLibraryDrag && !activeBlockDrag) return;
    function track(e: PointerEvent) { pointerYRef.current = e.clientY; }
    window.addEventListener('pointermove', track);
    return () => window.removeEventListener('pointermove', track);
  }, [activeLibraryDrag, activeBlockDrag]);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const onDragStart = useCallback((event: DragStartEvent) => {
    const data = parsePlannerDragData(event.active.data.current);
    // Seed pointer tracking with the activator position so the very first
    // pointermove isn't needed before we have a reading. PointerEvent extends
    // MouseEvent, so this one check covers both.
    if (event.activatorEvent instanceof MouseEvent) {
      pointerYRef.current = event.activatorEvent.clientY;
    }
    if (!data) return;
    if (data.kind === 'block') {
      setActiveBlockDrag({ id: data.sessionId, deltaY: 0 });
      return;
    }
    setActiveLibraryDrag({
      objectId: data.objectId,
      objectName: data.objectName,
      ra: data.ra,
      dec: data.dec,
    });
  }, []);

  const onDragMove = useCallback((event: DragMoveEvent) => {
    const data = parsePlannerDragData(event.active.data.current);
    if (data?.kind === 'block') {
      setActiveBlockDrag({ id: data.sessionId, deltaY: event.delta.y });
    }
  }, []);

  const onDragEnd = useCallback((event: DragEndEvent) => {
    const data = parsePlannerDragData(event.active.data.current);
    setActiveBlockDrag(null);
    setActiveLibraryDrag(null);
    if (!data || !timelineStartIso || !timelineEndIso) return;
    const tStart = new Date(timelineStartIso);
    const tEnd = new Date(timelineEndIso);

    if (data.kind === 'library') {
      const rect = timelineRef.current?.getBoundingClientRect();
      if (!rect) return;
      // Prefer the live-tracked pointer Y; fall back to activatorEvent + delta
      // if for some reason no pointermove fired (e.g. keyboard activation).
      const activatorY = event.activatorEvent instanceof MouseEvent ? event.activatorEvent.clientY : 0;
      const fallbackY = activatorY + event.delta.y;
      const cursorY = pointerYRef.current ?? fallbackY;
      // Inside-rect check is more reliable than dnd-kit's collision detection
      // here because the library row's draggable rect doesn't have to overlap
      // the timeline. A pointer drop *inside* the timeline counts.
      const insideTimeline =
        cursorY >= rect.top && cursorY <= rect.bottom;
      if (!insideTimeline) return;
      const pointerY = cursorY - rect.top;
      // y=0 on the timeline corresponds to tStart (the extended window start).
      const rawStart = new Date(tStart.getTime() + Math.max(0, pointerY / pxPerMinuteRef.current) * 60000);
      const startSnapped = clampTime(snapToGrid(rawStart), tStart, tEnd);
      let blockStart = startSnapped;
      let endSnapped = clampTime(new Date(startSnapped.getTime() + DEFAULT_BLOCK_MINUTES * 60000), tStart, tEnd);
      // Dropped into an empty stretch: fit the block to it rather than running
      // over the neighbor. A gap shorter than a default block is filled
      // exactly; a longer one keeps a default block, slid to stay inside it.
      const dropMs = startSnapped.getTime();
      const gap = findGaps(sessions, tStart, tEnd, 1).find(g => dropMs >= g.start && dropMs < g.end);
      if (gap) {
        const defaultMs = DEFAULT_BLOCK_MINUTES * 60000;
        if (gap.end - gap.start <= defaultMs) {
          blockStart = new Date(gap.start);
          endSnapped = new Date(gap.end);
        } else {
          blockStart = new Date(Math.min(Math.max(dropMs, gap.start), gap.end - defaultMs));
          endSnapped = new Date(blockStart.getTime() + defaultMs);
        }
      }
      if (minutesBetween(blockStart, endSnapped) < MIN_BLOCK_MINUTES) return;
      createMutate({
        objectId: data.objectId,
        objectName: data.objectName,
        ra: data.ra,
        dec: data.dec,
        startTime: blockStart.toISOString(),
        endTime: endSnapped.toISOString(),
      });
      return;
    }

    if (data.kind === 'block') {
      const id = data.sessionId;
      if (id < 0) return; // optimistic block — save not yet confirmed
      const session = sessions.find(s => s.id === id);
      if (!session) return;
      const deltaMinRaw = event.delta.y / pxPerMinuteRef.current;
      const deltaMin = Math.round(deltaMinRaw / SNAP_MINUTES) * SNAP_MINUTES;
      if (deltaMin === 0) return;
      const moved = moveBlock(
        { start: new Date(session.startTime), end: new Date(session.endTime) },
        deltaMin,
        { start: tStart, end: tEnd },
      );
      if (!moved) return;
      const { start: newStart, end: newEnd } = moved;
      updateMutate({
        id,
        patch: {
          startTime: newStart.toISOString(),
          endTime: newEnd.toISOString(),
          ...movedBodyPosition(session.objectId, newStart.toISOString(), newEnd.toISOString()),
        },
      });
    }
  }, [createMutate, updateMutate, sessions, timelineStartIso, timelineEndIso, movedBodyPosition]);

  const handleResize = useCallback(
    (id: number, edge: 'top' | 'bottom', deltaMinutes: number, commit: boolean) => {
      if (id < 0) return; // optimistic block — save not yet confirmed, no server id yet
      if (!commit) {
        setResizePreview(prev => {
          const next = new Map(prev);
          next.set(id, { edge, deltaMinutes });
          return next;
        });
        return;
      }
      setResizePreview(prev => {
        const next = new Map(prev);
        next.delete(id);
        return next;
      });
      if (deltaMinutes === 0 || !timelineStartIso || !timelineEndIso) return;
      const session = sessions.find(s => s.id === id);
      if (!session) return;
      const resized = resizeBlock(
        { start: new Date(session.startTime), end: new Date(session.endTime) },
        edge === 'top' ? 'start' : 'end',
        deltaMinutes,
        { start: new Date(timelineStartIso), end: new Date(timelineEndIso) },
      );
      if (!resized) return;
      const { start: newStart, end: newEnd } = resized;
      updateMutate({
        id,
        patch: {
          ...(edge === 'top' ? { startTime: newStart.toISOString() } : { endTime: newEnd.toISOString() }),
          ...movedBodyPosition(session.objectId, newStart.toISOString(), newEnd.toISOString()),
        },
      });
    },
    [sessions, timelineStartIso, timelineEndIso, updateMutate, movedBodyPosition],
  );

  const handleCopyFromPrevNight = useCallback(async () => {
    if (observerLat == null || observerLon == null || !timelineStartIso || !timelineEndIso) return;
    setCopyingPrevNight(true);
    setCopyPrevNightError(null);
    try {
      const DAY_MS = 24 * 60 * 60 * 1000;
      // Derive the previous night's fetch window by shifting THIS night's
      // server-computed timeline window back 24h, rather than recomputing it
      // with client-side SunCalc. The server window is anchored in the scope's
      // timezone; a browser several zones away from the scope would otherwise
      // pick the wrong night. Shifting by the same DAY_MS the copied blocks use
      // keeps the fetch window and the block shift symmetric.
      const windowStart = new Date(timelineStartIso);
      const windowEnd = new Date(timelineEndIso);
      const prevSessions = await listPlannedSessions({
        from: new Date(windowStart.getTime() - DAY_MS).toISOString(),
        to: new Date(windowEnd.getTime() - DAY_MS).toISOString(),
      });
      if (prevSessions.length === 0) return;
      await Promise.all(
        prevSessions.map(s => {
          const newStart = clampTime(new Date(new Date(s.startTime).getTime() + DAY_MS), windowStart, windowEnd);
          const newEnd = clampTime(new Date(new Date(s.endTime).getTime() + DAY_MS), windowStart, windowEnd);
          if (minutesBetween(newStart, newEnd) < MIN_BLOCK_MINUTES) return Promise.resolve();
          return createPlannedSession(placeBody({
            objectId: s.objectId,
            objectName: s.objectName,
            ra: s.ra,
            dec: s.dec,
            startTime: newStart.toISOString(),
            endTime: newEnd.toISOString(),
            filterBand: s.filterBand ?? null,
            filter: s.filter ?? null,
          }));
        }),
      );
      await queryClient.invalidateQueries({ queryKey: ['planned-sessions'] });
    } catch (err) {
      // Previously the try/finally swallowed this: a copy that failed part-way
      // through looked identical to a completed one.
      setCopyPrevNightError(err instanceof Error ? err.message : t('plannerPage.copyPrevNightFailed'));
      await queryClient.invalidateQueries({ queryKey: ['planned-sessions'] });
    } finally {
      setCopyingPrevNight(false);
    }
  }, [observerLat, observerLon, timelineStartIso, timelineEndIso, queryClient, t, placeBody]);

  // Moon-proximity + sky-visibility verdicts for placed blocks. Computed
  // server-side (POST /planner/verdict, see server/lib/autoPlan.ts's sibling
  // modules) so the timeline can never disagree with what "Plan My Night"
  // itself would say about the same block. Debounced so a rapid drag/resize
  // doesn't fire a request per frame — recomputed once things settle.
  const [visibilityById, setVisibilityById] = useState<Map<number, BlockVisibilityResult>>(new Map());
  const [moonById, setMoonById] = useState<Map<number, MoonProximityResult>>(new Map());

  const plannerFov = useResolvedFov();
  const plannerTelescopeId = telescopeIdOfFovProfile(plannerFov.profileId);

  useEffect(() => {
    if (observerLat == null || observerLon == null || sessions.length === 0) {
      setVisibilityById(new Map());
      setMoonById(new Map());
      return;
    }
    const illum = planner?.moonIllumination ?? 0;
    let canceled = false;
    const timer = setTimeout(() => {
      getBlockVerdicts(
        sessions.map(s => ({ id: String(s.id), ra: s.ra, dec: s.dec, start: new Date(s.startTime), end: new Date(s.endTime), band: s.filterBand ?? null, objectId: s.objectId, telescopeId: s.telescopeId ?? plannerTelescopeId })),
        observerLat,
        observerLon,
        illum,
        visibleSkyMap,
        observerTimezone,
        shootsNarrowband() || undefined,
      )
        .then(results => {
          if (canceled) return;
          const vis = new Map<number, BlockVisibilityResult>();
          const moon = new Map<number, MoonProximityResult>();
          for (const r of results) {
            const id = Number(r.id);
            vis.set(id, r.visibility);
            moon.set(id, r.moon);
          }
          setVisibilityById(vis);
          setMoonById(moon);
        })
        .catch(() => {
          // Leave the previous verdicts in place rather than clearing them
          // on a transient network error.
        });
    }, 200);
    return () => {
      canceled = true;
      clearTimeout(timer);
    };
  }, [sessions, observerLat, observerLon, visibleSkyMap, planner?.moonIllumination, observerTimezone, plannerTelescopeId]);

  // Catalog thumbnail per scheduled block. The angular size comes from the
  // night's target list when it is there; blocks for objects outside tonight's
  // set still get a thumbnail at the default framing.
  const thumbnailById = useMemo(() => {
    const sizeById = new Map<string, number | null>();
    for (const t of planner?.targets ?? []) sizeById.set(t.id, t.majorAxisArcmin);
    const map = new Map<number, string>();
    for (const s of sessions) {
      map.set(s.id, getCatalogThumbnailUrl(s.objectId, sizeById.get(s.objectId) ?? null));
    }
    return map;
  }, [sessions, planner?.targets]);

  // The meridian flip of each block, for the telescope the planner follows (the one its framing uses). Only a custom
  // rig on an equatorial mount flips; see src/lib/meridianFlip.ts.
  const { data: plannerTelescopes } = useQuery({ queryKey: ['telescopes'], queryFn: listTelescopes, staleTime: 60_000 });
  const flipById = useMemo(() => {
    const map = new Map<number, BlockFlip>();
    if (observerLon == null || plannerTelescopeId === null) return map;
    const flips = flipSettingsFor(plannerTelescopes?.find(p => p.id === plannerTelescopeId));
    if (!flips) return map;
    for (const s of sessions) {
      const flip = flipInBlock(s.ra, observerLon, new Date(s.startTime), new Date(s.endTime), flips.pauseMinutes);
      if (flip) map.set(s.id, flip);
    }
    return map;
  }, [sessions, observerLon, plannerTelescopeId, plannerTelescopes]);

  const scheduledIds = useMemo(() => new Set(sessions.map(s => s.objectId)), [sessions]);

  // Bound to a local so the onSaveFraming closure keeps the null-narrowing
  // (a property path like detailsSession.sessionId doesn't stay narrowed
  // inside a callback).
  const detailsSessionId = detailsSession?.sessionId ?? null;
  // The block as it is now, so the dialog's times follow its own buttons.
  const detailsBlock = detailsSessionId != null ? sessions.find(x => x.id === detailsSessionId) : undefined;

  // Full target lookup for SessionDetailsModal's "Add to Tonight" button —
  // detailsSession only carries the narrow fields the modal needs to render,
  // not the full PlannerTarget handleQuickAdd requires.
  const detailsTarget = useMemo(
    () => detailsSession ? planner?.targets.find(t => t.id === detailsSession.objectId) : undefined,
    [detailsSession, planner?.targets],
  );

  // Where the moon is above the horizon across this night, for the timeline
  // band and the hero's rise/set readout. The server's times, so they match
  // the forecast's.
  const moonUp = planner?.moonUpIntervals;
  const moonIntervals: Interval[] = useMemo(
    () => (!timelineStart || !timelineEnd ? [] : (moonUp ?? [])
      .map(m => ({ start: Math.max(Date.parse(m.start), timelineStart.getTime()), end: Math.min(Date.parse(m.end), timelineEnd.getTime()) }))
      .filter(m => m.end > m.start)),
    [moonUp, timelineStart, timelineEnd],
  );

  const moonRise = useMemo(() => {
    if (!timelineStart) return null;
    const first = moonIntervals.find(m => m.start > timelineStart.getTime() + 60_000);
    return first ? new Date(first.start) : null;
  }, [moonIntervals, timelineStart]);
  const moonSet = useMemo(() => {
    if (!timelineEnd) return null;
    const last = moonIntervals.find(m => m.end < timelineEnd.getTime() - 60_000);
    return last ? new Date(last.end) : null;
  }, [moonIntervals, timelineEnd]);

  // Broadband or narrowband for the night, from the Moon over the dark window.
  const nightMoonIllumination = planner?.moonIllumination ?? null;
  const filterAdvice = useMemo(() => {
    if (!moonUp || !nightStart || !nightEnd || nightMoonIllumination == null) return null;
    return nightFilterAdvice({ darkStart: nightStart, darkEnd: nightEnd, moonUp: moonIntervals, moonIllumination: nightMoonIllumination });
  }, [moonUp, moonIntervals, nightStart, nightEnd, nightMoonIllumination]);

  // Everything the Sky Forecast's hero and ribbon need to draw this night end
  // to end. The server only reports twilight for "tonight", so the phases come
  // from the same client-side sun-angle table the timeline gradient uses, and
  // the Moon's hours from the intervals computed above.
  const nightAstro: NightAstro | null = useMemo(() => {
    const sunsetIso = planner?.sunset ?? null;
    const sunriseIso = planner?.sunrise ?? null;
    if (!sunsetIso || !sunriseIso || !twilight) return null;

    const hoursBetween = (a: Date | null, b: Date | null) =>
      a && b && b.getTime() > a.getTime()
        ? Math.round(((b.getTime() - a.getTime()) / 3_600_000) * 10) / 10
        : 0;

    return {
      moonIllumination: planner?.moonIllumination ?? 0,
      // 'Unknown' stays a plain English sentinel here, same convention as the
      // other canonical moon-phase names from the server — translated once,
      // at display time, via translateMoonPhase (see moonPhase.unknown).
      moonPhase: planner?.moonPhase ?? 'Unknown',
      moonRise: moonRise?.toISOString() ?? null,
      moonSet: moonSet?.toISOString() ?? null,
      sunset: sunsetIso,
      sunrise: sunriseIso,
      astronomicalTwilightEnd: (twilight.astroEnd ?? twilight.nauticalEnd)?.toISOString() ?? sunsetIso,
      astronomicalTwilightStart: (twilight.astroStart ?? twilight.nauticalStart)?.toISOString() ?? sunriseIso,
      nauticalTwilightEnd: (twilight.nauticalEnd ?? twilight.civilEnd)?.toISOString() ?? sunsetIso,
      nauticalTwilightStart: (twilight.nauticalStart ?? twilight.civilStart)?.toISOString() ?? sunriseIso,
      darkHours: hoursBetween(twilight.astroEnd, twilight.astroStart),
      nauticalDarkHours: hoursBetween(twilight.nauticalEnd, twilight.nauticalStart),
      imagingWindow: astroWindow?.imagingWindow ?? null,
      night: {
        reason: astroWindow?.reason ?? null, level: astroWindow?.level ?? null, darkestAt: astroWindow?.darkestAt,
        sunDepth: astroWindow?.sunDepth, nextDarkDate: astroWindow?.nextDarkDate,
      },
    };
  }, [planner?.sunset, planner?.sunrise, planner?.moonIllumination, planner?.moonPhase, twilight, astroWindow, moonRise, moonSet]);

  const canOpenWeather = nightAstro != null && nightForecastHours.length > 1;

  const openWeather = useCallback((hour?: ForecastHour) => {
    setWeatherHourTime(hour?.time ?? null);
    setWeatherOpen(true);
  }, []);

  const refreshForecast = useCallback(async () => {
    if (!effectiveSiteId) return;
    setRefreshingForecast(true);
    try {
      await queryClient.fetchQuery({
        queryKey: ['forecast', effectiveSiteId],
        queryFn: () => getForecastForSite(effectiveSiteId, true),
        staleTime: 0,
      });
    } catch {
      // A failed refresh leaves the cached forecast on screen, which is the
      // right outcome: the popup keeps showing the last good data.
    } finally {
      setRefreshingForecast(false);
    }
  }, [effectiveSiteId, queryClient]);

  // Empty stretches of the dark window. Offered on the timeline as something to
  // fill rather than left as dead space.
  const gaps = useMemo(() => {
    const from = nightStart ?? timelineStart;
    const to = nightEnd ?? timelineEnd;
    if (!from || !to) return [];
    return findGaps(sessions, new Date(nightLeftFrom(from.getTime(), to.getTime(), nowMs)), to, MIN_GAP_MINUTES);
  }, [sessions, nightStart, nightEnd, timelineStart, timelineEnd, nowMs]);

  const plannedMinutes = useMemo(() => {
    const from = nightStart ?? timelineStart;
    const to = nightEnd ?? timelineEnd;
    if (!from || !to) return 0;
    return sumPlannedMinutes(sessions, new Date(nightLeftFrom(from.getTime(), to.getTime(), nowMs)), to);
  }, [sessions, nightStart, nightEnd, timelineStart, timelineEnd, nowMs]);

  const dragDeltaMap = useMemo(() => {
    const m = new Map<number, number>();
    if (activeBlockDrag) m.set(activeBlockDrag.id, activeBlockDrag.deltaY);
    return m;
  }, [activeBlockDrag]);

  // When each target was last added by a press. The second press of a double click would plan it twice: in the same slot if it
  // lands before the first block is drawn, in the next free one if after.
  const pressedAt = useRef(new Map<string, number>());

  /**
   * Schedule a target without dragging: drop it at its highest point in the
   * night that is still free. This is what makes the planner usable on a
   * touch screen, where dragging out of a scrolling list is not workable.
   */
  const handleQuickAdd = useCallback(
    (target: PlannerTarget, within?: { start: number; end: number }) => {
      if (Date.now() - (pressedAt.current.get(target.id) ?? 0) < DOUBLE_PRESS_MS) return;
      setQuickAddNotice(null);
      if (observerLat == null || observerLon == null || !timelineStartIso || !timelineEndIso) {
        setQuickAddNotice(t('plannerPage.quickAddNoWindow'));
        return;
      }
      // From an empty stretch's suggestion, the block goes inside that stretch.
      const nightFrom = Date.parse(darkStartIso ?? timelineStartIso);
      const nightTo = Date.parse(darkEndIso ?? timelineEndIso);
      const placed = placeBlock({
        ra: target.ra,
        dec: target.dec,
        lat: observerLat,
        lon: observerLon,
        nightStart: new Date(within ? Math.max(nightFrom, within.start) : nightFrom).toISOString(),
        nightEnd: new Date(within ? Math.min(nightTo, within.end) : nightTo).toISOString(),
        busy: sessions.map(s => ({ start: Date.parse(s.startTime), end: Date.parse(s.endTime) })),
        moonIllumination: planner?.moonIllumination ?? undefined,
      });
      if (!placed.ok) {
        setQuickAddNotice(t(placed.reason === 'down' ? 'plannerPage.quickAddDown' : 'plannerPage.quickAddFull', { name: target.name }));
        return;
      }

      pressedAt.current.set(target.id, Date.now());
      createMutate({
        objectId: target.id,
        objectName: target.name,
        ra: target.ra,
        dec: target.dec,
        startTime: placed.start.toISOString(),
        endTime: placed.end.toISOString(),
      });
      setMobilePane('schedule');
    },
    [observerLat, observerLon, timelineStartIso, timelineEndIso, darkStartIso, darkEndIso, sessions, createMutate, planner?.moonIllumination, t],
  );

  /**
   * The Wishlist panel's "Add all visible tonight" bulk action: the same
   * highest-free-slot placement as handleQuickAdd above, run for several
   * targets in one pass. Sequential with a locally-accumulated busy list
   * (rather than looping handleQuickAdd's optimistic mutation) so each slot
   * sees the ones already placed in this same batch instead of racing
   * against stale `sessions` state.
   */
  // Pulled into locals so the callback's dependency list names exactly what it
  // reads. Naming `planner?.targets` there makes the React Compiler infer the
  // whole `planner` object and refuse to preserve the memoization. The targets
  // are `plannerTargets` above, tonight's comets included.
  const plannerMoonIllumination = planner?.moonIllumination;
  const handleAddAllWishlistToPlan = useCallback(async (wishlistTargets: WishlistItem[]) => {
    if (observerLat == null || observerLon == null || !timelineStartIso || !timelineEndIso) return;
    const busy = sessions.map(s => ({ start: new Date(s.startTime).getTime(), end: new Date(s.endTime).getTime() }));
    const candidates = wishlistTargets
      .map(item => plannerTargets?.find(t => t.id === item.objectId))
      .filter((t): t is PlannerTarget => !!t);

    const left: string[] = [];
    setAddingAllWishlist(true);
    setAddAllWishlistError(null);
    setQuickAddNotice(null);
    try {
      for (const target of candidates) {
        const placed = placeBlock({
          ra: target.ra,
          dec: target.dec,
          lat: observerLat,
          lon: observerLon,
          nightStart: darkStartIso ?? timelineStartIso,
          nightEnd: darkEndIso ?? timelineEndIso,
          busy,
          moonIllumination: plannerMoonIllumination ?? undefined,
        });
        if (!placed.ok) { left.push(target.name); continue; }
        await createPlannedSession(placeBody({
          objectId: target.id,
          objectName: target.name,
          ra: target.ra,
          dec: target.dec,
          startTime: placed.start.toISOString(),
          endTime: placed.end.toISOString(),
        }));
        busy.push({ start: placed.start.getTime(), end: placed.end.getTime() });
      }
      if (left.length > 0) setQuickAddNotice(t('plannerPage.addAllLeftOut', { names: left.join(', ') }));
      await queryClient.invalidateQueries({ queryKey: ['planned-sessions'] });
    } catch (err) {
      // Same trap as copying the previous night below: a batch that failed
      // part-way must not look like a completed one. The blocks added before
      // the failure stay, so the message says some may be missing. An empty
      // string means "no message from the server", rendered as the generic one.
      setAddAllWishlistError(err instanceof Error ? err.message : '');
      await queryClient.invalidateQueries({ queryKey: ['planned-sessions'] });
    } finally {
      setAddingAllWishlist(false);
    }
  }, [observerLat, observerLon, timelineStartIso, timelineEndIso, darkStartIso, darkEndIso, sessions, plannerTargets, plannerMoonIllumination, queryClient, placeBody, t]);

  const darkMs = useMemo(() => (nightStart && nightEnd ? { start: nightStart.getTime(), end: nightEnd.getTime() } : null), [nightStart, nightEnd]);
  /** The best few targets not yet on the night and still up, offered inside an empty stretch. */
  const gapSuggestions = useMemo<GapSuggestion[]>(() => {
    return targetsStillUp(planner?.targets ?? [], nowMs, darkMs)
      .filter(x => !scheduledIds.has(x.id))
      .sort((a, b) => bestOrder(b) - bestOrder(a))
      .slice(0, 6)
      .map(x => ({ id: x.id, name: x.name, majorAxisArcmin: x.majorAxisArcmin, peakMs: x.maxAltTime ? Date.parse(x.maxAltTime) : null }));
  }, [planner?.targets, scheduledIds, nowMs, darkMs]);

  const handleAddSuggestion = useCallback((id: string, gap: NightGap) => {
    const target = planner?.targets.find(x => x.id === id);
    if (target) handleQuickAdd(target, { start: gap.start, end: gap.end });
  }, [planner?.targets, handleQuickAdd]);

  /** Fill an empty stretch by running the auto-planner over just that window. */
  const handleFillGap = useCallback((gap: NightGap) => {
    setAutoPlanRange({ start: new Date(gap.start), end: new Date(gap.end), clearFirst: false });
    setAutoPlanOpen(true);
  }, []);

  // Apply an auto-generated plan: optionally wipe this night's blocks first,
  // then create each new block. We write through the raw API and invalidate
  // once at the end rather than firing the optimistic createMut per block,
  // which would thrash the cache and the connection pool. Errors propagate to
  // AutoPlanModal.handleApply, which surfaces them instead of silently closing.
  const integrationProgressFor = useIntegrationProgress();
  const applyAutoPlan = useCallback(
    async (blocks: PlanBlock[], clearFirst: boolean) => {
      if (clearFirst && timelineStartIso && timelineEndIso) {
        // Read the night's current blocks fresh from the server, not the query
        // cache: the cache can be stale (blocks added on another device, or
        // this exact date range was never populated because the user arrived
        // via a different range), and a stale read leaves old blocks in place
        // for the new plan to stack on top of.
        const current = await listPlannedSessions({ from: timelineStartIso, to: timelineEndIso });
        await Promise.all(current.filter(s => s.id > 0).map(s => deletePlannedSession(s.id)));
      }
      for (const b of blocks) {
        // An object with integration goals gets the filter with the most time
        // left that the Moon allows on this block: the plan's own pick when it
        // was built favoring goals, else worked out here. Others keep the
        // plan's band.
        const pick = b.filter !== undefined
          ? { filter: b.filter, band: b.filterBand }
          : suggestFilter(integrationProgressFor(b.target.id), {
            minSeparation: b.moonSeparation,
            illumination: nightMoonIllumination ?? 0,
          });
        await createPlannedSession(placeBody({
          objectId: b.target.id,
          objectName: b.target.name,
          ra: b.target.ra,
          dec: b.target.dec,
          startTime: b.start.toISOString(),
          endTime: b.end.toISOString(),
          filterBand: pick?.band ?? b.filterBand ?? null,
          filter: pick?.filter ?? null,
        }));
      }
      await queryClient.invalidateQueries({ queryKey: ['planned-sessions'] });
    },
    [queryClient, timelineStartIso, timelineEndIso, integrationProgressFor, nightMoonIllumination, placeBody],
  );

  /**
   * "Optimize plan": keep every block and its exact length, but reorder them
   * into one back-to-back run through the best hours for altitude, the Moon,
   * the visible sky and the forecast. Blocks that have already started stay
   * where they are — a run in progress is not moved out from under the mount —
   * and only what is still ahead tonight is rearranged.
   */
  const handleArrangeNight = useCallback(async () => {
    if (arrangingPlan) return;
    if (observerLat == null || observerLon == null || !timelineStartIso || !timelineEndIso) {
      setArrangeNotice(t('plannerActions.optimizeNeedsTwo'));
      return;
    }
    const nowMs = Date.now();
    const tStart = new Date(timelineStartIso);
    const tEnd = new Date(timelineEndIso);
    const windowStart = darkStartIso ? new Date(darkStartIso) : tStart;
    const windowEnd = darkEndIso ? new Date(darkEndIso) : tEnd;

    const movable = sessions.filter(
      s => s.id > 0 && new Date(s.startTime).getTime() > nowMs,
    );
    if (movable.length < 2) {
      setArrangeNotice(t('plannerActions.optimizeNeedsTwo'));
      return;
    }

    // A block already underway keeps its slot, and the pack cannot start
    // before it ends.
    const fixedEndMs = sessions.reduce((latest, s) => {
      const start = new Date(s.startTime).getTime();
      return s.id > 0 && start <= nowMs ? Math.max(latest, new Date(s.endTime).getTime()) : latest;
    }, 0);
    const earliest = new Date(Math.max(windowStart.getTime(), nowMs, fixedEndMs));

    const result = arrangeNight({
      blocks: movable.map(s => ({
        id: s.id,
        ra: s.ra,
        dec: s.dec,
        durationMinutes: Math.max(
          1,
          (new Date(s.endTime).getTime() - new Date(s.startTime).getTime()) / 60_000,
        ),
        filterBand: s.filterBand ?? null,
        currentStartMs: new Date(s.startTime).getTime(),
      })),
      lat: observerLat,
      lon: observerLon,
      windowStart: earliest,
      windowEnd,
      moonIllumination: planner?.moonIllumination ?? null,
      minAlt: currentSite?.minAlt ?? null,
      visibleSkyMap,
      forecast: nightForecastHours,
    });

    if (!result.ok) {
      setArrangeNotice(
        result.reason === 'too-long'
          ? t('plannerActions.optimizeTooLong')
          : t('plannerActions.optimizeNeedsTwo'),
      );
      return;
    }

    const previousById = new Map(movable.map(s => [s.id, s]));
    const changes = result.blocks.filter(b => {
      const s = previousById.get(b.id);
      return s != null && (
        s.startTime !== b.start.toISOString() || s.endTime !== b.end.toISOString()
      );
    });
    if (changes.length === 0) {
      setArrangeNotice(t('plannerActions.optimizeAlreadyTidy'));
      return;
    }

    // A comet's block moved to other times is at the comet's position then; Undo puts back the old position too.
    const positionById = new Map(changes.flatMap(b => {
      const s = previousById.get(b.id);
      return s ? [[b.id, movedBodyPosition(s.objectId, b.start.toISOString(), b.end.toISOString())] as const] : [];
    }));
    const undo = changes.flatMap(b => {
      const s = previousById.get(b.id);
      if (!s) return [];
      const moved = 'ra' in (positionById.get(b.id) ?? {});
      return [{ id: s.id, startTime: s.startTime, endTime: s.endTime, ...(moved ? { ra: s.ra, dec: s.dec } : {}) }];
    });

    setArrangingPlan(true);
    setArrangeNotice(null);
    setArrangeUndo(null);

    // Move every block in the cache at once so the timeline settles as one
    // arrangement instead of jumping block by block.
    const arrangedById = new Map(result.blocks.map(b => [b.id, b]));
    queryClient.setQueriesData<PlannedSession[]>({ queryKey: ['planned-sessions'] }, old =>
      old
        ? old.map(s => {
            const arranged = arrangedById.get(s.id);
            return arranged
              ? { ...s, startTime: arranged.start.toISOString(), endTime: arranged.end.toISOString(), ...positionById.get(s.id) }
              : s;
          })
        : old,
    );

    try {
      for (const change of changes) {
        await updatePlannedSession(change.id, {
          startTime: change.start.toISOString(),
          endTime: change.end.toISOString(),
          ...positionById.get(change.id),
        });
      }
      const first = result.blocks[0];
      const last = result.blocks[result.blocks.length - 1];
      setArrangeNotice(
        t('plannerActions.optimizeDone', {
          duration: formatDuration((last.end.getTime() - first.start.getTime()) / 60_000),
        }),
      );
      setArrangeUndo(undo);
    } catch {
      setArrangeNotice(t('plannerActions.optimizeFailed'));
    } finally {
      await queryClient.invalidateQueries({ queryKey: ['planned-sessions'] });
      setArrangingPlan(false);
    }
  }, [
    observerLat,
    observerLon,
    timelineStartIso,
    timelineEndIso,
    darkStartIso,
    darkEndIso,
    sessions,
    arrangingPlan,
    planner?.moonIllumination,
    currentSite?.minAlt,
    visibleSkyMap,
    nightForecastHours,
    queryClient,
    t,
    movedBodyPosition,
  ]);

  const handleUndoArrange = useCallback(async () => {
    if (!arrangeUndo) return;
    const currentIds = new Set(sessions.map(s => s.id));
    setArrangingPlan(true);
    try {
      for (const previous of arrangeUndo) {
        if (!currentIds.has(previous.id)) continue;
        await updatePlannedSession(previous.id, {
          startTime: previous.startTime,
          endTime: previous.endTime,
          ...(previous.ra != null && previous.dec != null ? { ra: previous.ra, dec: previous.dec } : {}),
        });
      }
      setArrangeUndo(null);
      setArrangeNotice(null);
    } catch {
      setArrangeNotice(t('plannerActions.optimizeFailed'));
    } finally {
      await queryClient.invalidateQueries({ queryKey: ['planned-sessions'] });
      setArrangingPlan(false);
    }
  }, [arrangeUndo, sessions, queryClient, t]);

  const stepDate = useCallback((days: number) => {
    setDateTouched(true);
    setSelectedDate(d => addDays(d, days));
    // The optimize result and its Undo belong to the night they were run on.
    setArrangeNotice(null);
    setArrangeUndo(null);
  }, []);

  const pickDate = useCallback((d: Date) => {
    setDateTouched(true);
    setSelectedDate(d);
    setArrangeNotice(null);
    setArrangeUndo(null);
  }, []);

  // Memoized so LibraryPanel's row-level React.memo (LibraryRow/UnobservableRow)
  // isn't defeated by a fresh arrow on every render — onDragMove fires a state
  // update on every pointermove of a block drag, and without this, that
  // re-rendered up to RESULT_CAP (200) library rows per drag tick. Defined
  // above the early returns below: a hook can't be called conditionally.
  const handleShowTargetDetails = useCallback((t: Pick<PlannerTarget, 'id' | 'name' | 'ra' | 'dec' | 'majorAxisArcmin' | 'minorAxisArcmin'>) => {
    setDetailsSession({
      sessionId: null,
      objectId: t.id,
      objectName: t.name,
      ra: t.ra,
      dec: t.dec,
      majorAxisArcmin: t.majorAxisArcmin,
      minorAxisArcmin: t.minorAxisArcmin,
      framingSetup: null,
    });
  }, []);

  // Same reasoning as handleShowTargetDetails above: ScheduledImagingBlock is
  // also React.memo'd, and an inline arrow here would re-render every block on
  // every pointermove of a drag.
  const handleDeleteSession = useCallback((id: number) => {
    if (id > 0) deleteMutate(id);
  }, [deleteMutate]);
  const handleShowSessionDetails = useCallback((s: PlannedSession) => {
    setDetailsSession({
      // A still-optimistic block (negative temp id, see makeTempId) can't be
      // saved into yet — treat it like an unscheduled candidate until the
      // real row comes back.
      sessionId: s.id > 0 ? s.id : null,
      objectId: s.objectId,
      objectName: s.objectName,
      ra: s.ra,
      dec: s.dec,
      majorAxisArcmin: planner?.targets.find(t => t.id === s.objectId)?.majorAxisArcmin ?? null,
      minorAxisArcmin: planner?.targets.find(t => t.id === s.objectId)?.minorAxisArcmin ?? null,
      framingSetup: s.framingSetup,
      filterBand: s.filterBand ?? null,
      filter: s.filter ?? null,
      start: new Date(s.startTime),
      end: new Date(s.endTime),
    });
  }, [planner?.targets]);
  // Memoized for the same reason as the other block-row callbacks above:
  // ScheduledImagingBlock is React.memo'd and this is passed to every block.
  const handleShowFraming = useCallback((s: PlannedSession) => {
    setFramingSession(s);
  }, []);

  // ── Render ─────────────────────────────────────────────────────────────
  // Before the loading line: the targets are never asked for without a location.
  if (sitesFailed) {
    return <div className="py-16"><QueryFailure queries={siteQueries} /></div>;
  }

  if (sitesLoading || plannerQuery.isLoading) {
    return <div className={`p-6 ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>{t('plannerPage.loading')}</div>;
  }

  // A failed query used to render the loaded page with empty targets, moon 0
  // and no window: an empty plan that looks like a real answer. Say so instead.
  // A failed refresh keeps the night already on screen.
  const targetQueries = [heldFailure(plannerQuery)];
  if (failedQueries(targetQueries).length > 0) {
    return <div className="py-16"><QueryFailure queries={targetQueries} /></div>;
  }

  if (planner && !planner.locationSet) {
    // Wrapped in the same anchor as the fully-loaded planner below (not a
    // second, parallel one): a brand-new install always reaches this branch
    // during the tour's "planner" step, since onboarding never asks for a
    // location. Without the anchor here, that step has nothing to spotlight
    // and silently falls back to a floating, unhighlighted card.
    //
    // During the tour this branch should not be reached: starting the tour
    // fills in coordinates on the active site (see sampleLibrary.ts), so the
    // real Planner renders and the step demonstrates the actual feature. This
    // stays the honest fallback for everyone else, and for the moment before
    // that request lands.
    return (
      <TourAnchor id="planner" className="block">
        <LocationPrompt
          isDark={isDark}
          isNight={isNight}
          isSpace={isSpace}
          subText={isDark ? 'text-slate-400' : 'text-slate-600'}
          invalidateKeys={[['planner-targets'], ['settings']]}
        />
      </TourAnchor>
    );
  }

  // Auto-plan scheduling window. The button is offered whenever there's a real
  // dark window to fill for the selected location and date. The actual start
  // ("now" rounded up when we're already into tonight, else dusk) is captured
  // in the click handler below, since reading the clock during render is impure.
  //
  // The window bounds are computed as millisecond numbers, taking the timeline
  // edges from the immutable ISO strings (Date.parse) rather than the
  // timelineStart/End Date objects. Calling a method like .getTime() on those
  // Dates here, after the drag/resize callbacks, makes the React Compiler treat
  // them (and the ISO strings the callbacks depend on) as possibly-mutated and
  // disables their memoization.
  const planWindowStartMs =
    nightStart != null ? nightStart.getTime() : timelineStartIso != null ? Date.parse(timelineStartIso) : null;
  const planWindowEndMs =
    nightEnd != null ? nightEnd.getTime() : timelineEndIso != null ? Date.parse(timelineEndIso) : null;
  const canAutoPlan =
    !sessionsFailed &&
    observerLat != null &&
    observerLon != null &&
    planWindowStartMs != null &&
    planWindowEndMs != null &&
    planWindowStartMs < planWindowEndMs - 15 * 60_000;
  const nightLabel = isToday ? t('plannerPage.tonight') : formatPlannerDate(selectedDate);

  const openAutoPlan = () => {
    if (planWindowStartMs == null || planWindowEndMs == null) return;
    let startMs = planWindowStartMs;
    if (isToday) {
      const nowMs = Date.now();
      if (nowMs > planWindowStartMs) {
        const FIVE = 5 * 60_000;
        startMs = Math.ceil(nowMs / FIVE) * FIVE;
      }
    }
    setAutoPlanRange({ start: new Date(startMs), end: new Date(planWindowEndMs), clearFirst: true });
    setAutoPlanOpen(true);
  };

  const hasWindow = timelineStart != null && timelineEnd != null;
  const canSchedule = hasWindow && !sessionsFailed;

  const targetsPane = (
    <LibraryPanel
      targets={plannerTargets}
      initialQuery={initialSearch}
      observerLat={observerLat}
      observerLon={observerLon}
      nightStart={nightStart ?? timelineStart}
      nightEnd={nightEnd ?? timelineEnd}
      otherNight={!isToday}
      minAlt={currentSite?.minAlt ?? null}
      visibleSkyMap={visibleSkyMap}
      observerTimezone={observerTimezone}
      scheduledIds={scheduledIds}
      onQuickAdd={canSchedule ? handleQuickAdd : undefined}
      onShowDetails={handleShowTargetDetails}
      onOpenExplore={() => navigate(`/explore/all?visibility=tonight&sort=tonight&night=${selectedDateKey}`)}
      cometsPanel={({ query, formId, clear }) => (
        <CometsPanel
          data={comets}
          loading={cometsQuery.isLoading}
          isDark={isDark}
          observerTimezone={observerTimezone}
          query={query}
          formId={formId}
          onAdded={clear}
          scheduledIds={scheduledIds}
          onQuickAdd={canSchedule ? handleQuickAdd : undefined}
          onShowDetails={handleShowTargetDetails}
        />
      )}
      cometCount={query => comets?.bodies.filter(b => cometMatches(b, query)).length ?? 0}
    />
  );

  const canShareNight = sessions.length > 0 && hasWindow;
  const canOptimize = hasWindow && sessions.length >= 2 && sessions.every(s => s.id > 0) && !arrangingPlan;
  const scheduleActions = (
    <>
      {prevNightCount > 0 && (
        <Tip text={t('plannerActions.copyLastNightTitle')} describe={false} className="inline-flex">
          <button
            type="button"
            onClick={handleCopyFromPrevNight}
            disabled={copyingPrevNight}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-white/80 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
          >
            <Copy className="h-3 w-3" />
            {copyingPrevNight ? t('plannerActions.copying') : t('plannerActions.copyLastNight')}
          </button>
        </Tip>
      )}
      <Tip
        text={canOptimize ? t('plannerActions.optimizeTitle') : t('plannerActions.optimizeNeedsTwo')}
        describe={false}
        className="inline-flex"
      >
        <Button
          variant="secondary"
          size="sm"
          onClick={handleArrangeNight}
          disabled={!canOptimize}
          aria-label={t('plannerActions.optimize')}
          // Off, it keeps a fill on Light: the timeline header there is a mid blue that a muted label cannot be read on.
          className={isDark ? '' : 'disabled:bg-slate-100!'}
        >
          {arrangingPlan ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" />
          )}
          <span className="hidden sm:inline">
            {arrangingPlan ? t('plannerActions.optimizing') : t('plannerActions.optimize')}
          </span>
        </Button>
      </Tip>
      <Tip
        text={!isAdmin ? t('planRun.adminOnly') : canShareNight ? t('plannerActions.runTitle') : t('plannerActions.nothingToRun')}
        describe={false}
        className="inline-flex"
      >
        <Button
          size="sm"
          onClick={() => setRunOpen(true)}
          disabled={!canShareNight || !isAdmin}
          aria-label={t('plannerActions.run')}
        >
          <Play className="h-3.5 w-3.5" />
          {t('plannerActions.run')}
        </Button>
      </Tip>
      <Tip text={canShareNight ? t('plannerActions.shareTitle') : t('plannerActions.nothingToShare')} describe={false} className="inline-flex">
        <button
          type="button"
          onClick={() => setShareOpen(true)}
          disabled={!canShareNight}
          aria-label={t('plannerActions.share')}
          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-white/80 transition hover:bg-white/10 hover:text-white disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-white/80"
        >
          <Share2 className="h-3.5 w-3.5" />
        </button>
      </Tip>
    </>
  );

  const schedulePane = sessionsFailed ? (
    <div className="h-full overflow-y-auto">
      <QueryFailure queries={[heldFailure(sessionsQuery)]} />
    </div>
  ) : hasWindow ? (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl bg-slate-950 ring-1 ring-inset ring-white/10 hero-panel">
      <div className="min-h-0 flex-1">
        <ScheduleTimeline
          ref={timelineRef}
          onScaleChange={(v) => { pxPerMinuteRef.current = v; }}
          nightStart={timelineStart!}
          nightEnd={timelineEnd!}
          darkStart={nightStart ?? undefined}
          darkEnd={nightEnd ?? undefined}
          twilight={twilight}
          sessions={sessions}
          visibilityById={visibilityById}
          moonById={moonById}
          flipById={flipById}
          thumbnailById={thumbnailById}
          dragDeltaById={dragDeltaMap}
          resizeDeltaById={resizePreview}
          forecastHours={nightForecastHours}
          onSelectWeatherHour={canOpenWeather ? openWeather : undefined}
          moonIllumination={planner?.moonIllumination ?? 0}
          moonIntervals={moonIntervals}
          gaps={gaps}
          onFillGap={canAutoPlan ? handleFillGap : undefined}
          suggestions={gapSuggestions}
          onAddSuggestion={hasWindow ? handleAddSuggestion : undefined}
          onCopyPrevNight={hasWindow ? handleCopyFromPrevNight : undefined}
          copyingPrevNight={copyingPrevNight}
          prevNightCount={prevNightCount}
          plannedMinutes={plannedMinutes}
          targetCount={sessions.length}
          bestWindow={conditions?.bestWindow ?? null}
          passedWindow={conditions?.passedWindow ?? null}
          onDelete={handleDeleteSession}
          onResize={handleResize}
          observerTimezone={observerTimezone}
          onShowDetails={handleShowSessionDetails}
          onShowFraming={handleShowFraming}
          headerActions={scheduleActions}
        />
      </div>
      {/* The band chart squeezes a 12-hour axis into the pane width, so it is
          only legible from tablet up. On a phone the timeline takes the height
          instead. */}
      {observerLat != null && observerLon != null && sessions.length > 0 && (
        <div className="hidden shrink-0 md:block">
          <AltitudeBandChart
            nightStart={timelineStart!}
            nightEnd={timelineEnd!}
            sessions={sessions}
            observerLat={observerLat}
            observerLon={observerLon}
            minAlt={currentSite?.minAlt}
            observerTimezone={observerTimezone}
            twilight={twilight}
          />
        </div>
      )}
    </div>
  ) : (
    <div className={`flex h-full items-center justify-center rounded-2xl border p-6 text-center text-sm ${
      isDark ? 'border-slate-800 bg-slate-900/60 text-slate-400' : 'border-slate-200 bg-white text-slate-600'
    }`}>
      {t('plannerPage.noObservableWindow')}
    </div>
  );

  // From lg up the page is one screen tall (the nav is 4rem plus a 1px border,
  // and the layout pads 2rem above and below) and the two panes take whatever
  // the banner and the night row leave, scrolling inside themselves. Below lg
  // the panes are tabs with a height of their own and the page scrolls.
  return (
    <div className="-mt-3 flex flex-col gap-4 lg:h-[calc(100dvh-7.25rem-var(--safe-top)-1px)] lg:min-h-[40rem]">
      <TourAnchor id="planner" className="block shrink-0">
      <NightHero
        date={selectedDate.getMonth() !== settingsToday.getMonth() || selectedDate.getFullYear() !== settingsToday.getFullYear() ? selectedDate : undefined}
        conditions={conditions}
        noWindowReason={astroWindow?.reason}
        level={astroWindow?.level}
        nextDarkDate={astroWindow?.nextDarkDate}
        moonIllumination={planner?.moonIllumination ?? 0}
        moonPhase={planner?.moonPhase ?? 'Unknown'}
        moonRise={moonRise}
        moonSet={moonSet}
        filterAdvice={filterAdvice}
        timeZone={observerTimezone}
        canAutoPlan={canAutoPlan}
        onAutoPlan={openAutoPlan}
        onOpenWeather={canOpenWeather ? () => openWeather() : undefined}
        nightPicker={
          <NightStripCompact
            nights={nights}
            selectedKey={selectedDateKey}
            onSelect={pickDate}
            onStep={stepDate}
            onOpenCalendar={() => setCalendarOpen(true)}
            accent={accent}
          />
        }
        status={
          <SaveIndicator
            isPending={createMut.isPending || updateMut.isPending || deleteMut.isPending}
          />
        }
      />
      </TourAnchor>

      {/* Pick a night, then read that night. The night picker only needs a
          week of width, so the plan-level actions share its row. On a phone the
          row does not wrap: the night strip gives up width so the wishlist
          button stays beside it instead of sitting alone on a second line. */}
      {/* Hidden from 1440px up while the banner is collapsed: the slim picker is
          in the banner then, which gives the targets and the schedule the row. */}
      <div className={`flex shrink-0 items-center justify-between gap-3 sm:flex-wrap min-[1440px]:hidden`}>
        <NightStrip
          nights={nights}
          selectedKey={selectedDateKey}
          onSelect={pickDate}
          onStep={stepDate}
          onOpenCalendar={() => setCalendarOpen(true)}
        />
        <PlannerActions
          isDark={isDark}
          wishlistCount={wishlist.items.length}
          onOpenWishlist={() => setWishlistOpen(true)}
        />
      </div>

      {copyPrevNightError && (
        <div className="shrink-0 rounded-xl border border-red-500/30 bg-red-500/15 px-3 py-2 text-xs text-red-400">
          {copyPrevNightError}
        </div>
      )}

      {addAllWishlistError !== null && (
        <div role="alert" className="shrink-0 rounded-xl border border-red-500/30 bg-red-500/15 px-3 py-2 text-xs text-red-400">
          {addAllWishlistError || t('plannerPage.addAllWishlistFailed')}
        </div>
      )}

      {planChangeFailed && (
        <div role="alert" className="shrink-0 rounded-xl border border-red-500/30 bg-red-500/15 px-3 py-2 text-xs text-red-400">
          {t('plannerPage.planChangeFailed')}
        </div>
      )}

      {quickAddNotice && (
        <div className="shrink-0 rounded-xl border border-amber-500/30 bg-amber-500/15 px-3 py-2 text-xs text-amber-400">
          {quickAddNotice}
        </div>
      )}

      {arrangeNotice && (
        <div
          role="status"
          className="flex shrink-0 items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/15 px-3 py-2 text-xs text-amber-400"
        >
          <span>{arrangeNotice}</span>
          {arrangeUndo && (
            <button
              type="button"
              onClick={handleUndoArrange}
              disabled={arrangingPlan}
              className="shrink-0 rounded-lg px-2 py-0.5 font-medium text-amber-300 underline-offset-2 transition hover:bg-amber-500/15 hover:underline disabled:opacity-50"
            >
              {t('plannerActions.undo')}
            </button>
          )}
        </div>
      )}

      {/* Below lg the two panes do not fit side by side, so they become tabs.
          Quick-add on a target row switches to the schedule, which is the
          confirmation that the tap landed. */}
      <div className="flex gap-2 lg:hidden">
        <PaneTab active={mobilePane === 'targets'} onClick={() => setMobilePane('targets')} isDark={isDark}>
          <ListTree className="h-4 w-4" />
          {t('plannerPage.targetsTab')}
        </PaneTab>
        <PaneTab active={mobilePane === 'schedule'} onClick={() => setMobilePane('schedule')} isDark={isDark}>
          <CalendarRange className="h-4 w-4" />
          {t('plannerPage.scheduleTab')}
          {sessions.length > 0 && (
            <span className="ml-1 rounded-full bg-accent-500 px-1.5 text-[0.625rem] font-semibold text-white tabular-nums">
              {sessions.length}
            </span>
          )}
        </PaneTab>
      </div>

      <DndContext sensors={sensors} onDragStart={onDragStart} onDragMove={onDragMove} onDragEnd={onDragEnd}>
        <div
          className={`grid h-[clamp(30rem,76vh,90rem)] min-h-0 grid-cols-1 gap-4 lg:h-auto lg:min-h-[22rem] lg:flex-1 lg:grid-cols-[minmax(19rem,32%)_1fr] transition-opacity duration-200 ${
            plannerQuery.isFetching ? 'opacity-60' : ''
          }`}
        >
          <div className={`min-h-0 ${mobilePane === 'targets' ? '' : 'hidden'} lg:block`}>
            {targetsPane}
          </div>
          <div className={`min-h-0 ${mobilePane === 'schedule' ? '' : 'hidden'} lg:block`}>
            {schedulePane}
          </div>
        </div>

        {/* Floats with the cursor while dragging from the library, so the user
            can see exactly where their drop will land on the timeline. */}
        <DragOverlay dropAnimation={null}>
          {activeLibraryDrag && (
            <div className="pointer-events-none rounded-xl border border-accent-400 bg-slate-900/95 px-3 py-2 text-sm font-medium text-slate-100 shadow-2xl">
              {formatObjectName(activeLibraryDrag.objectId, activeLibraryDrag.objectName)}
              <div className="mt-0.5 text-[0.6875rem] opacity-80">{t('plannerPage.dropToSchedule')}</div>
            </div>
          )}
        </DragOverlay>
      </DndContext>

      {autoPlanOpen && autoPlanRange && observerLat != null && observerLon != null && (
        <AutoPlanModal
          targets={plannerTargets}
          observerLat={observerLat}
          observerLon={observerLon}
          scheduleStart={autoPlanRange.start}
          scheduleHardEnd={autoPlanRange.end}
          defaultClearFirst={autoPlanRange.clearFirst}
          existingPlanCount={sessions.filter(s => s.id > 0).length}
          moonIllumination={planner?.moonIllumination ?? 0}
          minAlt={currentSite?.minAlt ?? 30}
          visibleSkyMap={visibleSkyMap}
          observerTimezone={observerTimezone}
          nightLabel={nightLabel}
          isDark={isDark}
          onApply={applyAutoPlan}
          onClose={() => setAutoPlanOpen(false)}
        />
      )}

      {runOpen && (
        <RunPlanModal isDark={isDark} isAdmin={isAdmin} sessions={sessions} timeZone={observerTimezone} night={selectedDateKey} onClose={() => setRunOpen(false)} />
      )}

      {shareOpen && timelineStart && timelineEnd && (
        <PlanShareModal
          data={{
            sessions,
            nightStart: nightStart ?? timelineStart,
            nightEnd: nightEnd ?? timelineEnd,
            date: selectedDate,
            moonIllumination: planner?.moonIllumination ?? null,
            moonPhase: planner?.moonPhase ?? null,
            observerLat,
            observerLon,
            timezone: observerTimezone,
          }}
          onClose={() => setShareOpen(false)}
        />
      )}

      {wishlistOpen && (
        <WishlistPanel
          items={wishlist.items}
          itemsPending={wishlist.isLoading}
          listQuery={wishlist.query}
          planQuery={heldFailure(sessionsQuery)}
          targets={planner?.targets ?? []}
          scheduledIds={scheduledIds}
          observerLat={observerLat}
          observerLon={observerLon}
          minAlt={currentSite?.minAlt ?? 20}
          moonIllumination={planner?.moonIllumination}
          observerTimezone={observerTimezone}
          isDark={isDark}
          isNight={isNight}
          isSpace={isSpace}
          onSetPriority={wishlist.setPriority}
          onSetNotes={wishlist.setNotes}
          onRemove={wishlist.remove}
          onQuickAdd={canSchedule ? handleQuickAdd : undefined}
          onAddAllVisibleToPlan={handleAddAllWishlistToPlan}
          addingAll={addingAllWishlist}
          onExpand={() => navigate('/explore?tab=wishlist')}
          onClose={() => setWishlistOpen(false)}
        />
      )}

      {weatherOpen && nightAstro && (
        <NightWeatherModal
          date={selectedDate}
          isToday={isToday}
          hours={nightForecastHours}
          astro={nightAstro}
          darkWindow={
            nightStart && nightEnd ? { start: nightStart.getTime(), end: nightEnd.getTime() } : null
          }
          siteId={effectiveSiteId}
          allHours={forecastHourly}
          nightRatings={forecastQuery.data?.nightRatings ?? []}
          selectedDateKey={selectedDateKey}
          timeZone={observerTimezone}
          tempUnit={tempUnit}
          windUnit={windUnit}
          isDark={isDark}
          initialHourTime={weatherHourTime}
          onRefresh={refreshForecast}
          isRefreshing={refreshingForecast}
          lightPollution={<LightPollutionPill site={currentSite} />}
          onClose={() => setWeatherOpen(false)}
        />
      )}

      {calendarOpen && (
        <PlanCalendar
          selectedDate={selectedDate}
          observerTimezone={observerTimezone}
          onSelect={pickDate}
          onClose={() => setCalendarOpen(false)}
        />
      )}

      {detailsSession && (
        <SessionDetailsModal
          objectId={detailsSession.objectId}
          objectName={detailsSession.objectName}
          ra={detailsSession.ra}
          dec={detailsSession.dec}
          majorAxisArcmin={detailsSession.majorAxisArcmin}
          minorAxisArcmin={detailsSession.minorAxisArcmin}
          observerLat={observerLat}
          observerLon={observerLon}
          observerTimezone={observerTimezone}
          nightStart={nightStart}
          nightEnd={nightEnd}
          minAlt={currentSite?.minAlt}
          isDark={isDark}
          framingSetup={detailsSession.framingSetup}
          onSaveFraming={detailsSessionId != null
            ? (json: string) => updateMutate({ id: detailsSessionId, patch: { framingSetup: json } })
            : undefined}
          onQuickAdd={detailsSession.sessionId == null && canSchedule && detailsTarget
            ? () => handleQuickAdd(detailsTarget)
            : undefined}
          isScheduled={detailsSession.sessionId == null && scheduledIds.has(detailsSession.objectId)}
          isMovingBody={comets?.bodies.some(b => b.body.designation === detailsSession.objectId) ?? false}
          isAlreadyImaged={detailsTarget?.isAlreadyImaged}
          libraryObjectId={detailsTarget?.libraryObjectId}
          moonIllumination={planner?.moonIllumination}
          filterBand={detailsSession.filterBand}
          judgedBand={detailsSession.sessionId != null ? moonById.get(detailsSession.sessionId)?.band : undefined}
          onSetFilterBand={detailsSession.sessionId != null
            ? (band: FilterBand | null) => {
                // A filter picked earlier no longer fits a band set by hand.
                updateMutate({ id: detailsSession.sessionId!, patch: { filterBand: band, filter: null } });
                setDetailsSession(d => (d ? { ...d, filterBand: band, filter: null } : d));
              }
            : undefined}
          blockStart={detailsBlock ? new Date(detailsBlock.startTime) : detailsSession.start ?? null}
          blockEnd={detailsBlock ? new Date(detailsBlock.endTime) : detailsSession.end ?? null}
          onChangeTime={detailsBlock && timelineStartIso && timelineEndIso
            ? {
                night: { start: new Date(timelineStartIso), end: new Date(timelineEndIso) },
                save: ({ start, end }: Span) => updateMutate({
                  id: detailsBlock.id,
                  patch: {
                    startTime: start.toISOString(),
                    endTime: end.toISOString(),
                    ...movedBodyPosition(detailsBlock.objectId, start.toISOString(), end.toISOString()),
                  },
                }),
              }
            : undefined}
          filter={detailsSession.filter}
          onSetFilter={detailsSession.sessionId != null
            ? (name: string | null, band: FilterBand) => {
                updateMutate({ id: detailsSession.sessionId!, patch: { filter: name, filterBand: band } });
                setDetailsSession(d => (d ? { ...d, filter: name, filterBand: band } : d));
              }
            : undefined}
          onClose={() => setDetailsSession(null)}
        />
      )}
      {framingSession && (
        <FramingModal
          catalogId={framingSession.objectId}
          objectName={framingSession.objectName}
          isDark={isDark}
          savedFraming={framingSession.framingSetup}
          onSaveFraming={framingSession.id > 0
            ? (json: string) => updateMutate({ id: framingSession.id, patch: { framingSetup: json } })
            : undefined}
          onClose={() => setFramingSession(null)}
        />
      )}
    </div>
  );
}

function addDays(d: Date, n: number): Date {
  const next = new Date(d);
  next.setDate(next.getDate() + n);
  return next;
}

function PaneTab({
  active,
  onClick,
  isDark,
  children,
}: {
  active: boolean;
  onClick: () => void;
  isDark: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={`inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition ${
        active
          ? choiceSelected(isDark)
          : isDark
            ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
      }`}
    >
      {children}
    </button>
  );
}

function SaveIndicator({ isPending }: { isPending: boolean }) {
  const { t } = useTranslation('planner');
  const [showSaved, setShowSaved] = useState(false);
  const wasPending = useRef(false);

  useEffect(() => {
    const justFinished = wasPending.current && !isPending;
    wasPending.current = isPending;
    if (justFinished) {
      setShowSaved(true);
      const timer = setTimeout(() => setShowSaved(false), 2000);
      return () => clearTimeout(timer);
    }
  }, [isPending]);

  if (!isPending && !showSaved) return null;

  return (
    <span className="inline-flex items-center gap-1 text-[0.625rem] normal-case tracking-normal text-white/50">
      {isPending ? (
        <>
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" />
          {t('plannerPage.saving')}
        </>
      ) : (
        <>
          <Check className="h-3 w-3" />
          {t('plannerPage.saved')}
        </>
      )}
    </span>
  );
}

interface SessionDetailsModalProps {
  objectId: string;
  objectName: string;
  ra: number;
  dec: number;
  majorAxisArcmin: number | null;
  minorAxisArcmin?: number | null;
  observerLat: number | null;
  observerLon: number | null;
  observerTimezone?: string;
  nightStart: Date | null;
  nightEnd: Date | null;
  minAlt: number | undefined;
  isDark: boolean;
  framingSetup: string | null;
  onSaveFraming?: (framingSetupJson: string) => void;
  /** Undefined hides the button entirely — this popup is for an already-
   *  scheduled block (saving a mosaic to it is a different action, above),
   *  or there's no tonight window to schedule into at all. */
  onQuickAdd?: () => void;
  /** True once this object has a block on tonight's timeline, whether it
   *  was there already or was just added — swaps the button for a checkmark. */
  isScheduled?: boolean;
  /** A comet or asteroid. Its position here is tonight's only, so it gets no 12-month chart. */
  isMovingBody: boolean;
  /** From PlannerTarget — undefined when the object isn't in tonight's
   *  target list (e.g. a scheduled block for something no longer visible),
   *  in which case the imaged badge/button just don't render. */
  isAlreadyImaged?: boolean;
  libraryObjectId?: string | null;
  /** Tonight's moon illumination (0-100), for the moon-proximity check. */
  moonIllumination?: number;
  /** The scheduled block's filter type; undefined for an unscheduled target. */
  filterBand?: FilterBand | null;
  /** The filter type the block was judged by: the one set, else the object's usual one. */
  judgedBand?: FilterBand;
  /** Sets the block's filter type (null = not set). Absent for an
   *  unscheduled target, which has no block to set it on. */
  onSetFilterBand?: (band: FilterBand | null) => void;
  /** The scheduled block's window, for its own Moon check. */
  blockStart?: Date | null;
  blockEnd?: Date | null;
  /** The filter picked for the block, if any. */
  filter?: string | null;
  /** Picks a filter (and its band) for the block. */
  onSetFilter?: (filter: string | null, band: FilterBand) => void;
  /** Moves or resizes the block without dragging. Absent for an unscheduled target. */
  onChangeTime?: { night: Span; save: (next: Span) => void };
  onClose: () => void;
}

/** The block's time without dragging, for touch screens and the keyboard. */
function BlockTimeButtons({ block, night, save }: { block: Span; night: Span; save: (next: Span) => void }) {
  const { t } = useTranslation('planner');
  const changes = [
    { label: t('plannerPage.blockEarlier'), next: moveBlock(block, -SNAP_MINUTES, night) },
    { label: t('plannerPage.blockLater'), next: moveBlock(block, SNAP_MINUTES, night) },
    { label: t('plannerPage.blockShorter'), next: resizeBlock(block, 'end', -SNAP_MINUTES, night) },
    { label: t('plannerPage.blockLonger'), next: resizeBlock(block, 'end', SNAP_MINUTES, night) },
  ];
  return (
    <div className="order-last flex w-full flex-wrap items-center gap-1.5" role="group" aria-label={t('plannerPage.blockTimeGroup', { minutes: SNAP_MINUTES })}>
      {changes.map(({ label, next }) => (
        <Button key={label} type="button" variant="secondary" size="sm" disabled={!next} onClick={() => next && save(next)}>
          {label}
        </Button>
      ))}
    </div>
  );
}

function SessionDetailsModal({
  objectId,
  objectName,
  ra,
  dec,
  majorAxisArcmin,
  minorAxisArcmin,
  observerLat,
  observerLon,
  observerTimezone,
  nightStart,
  nightEnd,
  minAlt,
  isDark,
  framingSetup,
  onSaveFraming,
  onQuickAdd,
  isScheduled,
  isMovingBody,
  isAlreadyImaged,
  libraryObjectId,
  moonIllumination,
  filterBand,
  judgedBand,
  onSetFilterBand,
  blockStart,
  blockEnd,
  onChangeTime,
  filter,
  onSetFilter,
  onClose,
}: SessionDetailsModalProps) {
  const { t } = useTranslation('planner');
  const { t: tCatalogs } = useTranslation('catalogs');
  const navigate = useNavigate();
  const hasLocation = observerLat != null && observerLon != null;

  // Default the sky chart to the object's highest point tonight, the natural
  // "when should I image this" moment. Falls back to now when we can't compute
  // a curve (no location). Sample the planner's dark window if we have one,
  // else the sunset-to-sunrise window the altitude chart uses.
  const bestTime = useMemo(() => {
    if (!hasLocation) return new Date();
    const { start, end } = nightStart && nightEnd
      ? { start: nightStart, end: nightEnd }
      : buildObservingWindow(new Date(), observerLat!, observerLon!, observerTimezone);
    const curve = computeAltitudeCurve(ra, dec, observerLat, observerLon, start, end, 5);
    let best = curve[0];
    for (const s of curve) if (s.alt > best.alt) best = s;
    return best?.time ?? new Date();
  }, [hasLocation, ra, dec, observerLat, observerLon, observerTimezone, nightStart, nightEnd]);

  const nowMs = useNowMinute();
  // The numbers the altitude curve is read for: when it peaks, and for how long it stays above the site's minimum.
  const altStats = useMemo(() => {
    if (!hasLocation) return null;
    const { start, end } = nightStart && nightEnd
      ? { start: nightStart, end: nightEnd }
      : buildObservingWindow(new Date(), observerLat!, observerLon!, observerTimezone);
    const step = 5;
    const curve = computeAltitudeCurve(ra, dec, observerLat, observerLon, start, end, step);
    if (curve.length === 0) return null;
    let peak = curve[0];
    for (const sample of curve) if (sample.alt > peak.alt) peak = sample;
    const floor = minAlt ?? 20;
    const above = curve.filter(sample => sample.alt >= floor);
    // Past its best for tonight: say what is left, not a peak that is over.
    const isOver = nowMs > start.getTime() && nowMs < end.getTime() && peak.time.getTime() < nowMs;
    const left = above.filter(sample => sample.time.getTime() >= nowMs);
    const until = left.length > 0 ? left[left.length - 1].time : new Date(nowMs);
    return {
      peak,
      floor,
      over: isOver ? { until, minutes: left.length * step } : null,
      above: above.length > 0
        ? { from: above[0].time, to: new Date(above[above.length - 1].time.getTime() + step * 60_000), minutes: above.length * step }
        : null,
    };
  }, [hasLocation, ra, dec, observerLat, observerLon, observerTimezone, nightStart, nightEnd, minAlt, nowMs]);

  // The year at a glance: tonight's curve says whether the object is worth it
  // now, this says when it is worth it at all, so a target that is low tonight
  // isn't mistaken for one that is never observable. Same chart and same floor
  // (the site minimum) as the catalog and Wishlist cards.
  const { isNight, isSpace } = useTheme();
  const windowPrefs = useActiveWindowPrefs();
  const yearFloor = minAlt ?? 20;
  const bestWindow = useMemo(() => {
    if (isMovingBody || observerLat == null || observerLon == null) return null;
    return computeBestImagingWindow(ra, dec, observerLat, observerLon, yearFloor, observerTimezone, windowPrefs);
  }, [isMovingBody, ra, dec, observerLat, observerLon, yearFloor, observerTimezone, windowPrefs]);

  // Scrubbing the altitude chart drives the sky chart's moment. Null = not
  // scrubbing, so we fall back to the best-altitude default.
  const [scrubTime, setScrubTime] = useState<Date | null>(null);
  const skyTime = scrubTime ?? bestTime;

  // Not Infinity — see the matching comment in WishlistObjectModal, which
  // shares this same query key: a freshly-imported object's description
  // can still be mid-enrichment when this first loads, and an infinite
  // staleTime would pin the empty result for the rest of the tab's life.
  const { data: info } = useQuery({
    queryKey: ['catalog-info', objectId],
    queryFn: () => getCatalogObjectInfo(objectId),
    staleTime: 5 * 60_000,
  });
  const description = info?.description?.trim() || '';
  const wikiUrl = info?.wikiUrl || null;
  // Same "type from the already-fetched catalog info" trick as CatalogObjectModal
  // and WishlistObjectModal — costs no extra request.
  const filterRec = info?.type?.trim() ? filterRecommendations(info.type) : null;

  // Progress toward a goal that already exists, read-only. Goals are set on
  // the object page and in the Wishlist, where a target has been chosen; this
  // modal is reached from a list of tonight's candidates, and its rows and
  // blocks already show what is left.
  const goalObjectId = libraryObjectId ?? objectId;
  const hasGoals = !!useIntegrationProgress()(goalObjectId);

  // Worst-case moon proximity across tonight's whole dark window (not just
  // the currently-scrubbed instant the sky tracker's own caption already
  // shows) — answers "will the moon actually be a problem tonight" as one
  // verdict, the same heuristic ScheduledImagingBlock uses for blocks
  // already on the timeline.
  const moonCheck = useMemo(() => {
    // Re-checked on the values themselves (hasLocation is the same test) so
    // the coordinates narrow without non-null assertions.
    if (observerLat == null || observerLon == null || moonIllumination == null) return null;
    const { start, end } = nightStart && nightEnd
      ? { start: nightStart, end: nightEnd }
      : buildObservingWindow(new Date(), observerLat!, observerLon!, observerTimezone);
    const check = (band: FilterBand) => {
      const m = checkMoonProximity(ra, dec, observerLat, observerLon, start, end, moonIllumination, 10, observerTimezone, band);
      return { ...m, verdict: blockVerdictFor(m.minSeparation, m.threshold, moonIllumination) };
    };
    return { broadband: check('broadband'), narrowband: check('narrowband') };
  }, [ra, dec, observerLat, observerLon, nightStart, nightEnd, moonIllumination, observerTimezone]);

  // The block's own closest approach (the night's for an unscheduled target),
  // for the filter suggestion.
  const suggestionMoon = useMemo(() => {
    if (!hasLocation || moonIllumination == null) return null;
    if (blockStart && blockEnd) {
      const c = checkMoonProximity(ra, dec, observerLat!, observerLon!, blockStart, blockEnd, moonIllumination, 10, observerTimezone);
      return { minSeparation: c.minSeparation, illumination: moonIllumination };
    }
    return moonCheck ? { minSeparation: moonCheck.broadband.minSeparation, illumination: moonIllumination } : null;
  }, [hasLocation, moonIllumination, blockStart, blockEnd, ra, dec, observerLat, observerLon, observerTimezone, moonCheck]);

  const referenceUrl = getCatalogThumbnailUrl(objectId, majorAxisArcmin);
  const referenceFullUrl = getCatalogFullImageUrl(objectId, majorAxisArcmin);
  const [referenceOpen, setReferenceOpen] = useState(false);

  const fov = useResolvedFov();
  const fit = useMemo(() => classifyFit(fov, objectExtentArcmin(null, majorAxisArcmin, minorAxisArcmin)), [fov, majorAxisArcmin, minorAxisArcmin]);
  const fitStrings = useMemo(() => (fit ? fitDisplayStrings(fit, tCatalogs) : null), [fit, tCatalogs]);
  const [framingOpen, setFramingOpen] = useState(false);
  const [descExpanded, setDescExpanded] = useState(false);

  useEffect(() => {
    // Guard against framingOpen: FramingModal below is a nested overlay with
    // its own window-level Escape handler, so without this, one Escape press
    // while Framing & Mosaic is open would close it AND this modal at once.
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !framingOpen) onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, framingOpen]);

  return (
    <>
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
    >
      <BodyScrollLock />
      <div
        className={`relative flex flex-col rounded-3xl shadow-2xl max-w-3xl w-full max-h-[92vh] ${
          isDark ? 'bg-slate-900 text-slate-100' : 'bg-white text-slate-900'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header — stays pinned so the object identity and close button
            are always visible, even when the body below scrolls. Same
            title/info-line/badge shape as WishlistObjectModal and
            CatalogObjectModal. */}
        <div className="shrink-0 flex items-start justify-between p-5 border-b border-slate-700/40 gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-xl font-display font-bold tracking-tight">{objectId}</h2>
              {objectName !== objectId && (
                <span className={`text-base font-medium ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                  {objectName}
                </span>
              )}
              {fit && fitStrings && (
                <FitBadge tag={fit.tag} label={fitStrings.short} title={fitStrings.label} isDark={isDark} />
              )}
              {isAlreadyImaged && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[0.6875rem] font-medium text-white bg-emerald-500">
                  {t('wishlistObjectModal.imaged')}
                </span>
              )}
            </div>
            <div className={`flex items-center flex-wrap gap-3 mt-1 text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              {info?.type && <span>{info.type}</span>}
              {info?.constellation && <span>· {info.constellation}</span>}
              {info?.magnitude != null && <span>· {tCatalogs('catalogObjectModal.mag', { value: info.magnitude.toFixed(1) })}</span>}
              <span>· {tCatalogs('catalogObjectModal.raDec', { ra: ra.toFixed(2), dec: dec.toFixed(2) })}</span>
            </div>
          </div>
          <button
            onClick={onClose}
            className="shrink-0 p-2 rounded-lg hover:bg-white/10 transition"
            aria-label={t('plannerPage.closeDetails')}
          >
            <CloseIcon />
          </button>
        </div>

        {/* Body — scrolls independently of the pinned header/footer. */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
          {/* Reference photo + description, same compact treatment as
              WishlistObjectModal/CatalogObjectModal rather than a large
              square image. */}
          <div className="flex gap-4 items-start">
            <button
              type="button"
              onClick={() => setReferenceOpen(true)}
              aria-label={t('plannerPage.referenceImageOpen', { name: objectName })}
              className={`group relative h-36 w-36 shrink-0 cursor-zoom-in overflow-hidden rounded-xl border transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 ${
                isDark ? 'border-slate-800 bg-slate-950 hover:border-slate-600' : 'border-slate-200 bg-slate-100 hover:border-slate-400'
              }`}
            >
              <CatalogPicture
                src={referenceUrl}
                alt={t('plannerPage.referenceImageAlt', { name: objectName })}
                loading="lazy"
                className="h-full w-full object-cover transition group-hover:scale-[1.03]"
              />
            </button>
            <div className="min-w-0">
              {description ? (
                <>
                  <p className={`text-sm leading-relaxed ${descExpanded ? '' : 'line-clamp-3'} ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                    {description}
                  </p>
                  {description.length > 220 && (
                    <button
                      type="button"
                      onClick={() => setDescExpanded(v => !v)}
                      aria-expanded={descExpanded}
                      className={`mr-4 mt-2 text-xs ${isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-700'}`}
                    >
                      {descExpanded ? t('plannerPage.descLess') : t('plannerPage.descMore')}
                    </button>
                  )}
                </>
              ) : (
                <p className={`text-sm ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
                  {t('plannerPage.noCatalogDescription')}
                </p>
              )}
              {wikiUrl && (
                <a
                  href={wikiUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`inline-block text-xs mt-2 ${isDark ? 'text-amber-400 hover:text-amber-300' : 'text-amber-600 hover:text-amber-700'}`}
                >
                  {t('plannerPage.readMoreWikipedia')}
                </a>
              )}
            </div>
          </div>

          {/* Left: filter recommendations + altitude tonight, stacked.
              Right: sky-position tracker — this modal's one feature
              Wishlist/Catalogs don't have, so it keeps its own column.
              Stacking altitude under the filter panel (rather than full
              width below both) keeps the two columns closer in height and
              lets the chart size itself to the column instead of floating
              in a wider area than it fills. */}
          <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
            {/* The left column is held to the star chart's own height (the
                chart beside it is square, and both columns are the same
                width), so the moon verdict's bottom edge lands on the star
                chart's bottom edge rather than on the caption lines that hang
                below it. min-h-fit lets it grow past that when the text needs
                more room than the square gives it, which is what happens on
                narrower screens. */}
            <div className="flex flex-col gap-4">
              {filterRec && <FilterRecommendationPanel recommendations={filterRec} isDark={isDark} />}
              {/* Altitude takes whatever height this column has left over, so
                  the moon verdict below stays tight under the curve and the
                  chart stays 16px under the filter panel. That leftover height
                  becomes plot, so nothing is padded to fake the fit. */}
              {hasLocation ? (
                <TonightAltitudeChart
                  fill
                  ra={ra}
                  dec={dec}
                  lat={observerLat}
                  lon={observerLon}
                  minAlt={minAlt}
                  moonIllumination={moonIllumination}
                  timeZone={observerTimezone}
                  isDark={isDark}
                  onScrub={(p) => setScrubTime(p ? p.time : null)}
                />
              ) : (
                <div className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                  {t('plannerPage.setLocationForAltitude')}
                </div>
              )}

              {altStats && (
                <p className={`text-xs tabular-nums ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                  {altStats.over
                    ? altStats.over.minutes > 0
                      ? t('plannerPage.altSummaryLeft', {
                          alt: Math.round(altStats.peak.alt),
                          peakTime: formatHm(altStats.peak.time, observerTimezone),
                          min: Math.round(altStats.floor),
                          to: formatHm(altStats.over.until, observerTimezone),
                          duration: formatDuration(altStats.over.minutes),
                        })
                      : t('plannerPage.altSummaryOver', {
                          alt: Math.round(altStats.peak.alt),
                          peakTime: formatHm(altStats.peak.time, observerTimezone),
                        })
                    : altStats.above
                    ? t('plannerPage.altSummary', {
                        alt: Math.round(altStats.peak.alt),
                        peakTime: formatHm(altStats.peak.time, observerTimezone),
                        min: Math.round(altStats.floor),
                        from: formatHm(altStats.above.from, observerTimezone),
                        to: formatHm(altStats.above.to, observerTimezone),
                        duration: formatDuration(altStats.above.minutes),
                      })
                    : t('plannerPage.altSummaryNever', {
                        alt: Math.round(altStats.peak.alt),
                        peakTime: formatHm(altStats.peak.time, observerTimezone),
                      })}
                </p>
              )}

              {/* Moon tonight — worst-case proximity across the whole dark
                  window, so "should I even bother with this tonight" has one
                  answer instead of requiring a mental read of the sky tracker
                  at every scrub position. */}
              {moonCheck && (() => {
                // The card takes the color of the block's own filter type, or of the one the block was judged
                // by when none is set. A target not on the schedule takes broadband, the stricter of the two.
                const shown = moonCheck[filterBand ?? judgedBand ?? 'broadband'];
                const line = (band: FilterBand) => {
                  const c = moonCheck[band];
                  return (
                    <div key={band} className={filterBand && filterBand !== band ? 'opacity-60' : ''}>
                      <span className="font-medium">{t(`plannerPage.moonBand.${band}`)}</span>{' '}
                      {c.verdict === 'ok'
                        ? t('plannerPage.moonBandOk')
                        : t('plannerPage.moonBandWarning', {
                            deg: Math.round(c.minSeparation),
                            time: c.worstAt ? formatHm(c.worstAt, observerTimezone) : '',
                            min: Math.round(c.threshold),
                          })}
                    </div>
                  );
                };
                return (
                  <div className={`flex items-start gap-1.5 rounded-lg px-2.5 py-1.5 text-xs leading-snug ${
                    shown.verdict === 'ok'
                      ? isDark ? 'bg-slate-800/50 text-slate-400' : 'bg-slate-100 text-slate-500'
                      : shown.verdict === 'caution'
                        ? 'bg-amber-500/10 text-amber-500 border border-amber-500/30'
                        : 'bg-red-500/10 text-red-400 border border-red-500/30'
                  }`}>
                    <Moon className="mt-0.5 w-3.5 h-3.5 shrink-0" />
                    {moonCheck.broadband.verdict === 'ok' && moonCheck.narrowband.verdict === 'ok' ? (
                      <div>{t('plannerPage.moonAllFine', { percent: Math.round(moonIllumination ?? 0) })}</div>
                    ) : (
                      <div className="space-y-0.5">
                        <div>{t('plannerPage.moonTonight', { percent: Math.round(moonIllumination ?? 0) })}</div>
                        {line('broadband')}
                        {line('narrowband')}
                      </div>
                    )}
                  </div>
                );
              })()}
              <FilterSuggestionPanel
                objectId={objectId}
                moon={suggestionMoon}
                currentFilter={filter}
                onUse={onSetFilter}
                isDark={isDark}
              />
              {onSetFilterBand && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className={isDark ? 'text-slate-400' : 'text-slate-500'}>{t('plannerPage.blockFilter')}</span>
                  <div className={`inline-flex overflow-hidden rounded-lg border ${isDark ? 'border-slate-700' : 'border-slate-200'}`} role="group" aria-label={t('plannerPage.blockFilter')}>
                    {([null, 'broadband', 'narrowband'] as const).map(b => {
                      const active = (filterBand ?? null) === b;
                      return (
                        <button
                          key={b ?? 'unset'}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onSetFilterBand(b)}
                          className={`px-2.5 py-1 font-medium transition ${
                            active
                              ? isDark ? 'bg-accent-500/15 text-accent-300' : 'bg-accent-50 text-accent-700'
                              : isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-700'
                          }`}
                        >
                          {t(`plannerPage.blockFilterOption.${b ?? 'unset'}`)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
            <div>
              {observerLat != null && observerLon != null ? (
                <SkyChart
                  objectName={objectName}
                  ra={ra}
                  dec={dec}
                  lat={observerLat}
                  lon={observerLon}
                  time={skyTime}
                  isDark={isDark}
                />
              ) : (
                <div className={`flex aspect-square items-center justify-center rounded-xl border px-4 text-center text-sm ${
                  isDark ? 'border-slate-800 bg-slate-950 text-slate-400' : 'border-slate-200 bg-slate-50 text-slate-500'
                }`}>
                  {t('plannerPage.setLocationForSky')}
                </div>
              )}
              {hasLocation && (
                // Always two lines tall. The scrubbed wording is short enough
                // for one line, the "(highest tonight)" default is not, and the
                // modal is centered, so switching between them on hover moved
                // the whole dialog up and down by a line. Reserving the taller
                // state keeps the modal still while scrubbing. min-h, not a
                // fixed height: a longer translation can still take a third
                // line rather than being clipped.
                <p className={`mt-1.5 min-h-[2.5em] text-center text-[0.6875rem] leading-normal ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
                  {scrubTime
                    ? t('plannerPage.skyShownAt', { time: formatHm(skyTime, observerTimezone) })
                    : t('plannerPage.skyShownAtHighest', { time: formatHm(skyTime, observerTimezone) })}
                </p>
              )}
            </div>
          </div>

          {bestWindow && (
            <div className={`border-t pt-5 ${isDark ? 'border-slate-700/40' : 'border-slate-200'}`}>
              <BestImagingChart
                months={bestWindow.months}
                windowStart={bestWindow.windowStart}
                windowEnd={bestWindow.windowEnd}
                minAlt={yearFloor}
                isDark={isDark}
                isNight={isNight}
                isSpace={isSpace}
              />
              {!bestWindow.everVisible && (
                <p className={`text-xs mt-2 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                  {tCatalogs('catalogObjectModal.belowMinimumAltitude', { deg: yearFloor })}
                </p>
              )}
            </div>
          )}

          {hasGoals && <ObjectIntegrationSection key={goalObjectId} objectId={goalObjectId} isAdmin={false} />}
        </div>

        {/* Actions — pinned footer. Same three actions as
            WishlistObjectModal/CatalogObjectModal, deliberately in a different
            order: this modal is reached from the Planner's target list, so
            scheduling leads. It is also the only one of the three that promotes
            the planner action to a solid fill, and the slot it sits in is the
            one that is always occupied (button or "Scheduled" chip), so putting
            it first keeps the primary action from sliding sideways whenever the
            object happens to already be in the library. View observations drops
            to the same neutral outline as Framing & Mosaic to leave exactly one
            solid button; the green "Imaged" badge in the header already says the
            object is in your library. */}
        {(FRAMING_MOSAIC_ENABLED || onQuickAdd || isScheduled || (blockStart && blockEnd) || (isAlreadyImaged && libraryObjectId)) && (
          <div className={`shrink-0 flex flex-wrap gap-2 p-5 pt-3 border-t ${isDark ? 'border-slate-700/40' : 'border-slate-200'}`}>
            {isScheduled ? (
              <>
                <span className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`}>
                  <Check className="w-4 h-4" />
                  {t('wishlistPanel.scheduled')}
                </span>
                {onQuickAdd && (
                  <button
                    onClick={onQuickAdd}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition border border-accent-500/50 text-accent-400 hover:bg-accent-500/10"
                  >
                    <CalendarPlus className="w-4 h-4" />
                    {t('wishlistPanel.addAnother')}
                  </button>
                )}
              </>
            ) : blockStart && blockEnd ? (
              // Opened from a block already on the timeline: nothing to add, so say what is scheduled instead of leaving the slot empty.
              <>
                <span className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium tabular-nums ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`}>
                  <Check className="w-4 h-4" />
                  {t('plannerPage.scheduledWindow', { start: formatHm(blockStart, observerTimezone), end: formatHm(blockEnd, observerTimezone) })}
                </span>
                {onChangeTime && (
                  <BlockTimeButtons block={{ start: blockStart, end: blockEnd }} {...onChangeTime} />
                )}
              </>
            ) : onQuickAdd ? (
              <button
                onClick={onQuickAdd}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium transition text-action-ink bg-action hover:bg-action-hover"
              >
                <CalendarPlus className="w-4 h-4" />
                {t('plannerPage.addToTonight')}
              </button>
            ) : null}
            {isAlreadyImaged && libraryObjectId && (
              <button
                onClick={() => { navigate(`/object/${encodeURIComponent(libraryObjectId)}`); onClose(); }}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition border ${
                  isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Telescope className="w-4 h-4" />
                {tCatalogs('catalogObjectModal.viewObservations')}
              </button>
            )}
            {FRAMING_MOSAIC_ENABLED && (
              <Tip text={tCatalogs('catalogObjectModal.framingButtonTitle')} describe={false} className="inline-flex">
                <button
                  onClick={() => setFramingOpen(true)}
                  className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition border ${
                    isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Frame className="w-4 h-4 text-sky-500" />
                  {tCatalogs('catalogObjectModal.framingButton')}
                </button>
              </Tip>
            )}
          </div>
        )}
      </div>
    </div>
    {framingOpen && (
      <FramingModal
        catalogId={objectId}
        objectName={objectName}
        isDark={isDark}
        savedFraming={framingSetup}
        onSaveFraming={onSaveFraming}
        onClose={() => setFramingOpen(false)}
      />
    )}
    {referenceOpen && (
      <CatalogImageViewer
        src={referenceFullUrl}
        thumbSrc={referenceUrl}
        name={objectName}
        onClose={() => setReferenceOpen(false)}
      />
    )}
    </>
  );
}

function CloseIcon() {
  return (
    <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}
