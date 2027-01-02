import { useMemo } from 'react';
import { skipToken, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNowMinute } from '../../hooks/useNowMinute';
import { targetsStillUp } from '../../lib/tonightLeft';
import { type HomeWidgetType, type PlacedHomeWidget } from './homeWidgets';
import { hasLocation, type ObservingSite } from '../../lib/api/sites';
import { getForecastForSite, getPlannerTargets, type ForecastData, type ForecastHour, type PlannerResponse, type PlannerTarget } from '../../lib/api/planner';
import { getAllLibraryImages, getLibraryObjects, type LibraryImage } from '../../lib/api/library';
import { getCatalogProgress, type CatalogProgress } from '../../lib/api/catalogs';
import { getSkyEvents, type SkyEventsResponse } from '../../lib/api/skyEvents';
import { getIssPasses, type IssPassesResponse } from '../../lib/api/iss';
import { getAllTelescopeStatus, type TelescopeStatusEntry } from '../../lib/api/telescopes';
import { getImportStatus, type ImportStatus } from '../../lib/api/library';
import { getDatabaseBackups, getSystemStorage, type DatabaseBackupsResponse, type SystemStorage } from '../../lib/api/storage';
import { useWishlist } from '../../hooks/useWishlist';
import { useIntegrationProgress } from '../../hooks/useIntegrationProgress';
import { useTonightsBlocks } from '../../hooks/useTonightsBlocks';
import type { AstroObject } from '../../types';
import { addDaysToDateKey, hoursInWindow, localDateKey, bufferedHours } from '../../lib/forecastNights';
import { plannerDateKeyForInstant } from '../../lib/nightWindow';
import { CATALOG_LIST } from '../../lib/catalogMeta';
import type { DarkWindow } from '../../lib/forecastScore';

const HOME_CATALOGS = ['messier', 'caldwell', 'herschel400'] as const;
const HOME_EVENT_DAYS = 30;

/** Which widgets read each request. A request nothing on the board reads is not made. The forecast is always read: the header uses it. */
const USED_BY = {
  planner: ['shoot', 'suggested', 'targetGrid'],
  blocks: ['forecast', 'shoot', 'targetGrid'],
  objects: ['lastNight', 'processing', 'recent'],
  images: ['spotlight', 'recent'],
  catalogs: ['catalog'],
  events: ['events', 'moon'],
  iss: ['iss'],
  telescopes: ['health', 'control', 'rigCare'],
  importStatus: ['health'],
  storage: ['health', 'storage'],
  backups: ['health', 'backup'],
} satisfies Record<string, HomeWidgetType[]>;

type HomeRequest = keyof typeof USED_BY;

export interface HomeCatalogProgress {
  meta: (typeof CATALOG_LIST)[number];
  progress: CatalogProgress | undefined;
  isLoading: boolean;
  isError: boolean;
}

export interface HomeData {
  now: number;
  isAdmin: boolean;
  siteId: string | null;
  forecast: ForecastData | undefined;
  /** Next clear night has a card of its own on this board, so the Sky forecast leaves it out. */
  nextNightOnBoard: boolean;
  forecastLoading: boolean;
  forecastError: Error | null;
  refetchForecast: () => void;
  hours: ForecastHour[];
  /** The hours the Forecast page's table is built from: the night plus an hour each side. */
  tableHours: ForecastHour[];
  darkWindow: DarkWindow | null;
  planner: PlannerResponse | undefined;
  plannerLoading: boolean;
  /** Tonight's targets; once it is dark, only those still worth setting up for. */
  targets: PlannerTarget[];
  wishlist: ReturnType<typeof useWishlist>;
  progressFor: ReturnType<typeof useIntegrationProgress>;
  blocks: ReturnType<typeof useTonightsBlocks>['blocks'];
  blocksLoading: boolean;
  objects: AstroObject[];
  objectsLoading: boolean;
  images: LibraryImage[];
  imagesLoading: boolean;
  processedImages: LibraryImage[];
  lastNightObjects: AstroObject[];
  recentObjects: AstroObject[];
  processingObjects: AstroObject[];
  lastNightKey: string;
  catalogs: HomeCatalogProgress[];
  events: SkyEventsResponse | undefined;
  eventsLoading: boolean;
  iss: IssPassesResponse | undefined;
  issLoading: boolean;
  telescopes: TelescopeStatusEntry[];
  importStatus: ImportStatus | undefined;
  systemStorage: SystemStorage | undefined;
  backups: DatabaseBackupsResponse | undefined;
  backupsLoading: boolean;
  /** The observing location could not be read, so no widget may say that none is set. */
  siteFailed: boolean;
  /** The request failed and there is nothing from before to show in its place. */
  failed: Record<HomeRequest, boolean>;
  /** The last try failed, even if older data is still held. For a widget that reports whether things are all right. */
  erroring: Record<HomeRequest, boolean>;
  retryFailed: () => void;
}

/**
 * Everything the Home board reads. Query keys match the pages that own the same data (Planner, Forecast,
 * Gallery, Catalogs, Storage), so switching between Home and a page reuses one cache instead of refetching.
 */
