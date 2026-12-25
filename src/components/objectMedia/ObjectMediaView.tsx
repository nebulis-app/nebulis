/**
 * The "All media" object page body: every picture an object has (processed,
 * telescope images, sub-frames, videos, project archives) across all nights,
 * in one filterable grid. Nights are only a way to group it. The By-night page
 * (`ObservationsSection`) is the alternative, picked in Settings → Library.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Calendar, ImagePlus, Loader2, RefreshCw, RotateCcw } from 'lucide-react';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useTheme } from '../../hooks/useTheme';
import { useHoldScrollOnSwitch } from '../../hooks/useHoldScrollOnSwitch';
import { GalleryModal, type GalleryItem } from '../GalleryModal';
import { ImageViewer } from '../gallery/ImageViewer';
import { ObjectImageEditor } from '../objectDetail/ObjectImageEditor';
import { editRequestFor, type ObjectEditRequest } from '../objectDetail/objectEditRequest';
import {
  deleteObjectProcessedImage, deleteLibraryFile, markFileAsProcessed, unmarkProcessedImage, setGalleryImage, toggleImageFavorite, uploadObjectProcessedImage,
  getLibraryFileThumbnailUrl, type LibraryImage, type MediaItem,
} from '../../lib/api/library';
import { getObjectMedia } from '../../lib/api/library';
import { isLinkedPath } from '../../lib/linkedPaths';
import { isRenderableProcessed, PROCESSED_UPLOAD_EXTENSIONS } from '../../lib/processedFormats';
import { ConfirmModal } from '../ConfirmModal';
import { Button } from '../ui/Button';
import { MediaGroupSection } from './MediaGroup';
import { groupUsesTileSize, isCompactNight, isMosaicPanelStack, isTelescopeFits } from './nightLayout';
import { FEATURED_MAX, FeaturedProcessed } from './FeaturedProcessed';
import { SubframeNights } from './SubframeNights';
import { NightStepper } from './NightStepper';
import { NightsList } from './NightsList';
import { ObjectNightTimeline } from './ObjectNightTimeline';
import { isDiscTarget, isSunObject } from '../../lib/solarObject';
import { SolarObjectContext } from './solarObjectContext';
import { ObjectProjectArchivesSection } from '../objectDetail/ObjectProjectArchivesSection';
import { mediaAside } from './mediaAside';
import { MediaFilterChips, MediaTabs, MediaToolbar, type NightsLayout } from './MediaToolbar';
import { canMarkAsProcessed, canUnmarkAsProcessed, FIRST_PICTURES, isFinishedPicture, MORE_PICTURES, TILE_DEFAULT, opensInViewer, parseTileSize, type TileSize } from './tileSizing';
import { useObjectMedia } from './useObjectMedia';
import type { ProcessedImage } from '../../types';
import { useOfferMarkProcessed } from '../../hooks/useOfferMarkProcessed';
import { setUiSetting } from '../../lib/uiSettings';

const SIZE_KEY = 'nebulis_media_tile_size';
const HIDE_FITS_KEY = 'nebulis_media_hide_fits';
const NIGHTS_LAYOUT_KEY = 'nebulis_media_nights_layout';

/** FITS files start folded: seven black data tiles under the pictures said nothing a count does not. A choice the
 *  viewer made stays. */
function readHideFits(): boolean {
  try { return localStorage.getItem(HIDE_FITS_KEY) !== '0'; } catch { return true; }
}

function readNightsLayout(): NightsLayout {
  try { return localStorage.getItem(NIGHTS_LAYOUT_KEY) === 'grid' ? 'grid' : 'list'; } catch { return 'list'; }
}

function readSize(): TileSize {
  try {
    const stored = parseTileSize(localStorage.getItem(SIZE_KEY));
    if (stored) return stored;
  } catch { /* storage blocked: use the default */ }
  return TILE_DEFAULT;
}

interface Props {
  /** The base object id; the server folds in its variants. */
  objectId: string;
  objectName: string;
  isAdmin: boolean;
  /** Opens the "new observation" dialog, shown on an empty object. */
  onAddObservation: (() => void) | null;
  trashCount: number;
  onOpenTrash: (() => void) | null;
  /** Pulls the sub-frames from the telescope. Null when no telescope could supply them, or for a viewer. */
  onSyncSubframes: (() => void) | null;
  /** The telescope the sync would reach, for the button's label. */
  syncTelescopeName: string | null;
  /** Integration known without sub-frames (sidecar or stacked file names), for the goals card. */
  fallbackIntegrationSec: number | null;
  /** Opens the integration goals editor. Null for a viewer. */
  onSetGoal: (() => void) | null;
  /** The integration card. Sits in the column beside the content (every tab but Projects), else at the bottom. */
  integration?: ReactNode;
  /** Opens stacking export, set to these nights. Offered on a night whose frames are all decided. */
  onStackingExport?: ((dates: string[]) => void) | null;
  /** Opens the Stack dialog on these nights. */
  onStack?: ((dates: string[]) => void) | null;
  /** The night whose review the banner asked for; its frame list opens the viewer, then clears it. */
  reviewNight?: string | null;
  onReviewStarted?: () => void;
}

