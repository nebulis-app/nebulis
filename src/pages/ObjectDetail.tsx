/**
 * A library object: everything you have shot of one target.
 *
 * The page reads in three passes. The hero says what the target is, shows the
 * best picture you have of it, and totals what it has cost you. The panel row
 * says what it is in the catalog and whether it is worth going out for tonight.
 * The grid below is the record: one card per night, newest first.
 *
 * What changed from the old layout, and why:
 *   - The picture was a 176px square. It is the reason the object is in your
 *     library, so it now gets the same mat the observation page gives a frame.
 *   - The catalog values were a 176px rail of 11px label/value pairs ruled off
 *     the header's right edge, which made a magnitude the smallest text on the
 *     page. They are a panel now, at the same scale as every other fact.
 *   - Four equally loud bordered buttons sat in a row under the header. One
 *     accent button now carries the thing you came to do; the rest are quiet.
 *   - Nothing anywhere said whether the object is up tonight, which is the
 *     question that decides whether you shoot it again. The Tonight panel
 *     answers it from your active observing site.
 */
import { useParams, Link, useNavigate, useSearchParams } from 'react-router-dom';
import { createAlbumFromObject, getShareSettings } from '../lib/api/shares';
import { ShareProblem } from '../components/share/ShareProblem';
import { useQuery, useQueries, useMutation, useQueryClient } from '@tanstack/react-query';
import { Fragment, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { AlertTriangle, ArrowLeft, RotateCcw, RotateCw } from 'lucide-react';
import {
  getLibrarySessions, requestObjectDownloadUrl, deleteLibraryObject, deleteLibrarySession,
  getIntegrationByFilter, getObjectMedia,
  getGalleryImage, getLibraryFileUrl, getLibraryObjectThumbnailUrl, getLibraryObjects, toggleFavorite,
  getDeletedObjects, getDeletedSessions, restoreLibraryObject, restoreLibrarySession,
  setProcessingStatus, goalExposureOf,
} from '../lib/api/library';
import { getCatalogEntry } from '../lib/api/catalog';
import { getObservations } from '../lib/api/observations';
import { listTelescopes } from '../lib/api/telescopes';
import { getActiveSite } from '../lib/api/sites';
import { getSettings } from '../lib/api/settings';
import { getCatalogThumbnailUrl, getCatalogSourceThumbnailUrl, parseSourceSentinel, parseBuiltinSentinel } from '../lib/catalogImage';
import { parseRaHours, parseDecDegrees } from '../lib/observationDisplay';
import { formatDate } from '../lib/formatLocale';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useTheme } from '../hooks/useTheme';
import { QueryFailure } from '../components/ui/QueryFailure';
import { failedQueries, isNotFound } from '../lib/failedQuery';
import { useAuth } from '../contexts/AuthContext';
import { useSyncSubframes } from '../contexts/SyncSubframesContext';
import { GalleryImageModal } from '../components/GalleryImageModal';
import { CompareSessionsModal } from '../components/CompareSessionsModal';
import { CombineSubframesModal } from '../components/CombineSubframesModal';
import { useBuiltInTools } from '../hooks/useBuiltInTools';
import { StackingExportModal } from '../components/StackingExportModal';
import { StackModal } from '../components/stacking/StackModal';
import { ObjectProjects } from '../components/projects/ObjectProjects';
import { StackProgress } from '../components/stacking/StackProgress';
import { EditObjectModal } from '../components/EditObjectModal';
import { ReclassifyModal } from '../components/objectDetail/ReclassifyModal';
import { FramingModal } from '../components/catalogs/FramingModal';
import { FRAMING_MOSAIC_ENABLED } from '../lib/framingMosaic';
import { filterRecommendations } from '../lib/filterRecommendations';
import { NewObservationModal } from '../components/NewObservationModal';
import { formatAngularSize, formatDistanceLy } from '../lib/observationDisplay';
import { FilterRecommendationPanel } from '../components/ui/FilterRecommendationPanel';
import { ObjectAboutSection } from '../components/objectDetail/ObjectAboutSection';
import { AboutDialog, FactsCard } from '../components/objectDetail/cards/FactsCard';
import { IntegrationCard } from '../components/objectDetail/cards/IntegrationCard';
import { NextNightCard } from '../components/objectDetail/cards/NextNightCard';
import { ProjectsCard } from '../components/objectDetail/cards/ProjectsCard';
import { hasLocation } from '../lib/api/sites';
import { ObjectProjectPanel } from '../components/objectDetail/ObjectProjectPanel';
import { ObjectHero } from '../components/objectDetail/ObjectHero';
import { ObjectClimate } from '../components/objectDetail/ObjectClimate';
import { TonightPanel } from '../components/objectDetail/TonightPanel';
import { CometPanel } from '../components/objectDetail/CometPanel';
import { ObservationsSection } from '../components/objectDetail/ObservationsSection';
import { ObjectTrashModal } from '../components/objectDetail/ObjectTrashModal';
import { DangerConfirm } from '../components/objectDetail/DangerConfirm';
import { LinkedFilesChoice } from '../components/objectDetail/LinkedFilesChoice';
import { buildObjectMetrics, summarizeObject } from '../components/objectDetail/objectStats';
import { reviewStateOf, useFrameNights } from '../lib/frameReview/useFrameNights';
import { isDiscTarget } from '../lib/solarObject';
import { ObjectProcessedSection } from '../components/objectDetail/ObjectProcessedSection';
import { ObjectProjectArchivesSection } from '../components/objectDetail/ObjectProjectArchivesSection';
import { ObjectIntegrationSection } from '../components/objectDetail/ObjectIntegrationSection';
import type { SuggestionTarget } from '../components/objectDetail/IntegrationSuggestionPanel';
import { ObjectMediaView } from '../components/objectMedia/ObjectMediaView';
import { PHONE_TABS } from '../components/objectMedia/useObjectMedia';
import { TourAnchor } from '../components/tour/TourAnchor';
import { DWARF_STARTRAILS_OBJECT_TYPE, DWARF_STARTRAILS_PLACEHOLDER_IMAGE } from '../lib/dwarfStartrails';
import { DWARF_VIDEOS_OBJECT_TYPE } from '../lib/dwarfVideos';
import type { ObservationCardModel } from '../components/objectDetail/ObservationCard';
import type { AstroObject, ProcessingStatus } from '../types';
import { opticsLabel } from '../lib/rigLabel';
import { formatAliases, HERO_ALIAS_LIMIT } from '../lib/formatDesignation';
import { newBookHref } from '../lib/book';

/**
 * Requested size for the hero's fallback catalog image, when the object has no
 * gallery image of its own. `getCatalogThumbnailUrl`'s default (384×384) is
 * sized for a grid tile; at that size the hero's `<img>` has nothing to scale
 * up to (CSS `max-height`/`max-width` only ever shrink, never grow a small
 * source), so the picture rendered at a fraction of the space the hero gives
 * it. 960 matches the hero's own max-height headroom for a high-DPI screen and
 * is comfortably under both `MAX_REQUEST_DIMENSION` (1920) and the DSS2
 * master's native resolution, so nothing here is upscaled and blurred — this
 * is the same trick the catalog lightbox already uses (see `CatalogObjectModal`'s
 * `800×800` request), just sized for a wider surface. A personal gallery image
 * (`getLibraryFileUrl`) is untouched: it serves the original file directly and
 * is already full resolution.
 */
const HERO_IMAGE_SIZE = 960;