export function useHomeData(site: ObservingSite | null, isAdmin: boolean, layout: PlacedHomeWidget[], siteFailed = false): HomeData {
  const queryClient = useQueryClient();
  const uses = (request: HomeRequest) => layout.some(w => (USED_BY[request] as HomeWidgetType[]).includes(w.type));
  const now = useNowMinute();
  // A new install has a site without coordinates; every sky request for it fails.
  const siteId = hasLocation(site) ? site.id : null;
  const tz = site?.timezone;

  const forecastQuery = useQuery({
    queryKey: ['forecast', siteId],
    queryFn: siteId ? () => getForecastForSite(siteId) : skipToken,
    staleTime: 600_000,
  });

  const plannerQuery = useQuery({
    queryKey: ['planner-targets', siteId, 'today'],
    queryFn: siteId && uses('planner') ? () => getPlannerTargets({ siteId }) : skipToken,
    staleTime: 60_000,
  });

  const objectsQuery = useQuery({
    queryKey: ['library-objects'],
    queryFn: getLibraryObjects,
    staleTime: 60_000,
    enabled: uses('objects'),
  });

  const imagesQuery = useQuery({
    queryKey: ['all-library-images'],
    queryFn: getAllLibraryImages,
    staleTime: 5 * 60_000,
    enabled: uses('images'),
  });

  const wishlist = useWishlist();
  const progressFor = useIntegrationProgress(uses('planner'));
  const tonightBlocks = useTonightsBlocks(siteId != null && uses('blocks'));

  const catalogQueries = useQueries({
    queries: HOME_CATALOGS.map(id => ({
      queryKey: ['catalog-progress', id],
      queryFn: () => getCatalogProgress(id),
      staleTime: 60_000,
      enabled: uses('catalogs'),
    })),
  });

  const fromKey = useMemo(() => localDateKey(now, tz), [now, tz]);
  const toKey = useMemo(() => addDaysToDateKey(fromKey, HOME_EVENT_DAYS), [fromKey]);

  const eventsQuery = useQuery({
    queryKey: ['sky-events', siteId, fromKey, toKey],
    queryFn: siteId && uses('events') ? () => getSkyEvents({ siteId, from: fromKey, to: toKey }) : skipToken,
    staleTime: 30 * 60_000,
    retry: false,
  });

  const issQuery = useQuery({
    queryKey: ['iss-passes', siteId],
    queryFn: siteId && uses('iss') ? () => getIssPasses({ siteId, days: 7 }) : skipToken,
    staleTime: 10 * 60_000,
    retry: false,
  });

  // Shared with the app shell (same key), so the header's online count and this widget agree.
  const telescopeQuery = useQuery({
    queryKey: ['telescope-status-all'],
    queryFn: getAllTelescopeStatus,
    staleTime: 25_000,
    refetchInterval: 30_000,
    enabled: uses('telescopes'),
  });

  const importQuery = useQuery({
    queryKey: ['import-status'],
    queryFn: getImportStatus,
    staleTime: 10_000,
    enabled: uses('importStatus'),
    refetchInterval: (query) => (query.state.data?.running ? 2000 : 15_000),
  });

  const storageQuery = useQuery({
    queryKey: ['system-storage'],
    queryFn: getSystemStorage,
    staleTime: 60_000,
    enabled: uses('storage'),
  });

  const backupsQuery = useQuery({
    queryKey: ['db-backups'],
    queryFn: getDatabaseBackups,
    staleTime: 15_000,
    enabled: isAdmin && uses('backups'),
  });

  const darkWindow = useMemo<DarkWindow | null>(() => {
    if (!forecastQuery.data) return null;
    const raw = forecastQuery.data.tonight;
    const win = raw.imagingWindow !== undefined
      ? raw.imagingWindow ?? raw.night?.window
      : raw.astronomicalTwilightEnd && raw.astronomicalTwilightStart
        ? { start: raw.astronomicalTwilightEnd, end: raw.astronomicalTwilightStart, darkness: 'astronomical' as const, startOffsetMin: 0, endOffsetMin: 0 }
        : raw.nauticalTwilightEnd && raw.nauticalTwilightStart
          ? { start: raw.nauticalTwilightEnd, end: raw.nauticalTwilightStart, darkness: 'nautical' as const, startOffsetMin: 0, endOffsetMin: 0 }
          : null;
    if (!win) return null;
    const start = new Date(win.start).getTime();
    const end = new Date(win.end).getTime();
    return Number.isFinite(start) && Number.isFinite(end) && end > start ? { start, end } : null;
  }, [forecastQuery.data]);

  const hours = useMemo(() => {
    if (!forecastQuery.data) return [];
    // With no dark window the night is sunset to sunrise, the same hours the Forecast page takes.
    if (!darkWindow) {
      const { sunset, sunrise } = forecastQuery.data.tonight;
      return sunset && sunrise ? bufferedHours(forecastQuery.data.hourly, Date.parse(sunset), Date.parse(sunrise)) : [];
    }
    const win = {
      startIso: new Date(darkWindow.start).toISOString(),
      endIso: new Date(darkWindow.end).toISOString(),
      startMs: darkWindow.start,
      endMs: darkWindow.end,
      astronomical: true,
      startOffsetMin: 0,
      endOffsetMin: 0,
    };
    return hoursInWindow(forecastQuery.data.hourly, win);
  }, [forecastQuery.data, darkWindow]);

  const tableHours = useMemo(() => {
    const data = forecastQuery.data;
    if (!data) return [];
    const start = darkWindow?.start ?? Date.parse(data.tonight.sunset);
    const end = darkWindow?.end ?? Date.parse(data.tonight.sunrise);
    return data.hourly.filter(h => {
      const ms = Date.parse(h.time);
      return ms >= start - 3_600_000 && ms <= end + 3_600_000;
    });
  }, [forecastQuery.data, darkWindow]);

  const targets = useMemo(() => targetsStillUp(plannerQuery.data?.targets ?? [], now, darkWindow), [plannerQuery.data, now, darkWindow]);
  const objects = useMemo(() => objectsQuery.data ?? [], [objectsQuery.data]);
  const images = useMemo(() => imagesQuery.data ?? [], [imagesQuery.data]);

  const lastNightKey = useMemo(() => {
    if (!tz) return '';
    // plannerDateKeyForInstant applies the 07:00 observing-night rollover. Before 07:00 that key is
    // already "last night"; after it, the previous calendar night is.
    const currentNight = plannerDateKeyForInstant(new Date(now), tz);
    const today = localDateKey(now, tz);
    return currentNight === today ? addDaysToDateKey(currentNight, -1) : currentNight;
  }, [now, tz]);

  const recentObjects = useMemo(
    () => [...objects].sort((a, b) => (b.lastSessionDate ?? b.lastImport ?? '').localeCompare(a.lastSessionDate ?? a.lastImport ?? '')),
    [objects],
  );

  const lastNightObjects = useMemo(
    () => recentObjects.filter(o => o.lastSessionDate === lastNightKey),
    [recentObjects, lastNightKey],
  );

  const processingObjects = useMemo(
    () => recentObjects.filter(o => (o.processingStatus ?? 'unprocessed') !== 'processed' && (o.sessionCount ?? 0) > 0),
    [recentObjects],
  );

  const processedImages = useMemo(
    () => [...images].filter(i => i.isProcessed).sort((a, b) => b.date.localeCompare(a.date) || b.name.localeCompare(a.name)),
    [images],
  );

  const queries = {
    planner: [plannerQuery], objects: [objectsQuery], images: [imagesQuery], catalogs: catalogQueries, events: [eventsQuery], iss: [issQuery],
    telescopes: [telescopeQuery], importStatus: [importQuery], storage: [storageQuery], backups: [backupsQuery],
  };
  const flags = (test: (q: { isError: boolean; data: unknown }) => boolean) => ({
    blocks: false,
    ...Object.fromEntries(Object.entries(queries).map(([key, list]) => [key, list.length > 0 && list.every(test)])),
  }) as Record<HomeRequest, boolean>;

  return {
    siteFailed,
    failed: { ...flags(q => q.isError && q.data === undefined), blocks: tonightBlocks.failed },
    erroring: { ...flags(q => q.isError), blocks: tonightBlocks.failed },
    retryFailed: () => { void queryClient.refetchQueries({ type: 'active', predicate: q => q.state.status === 'error' }); },
    now,
    isAdmin,
    siteId,
    forecast: forecastQuery.data,
    nextNightOnBoard: layout.some(w => w.type === 'bestWindow'),
    forecastLoading: forecastQuery.isLoading,
    forecastError: forecastQuery.error instanceof Error ? forecastQuery.error : null,
    refetchForecast: () => { void forecastQuery.refetch(); },
    hours,
    tableHours,
    darkWindow,
    planner: plannerQuery.data,
    plannerLoading: plannerQuery.isLoading,
    targets,
    wishlist,
    progressFor,
    blocks: tonightBlocks.blocks,
    blocksLoading: tonightBlocks.isPending,
    objects,
    objectsLoading: objectsQuery.isLoading,
    images,
    imagesLoading: imagesQuery.isLoading,
    processedImages,
    lastNightObjects,
    recentObjects,
    processingObjects,
    lastNightKey,
    catalogs: HOME_CATALOGS.map((id, index) => ({
      meta: CATALOG_LIST.find(c => c.id === id) ?? CATALOG_LIST[0],
      progress: catalogQueries[index]?.data,
      isLoading: catalogQueries[index]?.isLoading ?? true,
      isError: catalogQueries[index]?.isError ?? false,
    })),
    events: eventsQuery.data,
    eventsLoading: eventsQuery.isLoading,
    iss: issQuery.data,
    issLoading: issQuery.isLoading,
    telescopes: telescopeQuery.data ?? [],
    importStatus: importQuery.data,
    systemStorage: storageQuery.data,
    backups: backupsQuery.data,
    backupsLoading: backupsQuery.isLoading,
  };
}