export function ObjectMediaView({
  objectId, objectName, isAdmin, onAddObservation, trashCount, onOpenTrash, onSyncSubframes, syncTelescopeName, fallbackIntegrationSec, onSetGoal,
  integration = null, onStackingExport = null, onStack = null,
  reviewNight = null, onReviewStarted,
}: Props) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const media = useObjectMedia(objectId);
  const solar = isSunObject(objectId);
  const disc = isDiscTarget(objectId);
  const { state, groups } = media;
  // The Nights panel beside the pictures covers the whole object, whatever the tab or filter. On the unfiltered All
  // tab grouped by night those are the page's own groups; anywhere else it asks the server, one row of items only.
  const ownNightGroups = state.tab === 'all' && media.activeFilterCount === 0 && state.group === 'night';
  const wantsNightGroups = state.tab !== 'project' && !ownNightGroups;
  const { data: nightGroupData } = useQuery({
    queryKey: ['object-media-night-groups', objectId],
    queryFn: () => getObjectMedia(objectId, { kind: 'all', group: 'night', sort: 'newest', limit: 1 }),
    enabled: !!objectId && wantsNightGroups,
    staleTime: 15_000,
  });
  const timelineNights = ownNightGroups ? groups : (nightGroupData?.groups ?? []);
  // All is the pictures and videos: processed ones, the telescope's own and its stacked files. Sub-frames and project
  // archives each have a tab of their own, so they are left out here.
  const items = useMemo(
    () => (state.tab === 'all' ? media.items.filter(i => i.kind !== 'sub' && i.kind !== 'project') : media.items),
    [media.items, state.tab],
  );
  const tabCounts = useMemo(
    () => (media.totals
      ? { ...media.totals, all: Math.max(0, media.totals.all - media.totals.sub - media.totals.project) }
      : media.totals),
    [media.totals],
  );


  const [hideFits, setHideFits] = useState(readHideFits);
  const toggleHideFits = useCallback(() => {
    setHideFits(prev => {
      const next = !prev;
      try { setUiSetting(HIDE_FITS_KEY, next ? '1' : '0'); } catch { /* per-viewer convenience only */ }
      return next;
    });
  }, []);

  const [nightsLayout, setNightsLayout] = useState<NightsLayout>(readNightsLayout);
  const changeNightsLayout = useCallback((next: NightsLayout) => {
    setNightsLayout(next);
    try { setUiSetting(NIGHTS_LAYOUT_KEY, next); } catch { /* per-viewer convenience only */ }
  }, []);

  const [size, setSize] = useState<TileSize>(readSize);
  const changeSize = useCallback((next: TileSize) => {
    setSize(next);
    try { setUiSetting(SIZE_KEY, String(next)); } catch { /* per-viewer convenience only */ }
  }, []);

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['object-media', objectId] });
    // The nights beside the pictures, and the banner's Processed count.
    void queryClient.invalidateQueries({ queryKey: ['object-media-night-groups', objectId] });
  }, [queryClient, objectId]);

  // ── Viewer ────────────────────────────────────────────────────────────────
  const viewerItems = useMemo(() => items.filter(opensInViewer), [items]);
  const galleryItems = useMemo<GalleryItem[]>(() => viewerItems.flatMap((i): GalleryItem[] => {
    if (i.kind === 'processed' && i.processed) return [{ kind: 'processed', img: i.processed }];
    if (i.file) return [{ kind: 'file', file: i.file }];
    return [];
  }), [viewerItems]);

  // The Gallery viewer handles ordinary pictures; the old GalleryModal stays
  // for FITS, which the image viewer cannot render. `previewUrl` falls back to
  // the original for older media payloads that did not carry the 2048px tier.
  // The arrows stay within the kind of picture that was opened: a finished image never pages into the telescope's
  // own JPEGs, and a telescope JPEG never pages into the finished ones.
  const [viewerProcessed, setViewerProcessed] = useState(false);
  const imageViewerItems = useMemo(
    () => viewerItems.filter(i => i.isImage && !i.isFits && (i.kind === 'processed') === viewerProcessed),
    [viewerItems, viewerProcessed],
  );
  const imageViewerImages = useMemo<LibraryImage[]>(() => imageViewerItems.map(i => ({
    name: i.name,
    path: i.path,
    date: i.date ?? 'unknown',
    objectId: i.objectId,
    objectName,
    objectType: null,
    distanceLy: null,
    downloadUrl: i.downloadUrl,
    thumbUrl: i.thumbUrl ?? getLibraryFileThumbnailUrl(i.path, 160, 160),
    previewUrl: i.previewUrl ?? i.downloadUrl,
    isFavorite: i.isFavorite,
    isProcessed: i.kind === 'processed',
    isEdited: i.hasHistory,
    hasHistory: i.hasHistory,
    recordId: i.recordId ?? null,
  })), [imageViewerItems, objectName]);
  const fitsViewerItems = useMemo<GalleryItem[]>(() => viewerItems.flatMap((i): GalleryItem[] => {
    if (!i.isFits) return [];
    if (i.kind === 'processed' && i.processed) return [{ kind: 'processed', img: i.processed }];
    if (i.file) return [{ kind: 'file', file: i.file }];
    return [];
  }), [viewerItems]);

  const [imageViewerIndex, setImageViewerIndex] = useState<number | null>(null);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  const openItem = useCallback((item: MediaItem) => {
    if (item.isImage && !item.isFits) {
      const processed = item.kind === 'processed';
      const scoped = viewerItems.filter(i => i.isImage && !i.isFits && (i.kind === 'processed') === processed);
      const imageIdx = scoped.findIndex(i => i.id === item.id);
      if (imageIdx >= 0) {
        setViewerProcessed(processed);
        setImageViewerIndex(imageIdx);
        return;
      }
    }
    const fitsIdx = viewerItems.filter(i => i.isFits).findIndex(i => i.id === item.id);
    if (fitsIdx >= 0) setViewerIndex(fitsIdx);
  }, [viewerItems]);

  const [follow, setFollow] = useState<{ recordId: string } | { path: string } | null>(null);
  const closeViewer = useCallback(() => {
    setImageViewerIndex(null);
    setViewerIndex(null);
    setFollow(null);
    // A delete or cover change in the viewer must show up behind it.
    refresh();
  }, [refresh]);

  // Marking moves a picture between the telescope and processed sets, and a viewer pages through one of them. So the
  // viewer that asked follows the picture: once the refetched list has it, it reopens there.
  const [viewerKey, setViewerKey] = useState(0);
  const followed = follow
    ? viewerItems.find(i => ('recordId' in follow
      ? i.kind === 'processed' && i.recordId === follow.recordId
      : i.kind === 'telescope' && i.path === follow.path))
    : undefined;
  if (followed) {
    setFollow(null);
    setViewerKey(k => k + 1);
    if (imageViewerIndex !== null) {
      const processed = followed.kind === 'processed';
      setViewerProcessed(processed);
      setImageViewerIndex(viewerItems
        .filter(i => i.isImage && !i.isFits && (i.kind === 'processed') === processed).indexOf(followed));
    } else if (viewerIndex !== null) {
      setViewerIndex(viewerItems.filter(i => i.isFits).indexOf(followed));
    }
  }

  const [editRequest, setEditRequest] = useState<ObjectEditRequest | null>(null);
  const openEditor = useCallback((
    url: string, name: string, sourceKind: 'telescope' | 'processed', overwriteTarget?: Parameters<typeof editRequestFor>[5],
  ) => {
    const filedUnder = viewerItems.find(i => i.downloadUrl === url);
    setEditRequest(editRequestFor(galleryItems, objectId, url, name, sourceKind, overwriteTarget, filedUnder));
  }, [galleryItems, viewerItems, objectId]);

  const [markError, setMarkError] = useState<string | null>(null);
  const [settingCoverId, setSettingCoverId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const setCover = useCallback(async (img: ProcessedImage) => {
    if (settingCoverId) return;
    setSettingCoverId(img.id);
    try {
      await setGalleryImage(objectId, img.path);
      void queryClient.invalidateQueries({ queryKey: ['gallery-image', objectId] });
      void queryClient.invalidateQueries({ queryKey: ['library-objects'] });
    } catch (err) {
      setMarkError(err instanceof Error ? err.message : String(err));
    } finally { setSettingCoverId(null); }
  }, [objectId, settingCoverId, queryClient]);

  const deleteProcessed = useCallback(async (id: string) => {
    if (deletingId) return;
    setDeletingId(id);
    try {
      const owner = items.find(i => i.recordId === id)?.objectId ?? objectId;
      await deleteObjectProcessedImage(owner, id);
      void queryClient.invalidateQueries({ queryKey: ['processed-images-all', owner] });
      void queryClient.invalidateQueries({ queryKey: ['all-library-images'] });
      setViewerIndex(null);
      refresh();
    } catch (err) {
      setMarkError(err instanceof Error ? err.message : String(err));
    } finally { setDeletingId(null); }
  }, [deletingId, items, objectId, queryClient, refresh]);

  // ── Favorites ─────────────────────────────────────────────────────────────
  const favorite = useMutation({
    mutationFn: (item: MediaItem) => toggleImageFavorite(item.path, !item.isFavorite),
    onSuccess: () => {
      refresh();
      void queryClient.invalidateQueries({ queryKey: ['image-favorites'] });
      void queryClient.invalidateQueries({ queryKey: ['all-library-images'] });
    },
  });
  const onToggleFavorite = useCallback((item: MediaItem) => favorite.mutate(item), [favorite]);

  // ── Mark a telescope picture as processed (admin) ─────────────────────────
  const [markCandidate, setMarkCandidate] = useState<MediaItem | null>(null);
  const markProcessed = useMutation({
    // The item's own object: a folded variant (mosaic, narrowband) belongs to its variant's id, not the card's.
    mutationFn: (item: MediaItem) => markFileAsProcessed(item.objectId, item.date ?? '', item.path),
    onSuccess: (_data, item) => {
      setMarkError(null);
      refresh();
      void queryClient.invalidateQueries({ queryKey: ['processed-images-all', item.objectId] });
      void queryClient.invalidateQueries({ queryKey: ['all-library-images'] });
    },
    onError: err => setMarkError(err instanceof Error ? err.message : t('objectMedia.tile.markProcessedFailed')),
  });
  const [unmarkCandidate, setUnmarkCandidate] = useState<MediaItem | null>(null);
  const markUnprocessed = useMutation({
    mutationFn: (item: MediaItem) => unmarkProcessedImage(item.objectId, item.date ?? '', item.recordId ?? ''),
    onSuccess: (_data, item) => {
      setMarkError(null);
      refresh();
      void queryClient.invalidateQueries({ queryKey: ['processed-images-all', item.objectId] });
      void queryClient.invalidateQueries({ queryKey: ['all-library-images'] });
    },
    onError: err => setMarkError(err instanceof Error ? err.message : t('objectMedia.tile.markUnprocessedFailed')),
  });
  const askMarkUnprocessed = useCallback((item: MediaItem) => setUnmarkCandidate(item), []);
  const askMarkProcessed = useCallback((item: MediaItem) => setMarkCandidate(item), []);
  const [deleteCandidate, setDeleteCandidate] = useState<MediaItem | null>(null);
  const askDelete = useCallback((item: MediaItem) => setDeleteCandidate(item), []);

  const viewerMarkAction = (path: string) => {
    const item = isAdmin ? viewerItems.find(i => i.path === path) : undefined;
    if (!item) return null;
    if (canMarkAsProcessed(item)) {
      return { undo: false, run: async () => { const { id } = await markProcessed.mutateAsync(item); setFollow({ recordId: id }); } };
    }
    if (canUnmarkAsProcessed(item)) {
      return { undo: true, run: async () => { const moved = await markUnprocessed.mutateAsync(item); setFollow({ path: moved.path }); } };
    }
    return null;
  };

  // ── Upload (admin) ────────────────────────────────────────────────────────
  const offerMarkProcessed = useOfferMarkProcessed();
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [dragging, setDragging] = useState(false);
  const accepted = useMemo(() => new Set(PROCESSED_UPLOAD_EXTENSIONS.map(e => e.toLowerCase())), []);

  const upload = useCallback(async (file: File) => {
    if (uploading) return;
    const ext = `.${file.name.split('.').pop()?.toLowerCase() ?? ''}`;
    if (!accepted.has(ext)) {
      setUploadError(t('objectDetail.processedUploader.unsupportedFormat', { ext }));
      return;
    }
    setUploadError('');
    setUploading(true);
    try {
      await uploadObjectProcessedImage(objectId, file);
      offerMarkProcessed(objectId);
      refresh();
      void queryClient.invalidateQueries({ queryKey: ['processed-images-all', objectId] });
      void queryClient.invalidateQueries({ queryKey: ['all-library-images'] });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : t('objectDetail.processedUploader.uploadFailed'));
    } finally {
      setUploading(false);
    }
  }, [accepted, objectId, offerMarkProcessed, queryClient, refresh, t, uploading]);

  // ── First page of the flat grid ───────────────────────────────────────────
  // The All tab without groups is one long wall, and everything under it (nights, integration, About) was pages of
  // scrolling away on a phone. It opens with a few rows; a button adds more. A grouping is already short lists.
  const phone = useMediaQuery('(max-width: 639px)');
  const flat = state.tab === 'all' && state.group === 'none';
  const [added, setAdded] = useState(0);
  const pictureLimit = flat ? (phone ? FIRST_PICTURES.phone : FIRST_PICTURES.wide) + added : undefined;
  const showMore = useCallback(() => setAdded(n => n + MORE_PICTURES), []);
  const foldPanels = state.tab === 'all' && media.activeFilterCount === 0
    && items.some(i => (i.isImage || i.isFits) && !isTelescopeFits(i) && !isMosaicPanelStack(i));

  // ── Infinite scroll ───────────────────────────────────────────────────────
  const sentinel = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = media;
  // While pictures already here wait behind the button, the end of the page is not a sign that more are wanted.
  const heldBack = pictureLimit !== undefined
    && items.filter(i => !isTelescopeFits(i) && !(foldPanels && isMosaicPanelStack(i))).length > pictureLimit + FEATURED_MAX;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasNextPage || heldBack || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting) && !isFetchingNextPage) void fetchNextPage();
    }, { rootMargin: '800px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasNextPage, heldBack, isFetchingNextPage, fetchNextPage, items.length]);

  // ── Grouping ──────────────────────────────────────────────────────────────
  // An unfiltered All tab leads with the finished pictures, large, however the rest is grouped. Pictures come before
  // FITS results, so a stretched data file never takes the lead tile from a finished image. The groups below leave
  // the featured ones out.
  const showFeatured = state.tab === 'all' && media.activeFilterCount === 0;
  const featured = useMemo(() => {
    if (!showFeatured) return [];
    const processed = items.filter(i => isFinishedPicture(i) && (i.isImage || i.isFits));
    return [...processed.filter(i => !i.isFits), ...processed.filter(i => i.isFits)].slice(0, FEATURED_MAX);
  }, [items, showFeatured]);
  // The campaign beside the pictures: only on the plain All tab, where there is a night story to tell.
  const aside = mediaAside({
    tab: state.tab, filtered: media.activeFilterCount > 0,
    hasNights: timelineNights.some(g => g.date), hasIntegration: !!integration,
  });
  const byGroup = useMemo(() => {
    const featuredIds = new Set(featured.map(i => i.id));
    const m = new Map<string, MediaItem[]>();
    for (const i of items) {
      if (featuredIds.has(i.id)) continue;
      const list = m.get(i.groupKey);
      if (list) list.push(i); else m.set(i.groupKey, [i]);
    }
    return m;
  }, [items, featured]);
  const visibleGroups = groups.filter(g => byGroup.has(g.key));
  // How many files a group lists. The loaded items say it exactly, except for the group the next page continues,
  // where the server's count stands in.
  const lastLoadedKey = media.items[media.items.length - 1]?.groupKey;
  const filesIn = (g: (typeof groups)[number]) => (media.hasNextPage && g.key === lastLoadedKey
    ? g.count - g.subCount - featured.filter(i => i.groupKey === g.key).length
    : (byGroup.get(g.key) ?? []).filter(i => i.kind !== 'sub' && i.kind !== 'project').length);
  // Everything under the divider, for a view with no group headings to carry the numbers.
  const filesBelow = media.counts ? media.counts.all - media.counts.sub - media.counts.project - featured.length : 0;

  // A tab change never moves the page, however short the new tab is.
  const { panel, holdStyle, hold } = useHoldScrollOnSwitch();
  const { update: updateMedia, state: mediaState } = media;
  const updateView = useCallback((patch: Parameters<typeof updateMedia>[0]) => {
    if (patch.tab !== undefined && patch.tab !== mediaState.tab) hold();
    updateMedia(patch);
  }, [updateMedia, mediaState.tab, hold]);

  const showAllSubs = useCallback((date: string) => updateView({ tab: 'sub', night: date }), [updateView]);

  const nothingAtAll = !media.isLoading && (tabCounts?.all ?? 0) === 0 && media.activeFilterCount === 0 && state.tab === 'all';
  // The Subframes tab opens on a list of nights; a night's frames are one click in, with a way back.
  const subEmpty = !media.isLoading && state.tab === 'sub' && (media.counts?.sub ?? 0) === 0;
  // With a single night there is nothing to choose between, so it opens straight to its frames.
  const nightsWithSubs = groups.filter(g => g.subCount > 0);
  // Once a night is picked the response holds only that night's group, so stepping between nights reads the
  // tab's night facet, which ignores the night filter (newest first, as the index lists them).
  const subNights = useMemo(
    () => {
      if (state.tab !== 'sub') return [];
      const newestFirst = (media.facets?.nights ?? []).map(n => n.date);
      // The stepper counts nights the way the index lists them.
      return state.sort === 'oldest' ? [...newestFirst].reverse() : newestFirst;
    },
    [state.tab, state.sort, media.facets],
  );
  // One night of sub-frames is a page of its own: the heading and the stepper say which night, so the
  // night chip would only repeat it.
  const singleSubNight = state.tab === 'sub' && !!state.night;
  const chipCount = media.activeFilterCount - (singleSubNight ? 1 : 0);
  // One night needs no index: its frames are the answer. More than one night gets the index first, which is
  // also the review queue, because each row says how much of it is left to decide.
  const showNightOverview = state.tab === 'sub' && !state.night && state.group === 'night' && nightsWithSubs.length > 1;
  const overviewNights = showNightOverview ? nightsWithSubs : [];
  // The night index is the content of the Subframes tab, so an empty flat list underneath it is not
  // "nothing matched": the nights it lists are the match.
  const noMatch = !media.isLoading && items.length === 0 && !nothingAtAll && !subEmpty && !showNightOverview && state.tab !== 'project';
  const muted = 'text-slate-500';

  const showGroups = !showNightOverview && state.tab !== 'nights' && state.tab !== 'project';
  const nightsHeader = groups.length > 1 || singleSubNight;
  // A rule and a label say where the finished pictures end and the rest begins, whatever the rest is grouped by.
  const showDivider = showGroups && showFeatured && featured.length > 0 && visibleGroups.length > 0;
  const showByNight = showDivider && state.group === 'night';
  // Said once above the nights when every night's integration comes from the stacks, so a row leaves the words out.
  const nightFigures = visibleGroups.filter(g => g.integrationSec);
  const integrationFromStacks = showByNight && nightFigures.length > 0 && nightFigures.every(g => g.integrationSource === 'stacks');
  // Runs of one-row nights, and each night that needs the whole line on its own.
  const nightRuns: { compact: boolean; groups: typeof visibleGroups }[] = [];
  if (showGroups) {
    for (const g of visibleGroups) {
      const compact = !singleSubNight && isCompactNight(byGroup.get(g.key) ?? [], g, state.tab === 'nights' ? 'all' : state.tab, state.group, nightsHeader);
      const last = nightRuns[nightRuns.length - 1];
      if (compact && last?.compact) last.groups.push(g);
      else nightRuns.push({ compact, groups: [g] });
    }
  }
  // The slider only resizes a picture grid, so it is offered while some group on screen draws one.
  const tileSizeApplies = showGroups && visibleGroups.some(g =>
    groupUsesTileSize(byGroup.get(g.key) ?? [], g, state.tab === 'nights' ? 'all' : state.tab, state.group, nightsHeader));
  const renderGroup = (g: (typeof visibleGroups)[number]) => (
    <MediaGroupSection
      key={g.key}
      showIntegration={!disc}
      group={g}
      items={byGroup.get(g.key) ?? []}
      fileCount={filesIn(g)}
      groupBy={state.group}
      tab={state.tab === 'nights' ? 'all' : state.tab}
      size={size}
      showHeader={nightsHeader}
      onOpen={openItem}
      onToggleFavorite={onToggleFavorite}
      onMarkProcessed={isAdmin ? askMarkProcessed : undefined}
      onMarkUnprocessed={isAdmin ? askMarkUnprocessed : undefined}
      onDelete={isAdmin ? askDelete : undefined}
      fitsHidden={hideFits}
      onToggleFits={toggleHideFits}
      foldPanels={foldPanels}
      pictureLimit={pictureLimit}
      onShowMore={showMore}
      onShowAllSubs={showAllSubs}
      list={{
        objectId, objectName, isAdmin, onFramesDeleted: refresh,
        onExportNight: onStackingExport ? date => onStackingExport([date]) : undefined,
        onStackNight: onStack ? date => onStack([date]) : undefined,
        reviewNight, onReviewStarted,
      }}
      isAdmin={isAdmin}
      // One night of sub-frames: the way back and the arrows to the next night sit in its heading.
      headerLead={singleSubNight && state.night && subNights.length > 1 ? (
        <NightStepper
          nights={subNights}
          current={state.night}
          onGo={date => updateView({ night: date ?? '' })}
        />
      ) : undefined}
    />
  );

  return (
    <SolarObjectContext.Provider value={solar}>
    <section
      aria-label={t('objectMedia.heading', { name: objectName })}
      className="space-y-4"
      onDragOver={isAdmin ? e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true); } } : undefined}
      onDragLeave={isAdmin ? e => { if (e.currentTarget === e.target) setDragging(false); } : undefined}
      onDrop={isAdmin ? e => {
        e.preventDefault();
        setDragging(false);
        const f = e.dataTransfer.files[0];
        if (f) void upload(f);
      } : undefined}
    >
      <MediaTabs
        state={state}
        update={updateView}
        counts={tabCounts}
        isAdmin={isAdmin}
        solar={solar}
        // The Sun, Moon and planets have the tab only once they hold sub-frames; the banner's menu still syncs them.
        canSyncSubframes={!!onSyncSubframes && !disc}
        // Projects are zip archives with their own drop zone, and Subframes is the review, whose controls are its own:
        // View and Filters do nothing there, so they are not offered.
        trailing={state.tab !== 'project' && state.tab !== 'sub' ? (
          <MediaToolbar
            state={state}
            update={updateView}
            clearFilters={media.clearFilters}
            activeFilterCount={chipCount}
            counts={media.counts}
            facets={media.facets}
            size={size}
            onSizeChange={changeSize}
            tileSizeApplies={tileSizeApplies}
            onUpload={isAdmin ? () => fileInput.current?.click() : null}
            nightsLayout={nightsLayout}
            onNightsLayoutChange={changeNightsLayout}
          />
        ) : undefined}
      />
      <div ref={panel} style={holdStyle} className={`rounded-2xl border p-3 sm:p-4 ${
        dragging
          ? isDark ? 'border-accent-500/60 bg-accent-500/10' : 'border-accent-400 bg-accent-50'
          : isDark ? 'border-slate-800 bg-slate-900/40' : 'border-slate-200 bg-white/60'
      }`}>
        {chipCount > 0 && (
          <div className="mb-3 space-y-3">
            <MediaFilterChips state={state} update={updateView} clearFilters={media.clearFilters} facets={media.facets} hideNight={singleSubNight} />
          </div>
        )}

        <input
          ref={fileInput}
          type="file"
          accept={PROCESSED_UPLOAD_EXTENSIONS.join(',')}
          className="hidden"
          onChange={e => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }}
        />

        {(uploading || uploadError) && (
          <p className={`mt-3 flex items-center gap-2 text-sm ${uploadError ? 'text-red-500' : muted}`} role={uploadError ? 'alert' : 'status'}>
            {uploadError
              ? <AlertTriangle className="h-4 w-4 shrink-0" />
              : <Loader2 className="h-4 w-4 shrink-0 animate-spin" />}
            {uploadError || t('objectDetail.processedUploader.uploading')}
          </p>
        )}

        <div className={`${chipCount > 0 || uploading || uploadError ? 'mt-4' : ''} transition-opacity ${media.isPlaceholder ? 'opacity-60' : ''} ${aside.show ? 'xl:grid xl:grid-cols-[minmax(0,1fr)_17rem] xl:items-start xl:gap-5' : ''}`}>
        <div className="min-w-0">
          {media.isLoading && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6" aria-busy="true" aria-label={t('objectMedia.loading')}>
              {Array.from({ length: 12 }, (_, i) => (
                <div key={i} className={`aspect-square animate-pulse rounded-xl ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} />
              ))}
            </div>
          )}

          {media.isError && !media.isLoading && (
            <div className="flex flex-col items-center gap-3 py-12 text-center">
              <AlertTriangle className={`h-8 w-8 ${isDark ? 'text-slate-600' : 'text-slate-300'}`} />
              <p className={`text-sm ${muted}`}>{t('objectMedia.error')}</p>
              <button
                type="button"
                onClick={() => void media.refetch()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {t('objectMedia.retry')}
              </button>
            </div>
          )}

          {nothingAtAll && !media.isError && (
            <div className="flex flex-col items-center gap-3 py-14 text-center">
              <ImagePlus className={`h-9 w-9 ${isDark ? 'text-slate-600' : 'text-slate-300'}`} />
              <p className={`text-base font-semibold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{t('objectMedia.empty.title')}</p>
              <p className={`max-w-sm text-sm ${muted}`}>{t('objectMedia.empty.hint')}</p>
              {onAddObservation && (
                <Button variant="quiet" type="button" onClick={onAddObservation}>
                  <Calendar className="h-4 w-4" />
                  {t('objectMedia.empty.add')}
                </Button>
              )}
            </div>
          )}


          {noMatch && !media.isError && (
            <div className="flex flex-col items-center gap-3 py-12 text-center">
              <p className={`text-sm ${muted}`}>{t('objectMedia.noMatch')}</p>
              <button
                type="button"
                onClick={media.clearFilters}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
                  isDark ? 'border-slate-700 text-slate-200 hover:bg-slate-800' : 'border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {t('objectMedia.filters.clear')}
              </button>
            </div>
          )}

          <FeaturedProcessed
            items={featured}
            total={media.counts?.processed ?? featured.length}
            onOpen={openItem}
            onToggleFavorite={onToggleFavorite}
            onMarkUnprocessed={isAdmin ? askMarkUnprocessed : undefined}
            onDelete={isAdmin ? askDelete : undefined}
            onShowAll={() => updateView({ tab: 'processed' })}
          />

          {subEmpty && (
            // The empty state does the thing it used to describe: one button to the sync, and what the frames
            // bring once they are here.
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <p className={`text-sm font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{t('objectMedia.subNights.empty')}</p>
              {onSyncSubframes ? (
                <Button variant="quiet" type="button" onClick={onSyncSubframes}>
                  <RefreshCw className="h-4 w-4" />
                  {syncTelescopeName
                    ? t('objectMedia.subNights.syncFrom', { name: syncTelescopeName })
                    : t('objectMedia.subNights.sync')}
                </Button>
              ) : (
                <p className={`max-w-md text-xs ${muted}`}>{t('objectMedia.subNights.emptyNoSync')}</p>
              )}
              <ul className={`mt-1 space-y-1 text-xs ${muted}`}>
                <li>{t('objectMedia.subNights.why1')}</li>
                <li>{t('objectMedia.subNights.why2')}</li>
                <li>{t('objectMedia.subNights.why3')}</li>
              </ul>
            </div>
          )}

          {showNightOverview && (
            <SubframeNights
              objectId={objectId}
              nights={overviewNights}
              isAdmin={isAdmin}
              onOpen={date => updateView({ night: date })}
              oldestFirst={state.sort === 'oldest'}
              onOldestFirstChange={oldest => updateView({ sort: oldest ? 'oldest' : 'newest' })}
            />
          )}

          {state.tab === 'nights' && (
            <NightsList objectId={objectId} observations={groups.filter(g => g.date)} items={items} solar={solar} layout={nightsLayout} showIntegration={!disc} />
          )}

          {state.tab === 'project' && (
            <ObjectProjectArchivesSection objectId={objectId} isAdmin={isAdmin} bare alwaysOpen />
          )}

          {/* The finished pictures above and the nights below are two sections; a label and a rule say where one ends. */}
          {showDivider && (
            <div className={`mb-1 mt-6 flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t pt-5 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
              <h3 className={`text-xs font-medium ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                {showByNight ? `${t('objectMedia.byNight')} · ${groups.filter(g => g.date).length}` : [t((media.counts?.video ?? 0) > 0 ? 'objectMedia.otherImagesAndVideos' : 'objectMedia.otherImages'), filesBelow > 0 ? filesBelow : null].filter(Boolean).join(' · ')}
              </h3>
              {showByNight && integrationFromStacks && (
                <span className={`text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{t('objectMedia.byNightFromStacks')}</span>
              )}
            </div>
          )}

          {/* One-row nights flow down two columns in a wide column; a full night takes the whole line between them. */}
          <div className="@container">
            {nightRuns.map(run => run.compact ? (
              <div
                key={run.groups[0].key}
                // The rule between the columns uses the row dividers' colors, from the palette variables so Night mode dims it too.
                className={`@[56rem]:columns-2 @[56rem]:gap-x-8 @[56rem]:[column-rule-width:1px] @[56rem]:[column-rule-style:solid] ${
                  isDark ? '@[56rem]:[column-rule-color:color-mix(in_oklab,var(--color-slate-800)_70%,transparent)]' : '@[56rem]:[column-rule-color:var(--color-slate-200)]'
                }`}
              >{run.groups.map(renderGroup)}</div>
            ) : run.groups.map(renderGroup))}
          </div>

          {hasNextPage && !heldBack && !showNightOverview && state.tab !== 'nights' && state.tab !== 'project' && (
            <div ref={sentinel} className="flex justify-center py-4">
              <button
                type="button"
                onClick={() => void fetchNextPage()}
                disabled={isFetchingNextPage}
                className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
                  isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {isFetchingNextPage && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {isFetchingNextPage ? t('objectMedia.loadingMore') : t('objectMedia.loadMore')}
              </button>
            </div>
          )}
        </div>

        {aside.show && (
          <ObjectNightTimeline
            objectId={objectId}
            nights={timelineNights}
            isAdmin={isAdmin}
            fallbackIntegrationSec={fallbackIntegrationSec}
            onShowNights={() => updateView({ tab: 'nights' })}
            onSetGoal={onSetGoal}
            integration={integration}
            nightList={aside.nightList}
            solar={solar}
            showIntegration={!disc}
          />
        )}
        </div>

        {trashCount > 0 && onOpenTrash && (
          <div className="mt-2 text-center">
            <button
              type="button"
              onClick={onOpenTrash}
              className="rounded-lg text-xs font-medium text-slate-500 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
            >
              {t('objectMedia.deletedItems', { count: trashCount })}
            </button>
          </div>
        )}
      </div>

      {/* No column (an object with no dated night): the card goes under the content. */}
      {!aside.show && aside.card && integration}

      {markError && (
        <p role="alert" className="text-sm text-red-400">{markError}</p>
      )}
      {markCandidate && (
        <ConfirmModal
          title={t('objectMedia.tile.markProcessedTitle')}
          message={t('objectMedia.tile.markProcessedMessage')}
          confirmLabel={t('objectMedia.tile.markProcessed')}
          onCancel={() => setMarkCandidate(null)}
          onConfirm={() => { markProcessed.mutate(markCandidate); setMarkCandidate(null); }}
        />
      )}

      {unmarkCandidate && (
        <ConfirmModal
          title={t('objectMedia.tile.markUnprocessedTitle')}
          message={t('objectMedia.tile.markUnprocessedMessage')}
          confirmLabel={t('objectMedia.tile.markUnprocessed')}
          onCancel={() => setUnmarkCandidate(null)}
          onConfirm={() => { markUnprocessed.mutate(unmarkCandidate); setUnmarkCandidate(null); }}
        />
      )}

      {deleteCandidate && (
        <ConfirmModal
          title={t('objectMedia.tile.deleteTitle')}
          message={t('objectMedia.tile.deleteMessage', { name: deleteCandidate.name })}
          confirmLabel={t('objectMedia.tile.delete')}
          pending={deletingId !== null}
          onCancel={() => setDeleteCandidate(null)}
          onConfirm={async () => {
            if (deleteCandidate.recordId) await deleteProcessed(deleteCandidate.recordId);
            setDeleteCandidate(null);
          }}
        />
      )}


      {imageViewerIndex !== null && imageViewerImages.length > 0 && (
        <ImageViewer
          // The two viewers are siblings, so their keys must differ: with the same one React cannot remove either.
          key={`image-${viewerKey}`}
          markActionFor={img => viewerMarkAction(img.path)}
          // The same choice the Classic page's star gives: a processed picture the browser can show becomes the object's picture.
          setAsGalleryFor={img => {
            const processed = imageViewerItems.find(i => i.path === img.path)?.processed;
            return processed && isRenderableProcessed(processed.originalName) ? () => void setCover(processed) : null;
          }}
          settingGallery={!!settingCoverId}
          images={imageViewerImages}
          initialIndex={imageViewerIndex}
          isAdmin={isAdmin}
          onClose={closeViewer}
          onToggleFavorite={img => {
            const item = imageViewerItems.find(i => i.path === img.path);
            if (item) onToggleFavorite(item);
          }}
          onEditImage={img => {
            const item = imageViewerItems.find(i => i.path === img.path);
            if (!item) return;
            const sourceKind = item.kind === 'processed' ? 'processed' : 'telescope';
            const overwriteTarget = item.kind === 'processed' && item.processed
              ? { kind: 'processed' as const, id: item.processed.id }
              : item.kind !== 'processed' && /\.jpe?g$/i.test(item.name) && item.date
                ? { kind: 'telescope' as const, path: item.path }
                : undefined;
            openEditor(img.downloadUrl, img.name, sourceKind, overwriteTarget);
          }}
          onDeleteImage={async img => {
            const item = imageViewerItems.find(i => i.path === img.path);
            if (!item) return;
            if (item.kind === 'processed' && item.processed) {
              await deleteProcessed(item.processed.id);
            } else {
              await deleteLibraryFile(item.path, { deleteLinked: isLinkedPath(item.path) });
              void queryClient.invalidateQueries({ queryKey: ['all-library-images'] });
              refresh();
            }
          }}
        />
      )}

      <GalleryModal
        key={`fits-${viewerKey}`}
        markActionFor={viewerMarkAction}
        isOpen={viewerIndex !== null}
        items={fitsViewerItems}
        defaultIndex={viewerIndex ?? 0}
        objectId={objectId}
        date=""
        isAdmin={isAdmin}
        objectName={objectName}
        onClose={closeViewer}
        onEditImage={openEditor}
        onSetAsGallery={setCover}
        onDeleteProcessed={deleteProcessed}
        settingGalleryId={settingCoverId}
        deletingProcessedId={deletingId}
      />

      {/* A save replaces the picture in place, so the viewer stays open and refetches rather than dropping the user
          back to the grid to find it again. */}
      <ObjectImageEditor request={editRequest} onClose={() => setEditRequest(null)} onSaved={refresh} />
    </section>
    </SolarObjectContext.Provider>
  );
}