/** "NGC 4039" and "ngc4039" are the same name for comparing catalog ids. */
function nameKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function ObjectDetail() {
  const { objectId } = useParams<{ objectId: string }>();
  const { t } = useTranslation('library');
  const { t: tObs } = useTranslation('observations');
  const { isDark, isNight, isSpace } = useTheme();
  const { isAdmin } = useAuth();
  const { openObjectSync } = useSyncSubframes();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();

  // The hero is night-side in every theme, so it takes the bright accent hex
  // rather than the light-mode-darkened token. Same rule as every other hero.
  // The brand amber on a dark panel, the dark amber (accent-500 in the light theme) on a pale one.
  const accent = isNight ? '#ee4242' : isSpace ? '#a78bfa' : isDark ? '#fbbf24' : '#9a5b00';

  const [deleteObjectConfirm, setDeleteObjectConfirm] = useState(false);
  const [deleteLinkedFiles, setDeleteLinkedFiles] = useState(false);
  const [deleteSession, setDeleteSession] = useState<{ objectId: string; date: string } | null>(null);
  const [galleryModalOpen, setGalleryModalOpen] = useState(false);
  const [newObservationOpen, setNewObservationOpen] = useState(false);
  const [compareModalOpen, setCompareModalOpen] = useState(false);
  const [combineSubframesOpen, setCombineSubframesOpen] = useState(false);
  const { stacking } = useBuiltInTools();
  const [stackingExportOpen, setStackingExportOpen] = useState(false);
  /** The nights stacking export opens on: one night when it was opened from that night's review, else all of them. */
  const [stackingNights, setStackingNights] = useState<string[] | undefined>(undefined);
  // The Stack dialog: null while closed. Stack again opens it on one earlier stack and its nights.
  const [stackOpen, setStackOpen] = useState<{ nights?: string[]; stackId?: string; combineGains?: boolean } | null>(null);
  const openStackingExport = useCallback((nights?: string[]) => { setStackingNights(nights); setStackingExportOpen(true); }, []);
  const [editObjectOpen, setEditObjectOpen] = useState(false);
  const [reclassifyOpen, setReclassifyOpen] = useState(false);
  const [framingOpen, setFramingOpen] = useState(false);
  const [trashModalOpen, setTrashModalOpen] = useState(false);
  const [trashError, setTrashError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadPending, setDownloadPending] = useState(false);
  const [headerImgError, setHeaderImgError] = useState(false);
  // The collapsed About row at the foot of the page. Owned here so the banner's
  // "More" link can open it and bring it into view.
  const [aboutOpen, setAboutOpen] = useState(false);
  const aboutRef = useRef<HTMLDivElement>(null);
  const openAbout = useCallback(() => {
    setAboutOpen(true);
    // The Classic page has it as a row at its foot; on Combined it is a dialog.
    requestAnimationFrame(() => aboutRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }, []);
  // Tracks how many times we've force-refetched gallery data after an image load
  // failure. Prevents infinite retry loops while still auto-healing stale paths.
  const [galleryErrorRetries, setGalleryErrorRetries] = useState(0);

  // Find variants by looking up the grouped library objects list. Cached from
  // the Library grid, so it is free when navigating normally; on a direct load
  // it fetches once.
  const objectsQuery = useQuery({
    queryKey: ['library-objects'],
    queryFn: getLibraryObjects,
    staleTime: 5 * 60 * 1000,
  });

  const { data: allObjects, isPending: objectsPending } = objectsQuery;

  // The current object may itself be a variant (e.g. IC434_Mosaic). Find the
  // base entry that owns it: either the object is the base, or it is listed in
  // another object's variants array.
  const baseObject = allObjects?.find(
    o => o.id === objectId || o.variants?.some(v => v.objectId === objectId),
  );

  const baseObjectId = baseObject?.id ?? objectId ?? '';
  const activeObjectId = baseObjectId;

  // The synthetic "DWARF Star Trails" and "DWARF Videos" objects (see
  // server/lib/library/dwarfStartrails.ts / dwarfVideos.ts): neither is a
  // real celestial target, so both get a distinct presentation below — no
  // Tonight visibility panel, a curated description/type instead of a
  // (nonexistent) catalog lookup, and (Star Trails only) a bundled cover
  // until a real capture sets one.
  const isStartrails = baseObject?.type === DWARF_STARTRAILS_OBJECT_TYPE;
  const isVideos = baseObject?.type === DWARF_VIDEOS_OBJECT_TYPE;
  // The Seestar wide camera's Milky Way and meteor objects are synthetic in the same way.
  const isSeestarWideObject = baseObject?.type === 'Milky Way' || baseObject?.type === 'Meteors';
  const isSyntheticDwarfObject = isStartrails || isVideos || isSeestarWideObject;

  // Redirect variant URLs (e.g. /object/IC434_Mosaic) to the base, so every
  // variant is visible under one page.
  useEffect(() => {
    if (baseObject && baseObject.id !== objectId) {
      navigate(`/object/${encodeURIComponent(baseObject.id)}`, { replace: true });
    }
  }, [baseObject, objectId, navigate]);

  // All objectIds for this entry: base + variants. Memoized as a stable array
  // so the useQueries and allSessions memo below don't recompute every render.
  // Falls back to [objectId] while allObjects is loading so sessions are
  // fetched immediately rather than waiting on the catalog lookup.
  const allVariantIds = useMemo<string[]>(() =>
    allObjects === undefined
      ? [objectId ?? '']
      : baseObject
        ? [baseObject.id, ...(baseObject.variants ?? []).map(v => v.objectId)]
        : [objectId ?? ''],
  [allObjects, objectId, baseObject]);

  const deleteObjectMutation = useMutation({
    mutationFn: () => deleteLibraryObject(activeObjectId, { deleteLinkedFiles }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['library-objects'] });
      // The delete lands in the same trash the restore button reads from, so
      // without this the "N deleted" count on the page you land back on stays
      // stale until something else happens to refetch it (its 15s staleTime
      // means that can be a while). This object's own page is about to
      // navigate away, so this is for whichever object list the user returns
      // to next.
      queryClient.invalidateQueries({ queryKey: ['deleted-objects'] });
      setDeleteLinkedFiles(false);
      navigate('/library');
    },
  });

  const deleteSessionMutation = useMutation({
    mutationFn: ({ objectId: oid, date }: { objectId: string; date: string }) =>
      deleteLibrarySession(oid, date, { deleteLinkedFiles }),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['library-sessions', variables.objectId] });
      // Without this the "N deleted" restore link never appears after
      // deleting an observation: the trash query has a 15s staleTime and
      // nothing else on this page would trigger a refetch of it.
      queryClient.invalidateQueries({ queryKey: ['deleted-sessions'] });
      // Counts/last-observed on the Library grid and the Observations
      // calendar are derived from these and go stale the same way.
      queryClient.invalidateQueries({ queryKey: ['library-objects'] });
      queryClient.invalidateQueries({ queryKey: ['observations'] });
      setDeleteSession(null);
      setDeleteLinkedFiles(false);
    },
  });

  // Global trash lists, filtered down to this object's own ids. Kept as one
  // global fetch (the trash is normally tiny) rather than a per-object
  // endpoint, then narrowed client-side so every object page can show its own
  // "N deleted" affordance without a bespoke query per object.
  //
  // `allVariantIds` already falls back to `[objectId]` when the object was
  // fully deleted (it no longer appears in `allObjects`), so this also covers
  // the not-found branch below without any extra lookup.
  const { data: deletedObjectsAll } = useQuery({
    queryKey: ['deleted-objects'],
    queryFn: getDeletedObjects,
    enabled: isAdmin,
    staleTime: 15_000,
  });
  const { data: deletedSessionsAll } = useQuery({
    queryKey: ['deleted-sessions'],
    queryFn: getDeletedSessions,
    enabled: isAdmin,
    staleTime: 15_000,
  });
  const deletedObjectsForThis = useMemo(
    () => (deletedObjectsAll ?? []).filter(o => allVariantIds.includes(o.objectId)),
    [deletedObjectsAll, allVariantIds],
  );
  const deletedSessionsForThis = useMemo(
    () => (deletedSessionsAll ?? []).filter(s => allVariantIds.includes(s.objectId)),
    [deletedSessionsAll, allVariantIds],
  );
  const trashCount = deletedObjectsForThis.length + deletedSessionsForThis.length;

  const restoreObjectMutation = useMutation({
    mutationFn: (id: string) => restoreLibraryObject(id),
    onSuccess: () => {
      setTrashError(null);
      queryClient.invalidateQueries({ queryKey: ['deleted-objects'] });
      queryClient.invalidateQueries({ queryKey: ['library-objects'] });
    },
    onError: (err: Error) => setTrashError(err.message),
  });

  const restoreSessionMutation = useMutation({
    mutationFn: ({ objectId: oid, date }: { objectId: string; date: string }) => restoreLibrarySession(oid, date),
    onSuccess: (_data, variables) => {
      setTrashError(null);
      queryClient.invalidateQueries({ queryKey: ['deleted-sessions'] });
      queryClient.invalidateQueries({ queryKey: ['library-sessions', variables.objectId] });
    },
    onError: (err: Error) => setTrashError(err.message),
  });

  // Optimistic, like the Library grid's star: the whole point of a favorite is
  // that it reacts instantly.
  const favoriteMutation = useMutation({
    mutationFn: (next: boolean) => toggleFavorite(activeObjectId, next),
    onSuccess: (_data, next) => {
      queryClient.setQueryData<AstroObject[]>(['library-objects'], old =>
        old?.map(o => (o.id === activeObjectId ? { ...o, isFavorite: next } : o)));
      queryClient.invalidateQueries({ queryKey: ['library-objects'] });
    },
  });
  const isFavorite = favoriteMutation.isPending
    ? (favoriteMutation.variables ?? false)
    : (baseObject?.isFavorite ?? false);

  // Same optimistic shape as favoriteMutation above.
  const processingStatusMutation = useMutation({
    mutationFn: (status: ProcessingStatus) => setProcessingStatus(activeObjectId, status),
    onSuccess: (_data, status) => {
      queryClient.setQueryData<AstroObject[]>(['library-objects'], old =>
        old?.map(o => (o.id === activeObjectId ? { ...o, processingStatus: status } : o)));
      queryClient.invalidateQueries({ queryKey: ['library-objects'] });
    },
  });
  const processingStatus = processingStatusMutation.isPending
    ? (processingStatusMutation.variables ?? 'unprocessed')
    : (baseObject?.processingStatus ?? 'unprocessed');

  // A link needs sharing switched on. Without this check each press made another saved album and gave no link.
  const shareSettings = useQuery({ queryKey: ['share-settings'], queryFn: getShareSettings, enabled: isAdmin });
  const shareOff = shareSettings.data?.enabled === false;
  const shareObjectMutation = useMutation({
    mutationFn: () => createAlbumFromObject(activeObjectId),
    onSuccess: ({ album, leftOut }) => {
      queryClient.invalidateQueries({ queryKey: ['albums'] });
      navigate(`/library/albums/${encodeURIComponent(album.id)}`, { state: { leftOut } });
    },
  });

  // Sessions for every variant, in parallel.
  const sessionQueries = useQueries({
    queries: allVariantIds.map(id => ({
      queryKey: ['library-sessions', id],
      queryFn: () => getLibrarySessions(id),
      enabled: allVariantIds.length > 0,
    })),
  });

  const sessionsLoading = sessionQueries.some(q => q.isLoading);
  // Until the object list is known there are no variant ids, so no session query exists yet and the
  // list reads as "no observations". `sessionsLoading` alone is false in that gap.
  const sessionsPending = objectsPending || sessionsLoading;

  // Merge all variant sessions, annotate each with which variant it came from,
  // and sort newest first.
  const allSessions = useMemo(() =>
    sessionQueries
      .flatMap((result, i) =>
        (result.data ?? []).map(session => ({
          ...session,
          sessionObjectId: allVariantIds[i],
          variantLabel: i === 0 ? null : (baseObject?.variants?.[i - 1]?.label ?? null),
        }))
      )
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()),
  [sessionQueries, allVariantIds, baseObject?.variants]);

  // Catalog metadata is shared across all variants — always use the base id.
  const { data: catalogEntry, isError: catalogNotFound, isPending: catalogPending } = useQuery({
    queryKey: ['catalog', baseObjectId],
    queryFn: () => getCatalogEntry(baseObjectId),
    enabled: !!baseObjectId,
    retry: false,
  });

  // Observation summaries carry the two things the sessions endpoint does not:
  // which telescope shot a night, and whether it has notes. Shared cache with
  // the Observations page, so this is usually already warm.
  const { data: observationSummaries } = useQuery({
    queryKey: ['observations'],
    queryFn: getObservations,
    staleTime: 60_000,
  });

  const { data: telescopes = [] } = useQuery({
    queryKey: ['telescopes'],
    queryFn: listTelescopes,
    staleTime: 5 * 60 * 1000,
  });

  const { data: site, isPending: sitePending } = useQuery({
    queryKey: ['active-site'],
    queryFn: getActiveSite,
    staleTime: 60_000,
  });

  const { data: settings } = useQuery({
    queryKey: ['settings'],
    queryFn: getSettings,
    staleTime: Infinity,
  });

  // Which object page to show: Classic (a grid of observations) or Combined (every
  // picture on one page). Settings → Library → Object pages picks the default;
  // `?view=` in a link overrides it for this visit.
  const viewParam = searchParams.get('view');
  const layout: 'nights' | 'media' = viewParam === 'media' || viewParam === 'nights'
    ? viewParam
    : (settings?.objectPageLayout ?? 'media');

  const { data: galleryData } = useQuery({
    queryKey: ['gallery-image', activeObjectId],
    queryFn: () => getGalleryImage(activeObjectId),
    enabled: !!activeObjectId,
    // Prevent background refetches from transiently changing the URL and
    // re-triggering the loading state while the image is already displayed.
    staleTime: 5 * 60 * 1000,
  });

  // Computed only once galleryData resolves. Returning null while loading keeps
  // the hero from swapping its source twice on the way in.
  const headerPinnedSource = parseSourceSentinel(galleryData?.galleryImage);
  // Only the personal-file branch can produce a different URL on a retry: a
  // stale path can be re-resolved by the server. The two catalog-thumbnail
  // branches always recompute to the exact same URL from the exact same
  // inputs, so retrying them is not a second attempt, it is the same 404
  // again — see handleHeaderImgError below.
  const headerImgHealable = !headerPinnedSource && !parseBuiltinSentinel(galleryData?.galleryImage) && !!galleryData?.galleryImage;
  // The header shows the catalog's photo when it was picked as the cover, or when there is no picture to show instead.
  const headerIsReference = !!headerPinnedSource || (galleryData !== undefined && !galleryData.galleryImage && !isStartrails);
  const headerCrop = galleryData?.galleryCrop ?? null;
  // The cover's file stamp, from the object list (`<path>@<mtime>`), only when it names this same picture. The
  // picture routes let a browser keep a response for hours and the image editor saves over the cover under its own
  // path, so without it the header keeps the old pixels after a Save or a History restore.
  const listedCoverVersion = allObjects?.find(o => o.id === activeObjectId)?.galleryImageVersion;
  const coverStamp = galleryData?.galleryImage && listedCoverVersion?.startsWith(`${galleryData.galleryImage}@`)
    ? listedCoverVersion.slice(galleryData.galleryImage.length + 1).split('#')[0]
    : '';
  const headerImgSrc = galleryData === undefined
    ? null
    // A framed image comes from the object thumbnail route, which applies the
    // crop server-side; the unframed branches below load the whole picture.
    : headerCrop && galleryData.galleryImage
      ? getLibraryObjectThumbnailUrl(
          activeObjectId, HERO_IMAGE_SIZE, HERO_IMAGE_SIZE,
          `${galleryData.galleryImage}${coverStamp ? `@${coverStamp}` : ''}#${headerCrop.x},${headerCrop.y},${headerCrop.zoom}${headerCrop.rotated ? 'r' : ''}`,
        )
    : parseBuiltinSentinel(galleryData.galleryImage)
      ? getLibraryObjectThumbnailUrl(activeObjectId, HERO_IMAGE_SIZE, HERO_IMAGE_SIZE, galleryData.galleryImage)
    : headerPinnedSource
      ? getCatalogSourceThumbnailUrl(catalogEntry?.id || baseObjectId, headerPinnedSource, HERO_IMAGE_SIZE, HERO_IMAGE_SIZE)
      : galleryData.galleryImage
        ? `${getLibraryFileUrl(galleryData.galleryImage)}${coverStamp ? `&v=${encodeURIComponent(coverStamp)}` : ''}`
        // Star Trails has no catalog entry to fall back to (getCatalogThumbnailUrl
        // would just 404) — show the bundled placeholder until a real capture
        // sets a galleryImage, at which point the branch above wins instead.
        // Whether this is Star Trails is only known once the object list has loaded, so wait for it
        // rather than request a catalog image that 404s for that one object.
        : allObjects === undefined
          ? null
        : isStartrails
          ? DWARF_STARTRAILS_PLACEHOLDER_IMAGE
          : getCatalogThumbnailUrl(catalogEntry?.id || baseObjectId, catalogEntry?.majorAxisArcmin ?? null, HERO_IMAGE_SIZE, HERO_IMAGE_SIZE);

  /**
   * Both image-state resets, done during render rather than in effects.
   *
   * A new object starts its retry budget over; a new source (the user just
   * chose a different gallery image) gets a fresh chance to load even if the
   * previous one had failed twice. As effects, each of these repainted one
   * frame of the previous object's state first, and cascaded a second render.
   */
  const [imageStateFor, setImageStateFor] = useState<{ objectId: string; src: string | null }>(
    { objectId: activeObjectId, src: headerImgSrc },
  );
  if (imageStateFor.objectId !== activeObjectId) {
    setImageStateFor({ objectId: activeObjectId, src: headerImgSrc });
    setGalleryErrorRetries(0);
    setHeaderImgError(false);
  } else if (headerImgSrc !== null && imageStateFor.src !== headerImgSrc) {
    setImageStateFor({ objectId: activeObjectId, src: headerImgSrc });
    setHeaderImgError(false);
  }

  // When the image URL fails to load, and it names a personal file (the file
  // moved or was deleted since the cache was populated), force-refetch the
  // gallery data once: the server auto-heals by picking the best available
  // file, or clearing a stale path. If the second attempt also fails, fall
  // back to "No image yet".
  //
  // The two catalog-thumbnail branches skip the retry and fail immediately:
  // invalidating `gallery-image` there just re-derives the identical URL from
  // the identical inputs, so the `<img>` src never changes, the browser never
  // re-requests it, and `onError` never fires a second time — `headerImgError`
  // would otherwise never be set and the broken image would sit there forever
  // instead of falling through to the empty state.
  //
  // The retry can also come back with the same path (an older server that does
  // not repair a dead one, or a file that is there but will not decode). The
  // URL is then unchanged, so the browser never asks again and `onError` never
  // fires a second time: without the check below the spinner never ends and
  // the banner never offers "Change image".
  const currentObjectId = useRef(activeObjectId);
  useEffect(() => { currentObjectId.current = activeObjectId; }, [activeObjectId]);
  const handleHeaderImgError = useCallback(() => {
    if (headerImgHealable && galleryErrorRetries === 0) {
      setGalleryErrorRetries(1);
      const failedPath = galleryData?.galleryImage ?? null;
      const key = ['gallery-image', activeObjectId];
      void queryClient.invalidateQueries({ queryKey: key }).then(() => {
        if (currentObjectId.current !== activeObjectId) return;
        const next = queryClient.getQueryData<{ galleryImage: string | null }>(key);
        if (next?.galleryImage === failedPath) setHeaderImgError(true);
      });
    } else {
      setHeaderImgError(true);
    }
  }, [headerImgHealable, galleryErrorRetries, galleryData?.galleryImage, queryClient, activeObjectId]);

  // The "Download" button can't be a plain <a href>: the ZIP route needs a
  // credential, and a browser download navigation can't send the auth header.
  // Mint a short-lived signed URL, then click a synthetic <a> at it.
  const handleDownloadAll = useCallback(async () => {
    setDownloadError(null);
    setDownloadPending(true);
    try {
      const { url } = await requestObjectDownloadUrl(activeObjectId, { fileType: 'all', includeVariants: true });
      const a = document.createElement('a');
      a.href = url;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : t('objectDetail.downloadFailed'));
    } finally {
      setDownloadPending(false);
    }
  }, [activeObjectId, t]);

  const displayName = catalogEntry?.name || baseObject?.name || objectId || baseObjectId;

  const totals = useMemo(() => summarizeObject(allSessions), [allSessions]);

  // The goals set on this object, for the banner's progress bar under Integration. Shared cache with the
  // integration section below, so this is one request.
  const { data: integrationByFilter } = useQuery({
    queryKey: ['integration-by-filter', activeObjectId],
    queryFn: () => getIntegrationByFilter(activeObjectId),
    enabled: !!activeObjectId,
  });
  const integrationGoal = useMemo(() => {
    const goalSec = (integrationByFilter?.filters ?? []).reduce((n, f) => n + (f.goalSec ?? 0), 0);
    if (goalSec <= 0) return null;
    const measured = integrationByFilter?.totalExposureSec ?? 0;
    // A mosaic counts each panel's share, as the integration section does.
    const toward = (integrationByFilter?.filters ?? []).reduce((n, f) => n + goalExposureOf(f), 0);
    return { doneSec: measured > 0 ? toward : (totals.integrationSec ?? 0), goalSec };
  }, [integrationByFilter, totals.integrationSec]);
  // No counts until the sessions are known: "OBSERVATIONS 0" would be a claim, not a loading state.
  // What the object needs next, so the banner's main button is that step and not always "Add observation": decide the
  // frames still waiting (opening the night with the most left), then export for stacking once every night is decided.
  // One request for all nights, shared with the Sub-frames tab's night list.
  const reviewDates = useMemo(
    () => [...new Set(allSessions.filter(s => s.subFrameCount > 0 && /^\d{4}-\d{2}-\d{2}$/.test(s.date)).map(s => s.date))]
      .sort((a, b) => b.localeCompare(a)),
    [allSessions],
  );
  const reviewNights = useFrameNights(activeObjectId, reviewDates, isAdmin && reviewDates.length > 0);
  // The night the banner's "Review N frames" asked for. Navigating alone does nothing when that night is already open,
  // so the night's list is told to open its viewer.
  const [reviewRequest, setReviewRequest] = useState<{ objectId: string; night: string } | null>(null);
  const reviewNight = reviewRequest?.objectId === activeObjectId ? reviewRequest.night : null;
  const clearReviewNight = useCallback(() => setReviewRequest(null), []);
  const reviewState = useMemo(() => reviewStateOf(reviewNights.data?.nights, reviewDates.length), [reviewNights.data, reviewDates.length]);
  const nextStep = useMemo(() => {
    if (!isAdmin || reviewDates.length === 0) return null;
    if (reviewState.toDecide > 0 && reviewState.nextNight) {
      const night = reviewState.nextNight;
      return {
        kind: 'review' as const,
        label: t('objectDetail.hero.reviewFrames', { count: reviewState.toDecide }),
        onClick: () => {
          setReviewRequest({ objectId: activeObjectId, night });
          setSearchParams(prev => {
            const next = new URLSearchParams(prev);
            // The frame list lives on the Combined page; the Classic one has no Sub-frames tab to open it in.
            next.set('view', 'media');
            next.set('tab', 'sub');
            next.set('night', night);
            return next;
          }, { replace: true });
        },
      };
    }
    // Not for star trails: lining the stars up would remove the trails.
    if (reviewState.allDecided && !isSyntheticDwarfObject) {
      return { kind: 'export' as const, label: t('objectDetail.hero.exportForStacking'), onClick: () => openStackingExport() };
    }
    return null;
  }, [isAdmin, reviewDates.length, reviewState, activeObjectId, isSyntheticDwarfObject, t, setSearchParams, openStackingExport]);
  // The banner's integration is the Integration card's number: two sources (the sessions' sum and the per-filter
  // totals) rounded two ways read 7h 46m above 7h 45m. The card's measured total wins; the sessions' sum is the fallback.
  // The Sun, Moon and planets get no deep sky figures: integration time and goals, filter advice, or Tonight.
  const disc = isDiscTarget(activeObjectId);
  const bannerIntegrationSec = (integrationByFilter?.totalExposureSec ?? 0) > 0
    ? integrationByFilter?.totalExposureSec ?? null
    : totals.integrationSec;
  // The banner's Processed is the Processed tab's number: the sessions' own count also holds the stacks Nebulis made,
  // which the tab lists as images. Shared cache with the nights beside the pictures. Left out until it is known.
  const { data: mediaTotals, isPending: mediaTotalsPending } = useQuery({
    queryKey: ['object-media-night-groups', activeObjectId],
    queryFn: () => getObjectMedia(activeObjectId, { kind: 'all', group: 'night', sort: 'newest', limit: 1 }),
    enabled: !!activeObjectId,
    staleTime: 15_000,
  });
  const bannerProcessed = mediaTotalsPending ? null : (mediaTotals?.totals ?? mediaTotals?.counts)?.processed ?? totals.processed;
  // A phone's tab row has no room for an empty Processing files tab (see MediaTabs), so the ⋯ menu opens it there.
  const phoneTabs = useMediaQuery(PHONE_TABS);
  const mediaRef = useRef<HTMLDivElement>(null);
  const openProcessingFiles = useCallback(() => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.set('tab', 'project');
      next.delete('night');
      return next;
    }, { replace: true });
    requestAnimationFrame(() => mediaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }, [setSearchParams]);
  const offerProcessingFiles = isAdmin && phoneTabs && layout === 'media' && !!mediaTotals
    && (mediaTotals.totals ?? mediaTotals.counts).project === 0 && searchParams.get('tab') !== 'project';
  const metrics = useMemo(
    () => (sessionsPending ? [] : buildObjectMetrics({ ...totals, integrationSec: bannerIntegrationSec, processed: bannerProcessed }, t, { integration: !disc })),
    [sessionsPending, totals, bannerIntegrationSec, bannerProcessed, t, disc],
  );

  // Filter guidance for the catalog type, shown inside the hero. Star Trails
  // and Videos are synthetic targets rather than celestial ones, so guidance
  // would be meaningless for either even though each carries a type of its
  // own.
  const filterRec = useMemo(() => {
    if (isSyntheticDwarfObject) return null;
    const type = catalogEntry?.type || baseObject?.type;
    return type?.trim() ? filterRecommendations(type) : null;
  }, [catalogEntry?.type, isSyntheticDwarfObject, baseObject?.type]);

  // Inputs for the suggested integration goals. Same gate as the filter
  // guidance above: synthetic targets have no catalog physics to reason from.
  const suggestionTarget = useMemo<SuggestionTarget | null>(() => {
    // No suggested hours for the Sun, Moon or a planet: the model is built on deep sky brightness and filters.
    if (isSyntheticDwarfObject || disc) return null;
    const type = catalogEntry?.type || baseObject?.type;
    if (!type?.trim()) return null;
    return {
      objectType: type,
      magnitude: typeof catalogEntry?.magnitude === 'number' ? catalogEntry.magnitude : null,
      majorAxisArcmin: catalogEntry?.majorAxisArcmin ?? null,
      minorAxisArcmin: catalogEntry?.minorAxisArcmin ?? null,
      bortleClass: site?.bortleClass ?? null,
    };
  }, [catalogEntry?.type, catalogEntry?.magnitude, catalogEntry?.majorAxisArcmin, catalogEntry?.minorAxisArcmin, baseObject?.type, disc, isSyntheticDwarfObject, site?.bortleClass]);

  // Telescopes that have actually been on this target, in the library's own
  // recency order, resolved to names and colors.
  const heroTelescopes = useMemo(() => {
    const ids = baseObject?.telescopeIds ?? [];
    return ids
      .map(id => telescopes.find(tel => tel.id === id))
      .filter((tel): tel is NonNullable<typeof tel> => !!tel)
      .map(tel => ({ id: tel.id, name: tel.name, color: tel.color, connectionType: tel.connectionType }));
  }, [baseObject?.telescopeIds, telescopes]);

  // Pulling sub-frames means reaching back out to the device that shot them (SMB/FTP/USB), so this only makes
  // sense when at least one session recorded which telescope captured it. An object built entirely from manually
  // uploaded or shared images has no device to sync from.
  const canSyncSubframes = isAdmin && !isSyntheticDwarfObject && allSessions.length > 0 && heroTelescopes.length > 0;

  const observationCards = useMemo<ObservationCardModel[]>(() => {
    // Keyed by `objectId|date`, which is how a variant's night stays distinct
    // from the base object's night on the same date.
    const summaryByKey = new Map(
      (observationSummaries ?? []).map(o => [`${o.objectId}|${o.date}`, o]),
    );
    return allSessions.map(s => {
      const summary = summaryByKey.get(`${s.sessionObjectId}|${s.date}`);
      const telescope = summary?.telescopeId
        ? telescopes.find(t => t.id === summary.telescopeId)
        : undefined;
      return {
        objectId: s.sessionObjectId,
        id: s.id,
        date: s.date,
        stackedCount: s.stackedCount,
        subFrameCount: s.subFrameCount,
        processedCount: s.processedCount,
        imageCount: s.imageCount,
        videoCount: s.videoCount ?? 0,
        thumbnailUrl: s.thumbnailUrl
          || `/api/library/objects/${encodeURIComponent(s.sessionObjectId)}/thumbnail`,
        weather: s.weather ?? null,
        variantLabel: s.variantLabel,
        framesStacked: s.framesStacked ?? null,
        telescope: telescope ? { name: telescope.name, color: telescope.color } : null,
        hasNote: summary?.hasNotes ?? false,
        // The object page's own session read has the freshest optics (it
        // reads a night's FITS focal length the first time); the list's are
        // the fallback for a server that predates it.
        opticsLabel: opticsLabel(s.optics ?? summary?.optics),
        rigKey: s.rigKey ?? summary?.rigKey,
        integrationSec: disc ? null : s.integrationSec ?? null,
      };
    });
  }, [allSessions, observationSummaries, telescopes, disc]);

  const raHours = parseRaHours(catalogEntry?.ra);
  const decDegrees = parseDecDegrees(catalogEntry?.dec);

  const eyebrow = [
    baseObjectId,
    catalogEntry?.type || (isStartrails ? baseObject?.type : undefined),
    catalogEntry?.constellation && catalogEntry.constellation !== 'Unknown'
      ? catalogEntry.constellation
      : null,
  ].filter((v): v is string => !!v);

  // The object is in the trash and not back in the library: its page must offer Restore, whether or not the
  // catalog knows it. A catalog object (NGC 869, M31) used to get its ordinary catalog page here, with the only way
  // back a small "N deleted items" link that is easy to miss, so a deleted catalog object could not be restored from
  // the interface at all.
  const deletedEntry = !baseObject ? deletedObjectsForThis[0] : undefined;
  const deletedPanelContent = deletedEntry ? (
    <>
      <RotateCcw className={`mx-auto mb-4 h-10 w-10 ${isDark ? 'text-slate-400' : 'text-slate-300'}`} />
      <p className={`text-lg font-semibold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
        {t('objectDetail.wasDeleted', { name: deletedEntry.objectName || deletedEntry.objectId })}
      </p>
      <p className={`mt-1 text-sm ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
        {t('objectDetail.deletedHint')}
      </p>
      <button
        type="button"
        onClick={() => restoreObjectMutation.mutate(deletedEntry.objectId)}
        disabled={restoreObjectMutation.isPending}
        className={`mt-5 inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition disabled:opacity-50 disabled:cursor-not-allowed ${
          isDark ? 'bg-slate-800 hover:bg-slate-700 text-slate-200' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
        }`}
      >
        {restoreObjectMutation.isPending
          ? <RotateCw className="h-3.5 w-3.5 animate-spin" />
          : <RotateCcw className="h-3.5 w-3.5" />}
        {t('objectDetail.restore')}
      </button>
      {trashError && (
        <p className={`mt-3 text-sm ${isDark ? 'text-red-300' : 'text-red-600'}`}>{trashError}</p>
      )}
    </>
  ) : null;

  // Show a not-found page when the object exists in neither the library nor the
  // catalog. `allObjects === undefined` means the query is still loading.
  const notFound = allObjects !== undefined && !baseObject && catalogNotFound;
  if (notFound) {
    // A deleted (not merely nonexistent) object that isn't a recognized catalog id has no other page to show its
    // restore panel on, so it goes here instead of the generic empty state.
    return (
      <div className="space-y-6">
        <Link
          to="/library"
          className={`inline-flex items-center gap-2 text-sm font-medium transition ${
            isDark ? 'text-slate-400 hover:text-accent-400' : 'text-slate-500 hover:text-accent-600'
          }`}
        >
          <ArrowLeft className="h-4 w-4" />
          {t('objectDetail.backToLibrary')}
        </Link>
        <div className={`rounded-2xl border p-12 text-center ${
          isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'
        }`}>
          {deletedPanelContent ? (
            deletedPanelContent
          ) : (
            <>
              <AlertTriangle className={`mx-auto mb-4 h-10 w-10 ${isDark ? 'text-slate-400' : 'text-slate-300'}`} />
              <p className={`text-lg font-semibold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                {t('objectDetail.notFound')}
              </p>
              <p className={`mt-1 text-sm ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                <Trans
                  i18nKey="objectDetail.notFoundHint"
                  ns="library"
                  values={{ id: objectId }}
                  components={{ 1: <span className="font-mono" /> }}
                />
              </p>
            </>
          )}
        </div>
      </div>
    );
  }

  // Without the library list or one of its nights, every count on the page would be wrong and read as a fact. An object
  // the library does not have (a catalog page) answers 404, which is no failure.
  const needs = [objectsQuery, ...sessionQueries.filter(q => !isNotFound(q.error))];
  if (failedQueries(needs).length > 0) {
    return (
      <div className="space-y-6">
        <Link
          to="/library"
          className={`inline-flex items-center gap-2 text-sm font-medium transition ${
            isDark ? 'text-slate-400 hover:text-accent-400' : 'text-slate-500 hover:text-accent-600'
          }`}
        >
          <ArrowLeft className="h-4 w-4" />
          {t('objectDetail.backToLibrary')}
        </Link>
        <QueryFailure queries={needs} />
      </div>
    );
  }

  const heroFacts: { label: string; value: string }[] = [];
  if (typeof catalogEntry?.magnitude === 'number') {
    heroFacts.push({ label: tObs('observationDetail.objectPanel.magnitude'), value: catalogEntry.magnitude.toFixed(2) });
  }
  if (catalogEntry?.distanceLy != null) {
    heroFacts.push({ label: tObs('observationDetail.objectPanel.distance'), value: formatDistanceLy(catalogEntry.distanceLy) });
  }
  const angularSize = catalogEntry?.size || formatAngularSize(catalogEntry?.majorAxisArcmin, catalogEntry?.minorAxisArcmin);
  if (angularSize) {
    heroFacts.push({ label: tObs('observationDetail.objectPanel.angularSize'), value: angularSize });
  }

  // Names the banner already shows (the title and the catalog id in the
  // eyebrow) add nothing as "also known as" chips.
  const alreadyShown = new Set(
    [displayName, catalogEntry?.id, baseObjectId].filter((v): v is string => !!v).map(nameKey),
  );
  const heroAlsoKnownAs = formatAliases(catalogEntry?.alsoKnownAs ?? []).filter(name => !alreadyShown.has(nameKey(name)));

  // Reference text, last on both layouts. The numbers you check often and
  // tonight's visibility sit in the hero (see heroFacts / heroTonight).
  // The object's season under a clear sky. Not for a target without a fixed place in the sky.
  const climatePanel = !isSyntheticDwarfObject && !disc && baseObject?.type !== 'Comet'
    && raHours != null && decDegrees != null && site?.latitude != null && site.longitude != null
    ? <ObjectClimate siteId={site.id} raHours={raHours} decDegrees={decDegrees} />
    : null;

  const about = {
    displayName,
    info: {
        // Type and constellation are in the banner's eyebrow, so they are not repeated here. A synthetic target the
        // eyebrow has no type for (a video) keeps its own.
        type: !catalogEntry?.type && !isStartrails && isSyntheticDwarfObject ? baseObject?.type : undefined,
        size: angularSize,
        ra: catalogEntry?.ra != null ? String(catalogEntry.ra) : null,
        dec: catalogEntry?.dec != null ? String(catalogEntry.dec) : null,
        // Star Trails and Videos have no catalog entry (getCatalogEntry
        // 404s), so their curated description — already sitting on the
        // library row itself — is the only source of one.
        description: catalogEntry?.description || (isSyntheticDwarfObject ? baseObject?.description : undefined),
        wikiUrl: catalogEntry?.wikiUrl,
    },
    magnitude: typeof catalogEntry?.magnitude === 'number' ? catalogEntry.magnitude : null,
    distanceLy: catalogEntry?.distanceLy ?? null,
    // Only the names the banner has no room for.
    alsoKnownAs: heroAlsoKnownAs.slice(HERO_ALIAS_LIMIT),
  };

  // Visibility-tonight math doesn't apply to a non-celestial synthetic target.
  // A comet has no catalog position: its panel comes from its ephemeris instead.
  const heroTonight = isSyntheticDwarfObject || disc
    ? null
    : baseObject?.type === 'Comet' && baseObjectId
      ? <CometPanel libraryObjectId={baseObjectId} timeZone={site?.timezone || undefined} />
      : (
      <TonightPanel variant="hero" raHours={raHours} decDegrees={decDegrees} objectType={catalogEntry?.type || baseObject?.type} site={site} pending={(!!baseObjectId && catalogPending) || sitePending}>
        {/* What to shoot it through sits with whether you can shoot it at
            all: both are planning answers, and the hero is dark in every
            theme, so the chips take the dark palette with no surface. */}
        {filterRec && <FilterRecommendationPanel recommendations={filterRec} isDark bare inline />}
      </TonightPanel>
    );

  // What is still needed and when it can be shot: on All with the other cards, and beside the list on Nights.
  const goalCards = isSyntheticDwarfObject || disc ? null : (
    <>
      <IntegrationCard objectId={activeObjectId} isAdmin={isAdmin} suggestionTarget={suggestionTarget} fallbackIntegrationSec={totals.integrationSec} />
      {catalogEntry?.id && raHours != null && hasLocation(site) && <NextNightCard catalogId={catalogEntry.id} site={site} />}
    </>
  );

  return (
    <div className="space-y-6">
      {deletedPanelContent && (
        <div
          data-object-deleted
          className={`rounded-2xl border p-8 text-center ${
            isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'
          }`}
        >
          {deletedPanelContent}
        </div>
      )}
      <TourAnchor id="object-processed" className="block">
      <ShareProblem error={shareObjectMutation.error} />
      <ObjectHero
        onShareObject={isAdmin && shareSettings.data?.available !== false ? () => shareObjectMutation.mutate() : null}
        shareUnavailable={shareOff ? t('library:sharing.turnedOff') : undefined}
        onPrint={() => navigate(`/print/object/${encodeURIComponent(activeObjectId)}`)}
        onPrintStory={() => navigate(`/print/story/${encodeURIComponent(activeObjectId)}`)}
        onMakeBook={isAdmin ? () => navigate(newBookHref({ title: displayName, objectIds: [activeObjectId], coverObjectId: activeObjectId })) : null}
        displayName={displayName}
        eyebrow={eyebrow}
        imageSrc={headerImgSrc}
        imageFill={!!headerCrop}
        imageFailed={headerImgError}
        isReference={headerIsReference}
        onImageError={handleHeaderImgError}
        onEditImage={isAdmin ? () => setGalleryModalOpen(true) : null}
        telescopes={heroTelescopes}
        metrics={metrics}
        integrationGoal={integrationGoal}
        accent={accent}
        isFavorite={isFavorite}
        onToggleFavorite={() => favoriteMutation.mutate(!isFavorite)}
        processingStatus={processingStatus}
        onChangeProcessingStatus={isAdmin ? (status) => processingStatusMutation.mutate(status) : null}
        onAddObservation={isAdmin ? () => setNewObservationOpen(true) : null}
        nextStep={nextStep}
        onCompare={allSessions.filter(night => night.hasPicture !== false).length >= 2 ? () => setCompareModalOpen(true) : null}
        onCombine={() => setCombineSubframesOpen(true)}
        onStack={isAdmin && stacking && !disc && allSessions.some(s => s.subFrameCount > 0) ? () => setStackOpen({}) : null}
        onStackingExport={allSessions.some(s => s.subFrameCount > 0) ? () => openStackingExport() : null}
        onFraming={FRAMING_MOSAIC_ENABLED ? () => setFramingOpen(true) : null}
        onDownloadAll={handleDownloadAll}
        downloadPending={downloadPending}
        // Pulling sub-frames means reaching back out to the device that shot
        // them (SMB/FTP/USB), so this only makes sense when at least one
        // session actually recorded which telescope captured it. An object
        // built entirely from manually uploaded or shared images has no
        // device to sync from.
        onSyncAllSubframes={canSyncSubframes ? () => openObjectSync(activeObjectId) : null}
        // The planner searches by catalog id, so an object the catalog does not
        // know cannot be handed to it.
        onPlan={catalogEntry?.id
          ? () => navigate('/planner', { state: { searchQuery: catalogEntry.id } })
          : null}
        onProcessingFiles={offerProcessingFiles ? openProcessingFiles : null}
        onEditDetails={isAdmin ? () => setEditObjectOpen(true) : null}
        onReclassify={isAdmin ? () => setReclassifyOpen(true) : null}
        onDelete={isAdmin ? () => setDeleteObjectConfirm(true) : null}
        objectId={activeObjectId}
        hideTargetActions={isSyntheticDwarfObject}
        alsoKnownAs={heroAlsoKnownAs}
        description={catalogEntry?.description || (isSyntheticDwarfObject ? baseObject?.description : undefined)}
        onReadMore={openAbout}
        aside={heroTonight}
      />
      </TourAnchor>

      {downloadError && (
        <p className={`text-sm ${isDark ? 'text-red-300' : 'text-red-600'}`} role="alert">{downloadError}</p>
      )}

      <StackProgress objectId={activeObjectId} objectName={displayName} onStackAgain={run => setStackOpen({ nights: run.nights, stackId: run.specId, combineGains: run.combineGains })} />

      {layout === 'media' ? (
        <>
          <div ref={mediaRef} className="scroll-mt-20">
          <ObjectMediaView
            objectId={activeObjectId}
            objectName={displayName}
            isAdmin={isAdmin}
            onAddObservation={isAdmin ? () => setNewObservationOpen(true) : null}
            trashCount={isAdmin ? trashCount : 0}
            onOpenTrash={isAdmin ? () => setTrashModalOpen(true) : null}
            onSyncSubframes={canSyncSubframes ? () => openObjectSync(activeObjectId) : null}
            syncTelescopeName={heroTelescopes.length === 1 ? heroTelescopes[0].name : null}
            cards={(
              <Fragment key={activeObjectId}>
                {!isSyntheticDwarfObject && !disc && (
                  <>
                    <ProjectsCard objectId={activeObjectId} objectName={displayName} isAdmin={isAdmin} />
                    {goalCards}
                  </>
                )}
                <FactsCard facts={heroFacts} open={aboutOpen} onOpen={() => setAboutOpen(true)} />
              </Fragment>
            )}
            nightCards={goalCards && <Fragment key={activeObjectId}>{goalCards}</Fragment>}
            season={climatePanel}
            onStackingExport={isSyntheticDwarfObject ? null : openStackingExport}
            onStack={isAdmin && stacking && !disc && !isSyntheticDwarfObject ? nights => setStackOpen({ nights }) : null}
            reviewNight={reviewNight}
            onReviewStarted={clearReviewNight}
          />
          </div>
          {aboutOpen && <AboutDialog {...about} onClose={() => setAboutOpen(false)} />}
        </>
      ) : (
        <>
        {/* items-start: without it, grid's default align-items:stretch forces
            a collapsed section to match the height of its expanded sibling,
            leaving a tall dead area below the collapsed header that reads as
            a broken/empty panel rather than simply "closed". */}
        <div className="grid gap-4 md:grid-cols-2 items-start">
          <ObjectProcessedSection
            objectId={activeObjectId}
            objectName={displayName}
            objectType={catalogEntry?.type ?? baseObject?.type ?? null}
            isAdmin={isAdmin}
          />

          <div className="space-y-4">
          <ObjectProjectPanel key={activeObjectId} stacked>
            {!isSyntheticDwarfObject && !disc && (
              <ObjectIntegrationSection objectId={activeObjectId} isAdmin={isAdmin} suggestionTarget={suggestionTarget} fallbackIntegrationSec={totals.integrationSec} bare />
            )}
            <ObjectProjectArchivesSection objectId={activeObjectId} isAdmin={isAdmin} bare />
          </ObjectProjectPanel>
          {!isSyntheticDwarfObject && <ObjectProjects objectId={activeObjectId} objectName={displayName} isAdmin={isAdmin} />}
          </div>
        </div>

        <ObservationsSection
          observations={observationCards}
          isDark={isDark}
          loading={sessionsPending}
          tempUnit={settings?.temperatureUnit === 'fahrenheit' ? 'fahrenheit' : 'celsius'}
          onDelete={isAdmin
            ? o => setDeleteSession({ objectId: o.objectId, date: o.date })
            : null}
          trashCount={isAdmin ? trashCount : 0}
          onOpenTrash={isAdmin ? () => setTrashModalOpen(true) : null}
        />
        {climatePanel}
        <ObjectAboutSection ref={aboutRef} open={aboutOpen} onToggle={() => setAboutOpen(o => !o)} facts={heroFacts} {...about} />
        </>
      )}

      {trashModalOpen && (
        <ObjectTrashModal
          isDark={isDark}
          objectName={displayName}
          deletedObjects={deletedObjectsForThis}
          deletedSessions={deletedSessionsForThis}
          onRestoreObject={id => restoreObjectMutation.mutate(id)}
          onRestoreSession={args => restoreSessionMutation.mutate(args)}
          restoringObjectId={restoreObjectMutation.isPending ? (restoreObjectMutation.variables ?? null) : null}
          restoringSession={restoreSessionMutation.isPending ? (restoreSessionMutation.variables ?? null) : null}
          error={trashError}
          onClose={() => setTrashModalOpen(false)}
        />
      )}

      {compareModalOpen && (
        <CompareSessionsModal objectId={activeObjectId} onClose={() => setCompareModalOpen(false)} />
      )}

      {combineSubframesOpen && (
        <CombineSubframesModal objectId={activeObjectId} onClose={() => setCombineSubframesOpen(false)} />
      )}

      {stackOpen && (
        <StackModal objectId={activeObjectId} objectName={displayName} initialNights={stackOpen.nights} initialStackId={stackOpen.stackId} initialCombineGains={stackOpen.combineGains} onClose={() => setStackOpen(null)} />
      )}

      {stackingExportOpen && (
        <StackingExportModal objectId={activeObjectId} initialNights={stackingNights} onClose={() => setStackingExportOpen(false)} />
      )}

      {editObjectOpen && (
        <EditObjectModal
          objectId={baseObjectId}
          current={{
            name: catalogEntry?.name,
            type: catalogEntry?.type,
            constellation: catalogEntry?.constellation,
            magnitude: typeof catalogEntry?.magnitude === 'number' ? catalogEntry.magnitude : null,
            description: catalogEntry?.description,
            ra: catalogEntry?.ra,
            dec: catalogEntry?.dec,
            distanceLy: catalogEntry?.distanceLy ?? null,
          }}
          onClose={() => setEditObjectOpen(false)}
        />
      )}

      {reclassifyOpen && (
        <ReclassifyModal
          objectId={activeObjectId}
          displayName={displayName}
          onClose={() => setReclassifyOpen(false)}
        />
      )}

      {framingOpen && (
        <FramingModal
          catalogId={catalogEntry?.id || baseObjectId}
          objectName={displayName}
          isDark={isDark}
          onClose={() => setFramingOpen(false)}
        />
      )}

      {galleryModalOpen && (
        <GalleryImageModal
          objectId={activeObjectId}
          catalogId={catalogEntry?.id || baseObjectId}
          currentGalleryImage={galleryData?.galleryImage ?? null}
          currentCrop={galleryData?.galleryCrop ?? null}
          onClose={() => setGalleryModalOpen(false)}
          isDark={isDark}
        />
      )}

      <NewObservationModal
        isOpen={newObservationOpen}
        onClose={() => setNewObservationOpen(false)}
        objectId={activeObjectId}
        objectName={displayName}
        existingObjectId={baseObject?.id}
        onSuccess={result => {
          setNewObservationOpen(false);
          queryClient.invalidateQueries({ queryKey: ['library-sessions', result.objectId] });
          navigate(`/observations/${encodeURIComponent(result.objectId)}/${encodeURIComponent(result.date)}`);
        }}
      />

      {deleteObjectConfirm && (
        <DangerConfirm
          title={t('objectDetail.deleteObjectTitle')}
          pending={deleteObjectMutation.isPending}
          error={deleteObjectMutation.error}
          onCancel={() => { setDeleteObjectConfirm(false); setDeleteLinkedFiles(false); }}
          onConfirm={() => deleteObjectMutation.mutate()}
          body={
            <div className="space-y-3">
              <p>
                <Trans
                  i18nKey="objectDetail.deleteObjectBody"
                  ns="library"
                  values={{ name: baseObjectId }}
                  components={{ 1: <strong /> }}
                />
              </p>
              <LinkedFilesChoice objectId={activeObjectId} checked={deleteLinkedFiles} onChange={setDeleteLinkedFiles} />
            </div>
          }
        />
      )}

      {deleteSession && (
        <DangerConfirm
          title={t('objectDetail.deleteObservationTitle')}
          pending={deleteSessionMutation.isPending}
          error={deleteSessionMutation.error}
          onCancel={() => { setDeleteSession(null); setDeleteLinkedFiles(false); }}
          onConfirm={() => deleteSessionMutation.mutate(deleteSession)}
          body={
            <div className="space-y-3">
              <p>
                <Trans
                  i18nKey="objectDetail.deleteObservationBody"
                  ns="library"
                  values={{
                    objectId: deleteSession.objectId,
                    date: formatDate(new Date(deleteSession.date + 'T12:00:00'), {
                      year: 'numeric', month: 'long', day: 'numeric',
                    }),
                  }}
                  components={{ 1: <strong />, 3: <strong /> }}
                />
              </p>
              <LinkedFilesChoice objectId={deleteSession.objectId} date={deleteSession.date} checked={deleteLinkedFiles} onChange={setDeleteLinkedFiles} />
            </div>
          }
        />
      )}
    </div>
  );
}
