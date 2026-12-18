import { useParams, Link, useNavigate, useSearchParams } from 'react-router-dom';
import { isDiscTarget, isSunObject } from '../lib/solarObject';
import { SolarObjectContext, useSunWording } from '../components/objectMedia/solarObjectContext';
import { useQuery, useQueryClient, useMutation, useMutationState } from '@tanstack/react-query';
import { isImageFavoriteVars, type ImageFavoriteVars } from '../lib/favoriteMutations';
import { Tip } from '../components/ui/Tip';
import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ChevronRight, X, Loader2, Columns } from 'lucide-react';
import { getObservationDetail, getNightScopeLog, getObjectInfo } from '../lib/api/observations';
import {
  setSessionImage as apiSetSessionImage,
  getProcessedImages,
  markFileAsProcessed,
  unmarkProcessedImage,
  deleteProcessedImage as apiDeleteProcessedImage,
  setGalleryImage,
  getImageFavorites,
  toggleImageFavorite,
} from '../lib/api/library';
import { getSettings } from '../lib/api/settings';
import { getTelescopeStatus, listTelescopes } from '../lib/api/telescopes';
import { listGear } from '../lib/api/gear';
import { nightGearParts } from '../lib/opticalGear';
import { getNote } from '../lib/api/notes';
import { formatObjectTitle } from '../lib/dsoSearch';
import { formatObservationDate, parseRaHours, parseDecDegrees } from '../lib/observationDisplay';
import { formatDate, formatClock } from '../lib/formatLocale';
import { previewSrcFor, thumbSrcFor, isPoorHeroCandidate, pickStackedHero } from '../lib/sessionImageSrc';
import { isRenderableProcessed, isFitsProcessed } from '../lib/processedFormats';
import { MoveObservationModal } from '../components/MoveObservationModal';
import { UploadProcessedModal } from '../components/UploadProcessedModal';
import { DeleteSessionModal } from '../components/DeleteSessionModal';
import { GalleryModal, type GalleryItem } from '../components/GalleryModal';
import { FitsHeaderModal } from '../components/FitsHeaderModal';
import { SessionNotesModal } from '../components/SessionNotesModal';
import { ImageEditorModal, type OverwriteTarget } from '../components/ImageEditorModal';
import { ImageCompareModal, type CompareFile } from '../components/ImageCompareModal';
import { ConfirmModal } from '../components/ConfirmModal';
import { useSyncSubframes } from '../contexts/SyncSubframesContext';
import { SessionHero, type HeroBadge, type HeroMedia } from '../components/observationDetail/SessionHero';
import { buildCaptureMetrics, exposureSeconds } from '../lib/captureMetrics';
import { NightReviewBar } from '../components/observationDetail/NightReviewBar';
import { NightFacts } from '../components/observationDetail/NightFacts';
import { ScopeLogPanel } from '../components/observationDetail/ScopeLogPanel';
import { CaptureLogPanel } from '../components/observationDetail/CaptureLogPanel';
import { getNightCaptureLog } from '../lib/api/captureLog';
import { MaintenanceDialog } from '../components/rigTrends/MaintenanceForm';
import { StackingExportModal } from '../components/StackingExportModal';
import { StackModal } from '../components/stacking/StackModal';
import { ObjectProjects } from '../components/projects/ObjectProjects';
import { StackProgress } from '../components/stacking/StackProgress';
import { ObjectPanel } from '../components/observationDetail/ObjectPanel';
import { ConditionsPanel } from '../components/observationDetail/ConditionsPanel';
import { cloudVerdict } from '../lib/cloudVerdict';
import { SessionNightPanel } from '../components/observationDetail/SessionNightPanel';
import { NightLogbook } from '../components/logbook/NightLogbook';
import { useNightJournal } from '../hooks/useNightJournal';
import { entriesFor } from '../lib/logbook';
import { SitePanel } from '../components/observationDetail/SitePanel';
import { ObservationTabs, type ObservationTab } from '../components/observationDetail/ObservationTabs';
import { VideoPanel } from '../components/observationDetail/VideoPanel';
import { SessionFileControls, SessionFileGrid } from '../components/observationDetail/SessionFileGrid';
import { SubframesPanel } from '../components/observationDetail/SubframesPanel';
import { ProcessedImagesGrid } from '../components/observationDetail/ProcessedImagesGrid';
import { useTheme } from '../hooks/useTheme';
import { useHoldScrollOnSwitch } from '../hooks/useHoldScrollOnSwitch';
import { useAuth } from '../contexts/AuthContext';
import type { SessionFile, ProcessedImage } from '../types';
import type { CompareItem } from '../components/observationDetail/types';
import { invalidatePictureQueries } from '../lib/pictureQueries';
import { setUiSetting } from '../lib/uiSettings';

/** A capture timestamp ("20260330-201431", else anything `Date` reads) as a
 *  Date, or null when it is neither. */
function parseCaptureTime(timestamp: string): Date | null {
  const m = timestamp.match(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})?/);
  const d = m
    ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0))
    : new Date(timestamp);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** `YYYYMMDD-HHMMSS` (what the telescope writes) or an ISO timestamp, as a time of day. */
function captureClock(timestamp: string): string {
  try {
    const m = timestamp.match(/^\d{8}-(\d{2})(\d{2})/);
    // A telescope's own stamp is a wall clock time: built as a local date, so it is shown as written.
    if (m) return formatClock(new Date(2000, 0, 1, Number(m[1]), Number(m[2])));
    return formatClock(new Date(timestamp));
  } catch {
    return timestamp;
  }
}

/**
 * An observation, laid out as: the picture and what it cost, then what the
 * object is, what the sky was doing and where you stood, then the files.
 *
 * The reading half of the page is always visible; only the file grids are
 * behind tabs. That is the reverse of the old arrangement, where the capture
 * settings, the conditions and the location all sat in a Details tab nobody
 * opened while the picture itself was capped at 420px beside a rail of 10px
 * labels.
 */
// Stable across renders (unlike `observation?.files || []`, a fresh array
// literal every time observation is loading) so `files` itself is a safe
// useMemo dependency below without needing its own memo layer.
const EMPTY_FILES: SessionFile[] = [];

/** The Sun is imaged by day, so wording that says "night" for other objects says "day" for it. */
export function ObservationDetail() {
  const { objectId = '' } = useParams<{ objectId: string }>();
  return (
    <SolarObjectContext.Provider value={isSunObject(objectId)}>
      <ObservationDetailPage />
    </SolarObjectContext.Provider>
  );
}

function ObservationDetailPage() {
  const sun = useSunWording();
  const { objectId = '', date = '' } = useParams<{ objectId: string; date: string }>();
  const { t } = useTranslation('observations');
  const { isDark, isNight, isSpace } = useTheme();
  const { isAdmin } = useAuth();
  const queryClient = useQueryClient();
  const { openSync } = useSyncSubframes();

  // Intent only — which live list the open gallery is showing, not a frozen
  // copy of its contents. galleryItems below is derived from the current
  // query data every render, so an open lightbox can't go stale the moment a
  // favorite toggles or the observation refetches while it's open.
  const [gallerySource, setGallerySource] = useState<
    { kind: 'files' } | { kind: 'subframes' } | { kind: 'processed' } | { kind: 'stacks' } | { kind: 'single'; file: SessionFile } | null
  >(null);
  const [galleryIndex, setGalleryIndex] = useState(0);
  const [galleryOpen, setGalleryOpen] = useState(false);
  // Defaults to 'all' so the tab's contents match the count on its badge. A
  // session whose stack is a FITS looked empty under the old image-only default.
  const [viewMode, setViewMode] = useState<'all' | 'fits' | 'image'>('all');
  const [headerFile, setHeaderFile] = useState<SessionFile | null>(null);
  const [galleryPage, setGalleryPage] = useState(0);
  // Reset paging when the file-type filter changes (render-phase, no extra render).
  const [pagedViewMode, setPagedViewMode] = useState(viewMode);
  if (pagedViewMode !== viewMode) {
    setPagedViewMode(viewMode);
    setGalleryPage(0);
  }
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showMoveModal, setShowMoveModal] = useState(false);

  // Session image state
  const [settingSessionImage, setSettingSessionImage] = useState(false);

  // Processed images state
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [pendingUploadFile, setPendingUploadFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [markProcessedError, setMarkProcessedError] = useState<string | null>(null);
  const [draggingPath, setDraggingPath] = useState<string | null>(null);
  const [confirmUnmarkId, setConfirmUnmarkId] = useState<string | null>(null);
  const [confirmMarkProcessedPath, setConfirmMarkProcessedPath] = useState<string | null>(null);
  const [deletingProcessedId, setDeletingProcessedId] = useState<string | null>(null);
  const [confirmDeleteProcessedId, setConfirmDeleteProcessedId] = useState<string | null>(null);
  const [settingGalleryId, setSettingGalleryId] = useState<string | null>(null);

  // Image editor state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorSrc, setEditorSrc] = useState<{
    url: string;
    name: string;
    sourceKind: 'telescope' | 'processed';
    overwriteTarget?: OverwriteTarget;
  } | null>(null);

  // Compare state — key is file.path (telescope) or img.id (processed)
  const [compareMode, setCompareMode] = useState(false);
  const [compareItems, setCompareItems] = useState<[CompareItem | null, CompareItem | null]>([null, null]);
  const [compareModalOpen, setCompareModalOpen] = useState(false);
  const [notesModalOpen, setNotesModalOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  // The Stack dialog: null while closed. Stack again opens it on one earlier stack and its nights.
  const [stackOpen, setStackOpen] = useState<{ nights: string[]; stackId?: string } | null>(null);
  // The rig a maintenance entry is being written for, from its card on the Telescope log tab.
  const [maintenanceRig, setMaintenanceRig] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(() => {
    try { return localStorage.getItem('nebulis.observationDetails') === 'open'; } catch { return false; }
  });
  const toggleDetails = () => {
    setDetailsOpen(open => {
      try { setUiSetting('nebulis.observationDetails', open ? 'closed' : 'open'); } catch { /* not persisted */ }
      return !open;
    });
  };
  // `null` until the user picks a tab; the shown tab is then derived (see
  // `activeTab` below, after the file tallies it depends on).
  // `?tab=logbook` opens the night on its logbook (the object's Nights tab links there).
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [pinnedTab, setPinnedTab] = useState<ObservationTab | null>(searchParams.get('tab') === 'logbook' ? 'logbook' : null);
  const nightJournal = useNightJournal(date);
  const logbookCount = entriesFor(nightJournal.data ?? [], [objectId]).length;

  // Note existence, which switches the hero's Notes action to "edit".
  const { data: existingNote } = useQuery({
    queryKey: ['note', objectId, date],
    queryFn: () => getNote(objectId, date),
    enabled: !!objectId && !!date,
  });

  const openImageEditor = (
    url: string,
    name: string,
    sourceKind: 'telescope' | 'processed',
    overwriteTarget?: OverwriteTarget,
  ) => {
    setEditorSrc({ url, name, sourceKind, overwriteTarget });
    setEditorOpen(true);
  };

  function toggleCompareItem(key: string, file: CompareFile) {
    setCompareItems(prev => {
      if (prev[0]?.key === key) return [null, prev[1]];
      if (prev[1]?.key === key) return [prev[0], null];
      if (!prev[0]) return [{ key, file }, prev[1]];
      if (!prev[1]) return [prev[0], { key, file }];
      return [prev[1], { key, file }];
    });
  }

  function exitCompareMode() {
    setCompareMode(false);
    setCompareItems([null, null]);
    setCompareModalOpen(false);
  }

  const { data: appSettings } = useQuery({ queryKey: ['settings'], queryFn: getSettings, staleTime: Infinity });
  const tempUnit = appSettings?.temperatureUnit ?? 'fahrenheit';

  const { data: observation, isLoading, isError: observationError } = useQuery({
    queryKey: ['observation', objectId, date],
    queryFn: () => getObservationDetail(objectId, date),
    enabled: !!objectId && !!date,
    staleTime: 5 * 60 * 1000,
  });

  const { data: telescopes = [] } = useQuery({
    queryKey: ['telescopes'],
    queryFn: listTelescopes,
  });
  const showTelescopeUI = telescopes.length >= 2;
  const telescopeForObs = observation?.telescopeId
    ? telescopes.find(scope => scope.id === observation.telescopeId) ?? null
    : null;

  // The server already names the resolved location for this session: its tag,
  // else what the capture files recorded, else the default site. Never the
  // currently active site — a past capture must not read as if it were taken
  // wherever the observer happens to be tonight.
  const locationName = observation?.locationLabel ?? null;

  const { data: objectInfo } = useQuery({
    queryKey: ['objectInfo', objectId],
    queryFn: () => getObjectInfo(objectId),
    enabled: !!objectId,
    staleTime: Infinity,
  });

  const { data: processedImages = [] } = useQuery({
    queryKey: ['processedImages', objectId, date],
    queryFn: () => getProcessedImages(objectId, date),
    enabled: !!objectId && !!date,
    staleTime: 30 * 1000,
  });
  // A stack made here is listed with the images: nothing has been done to it yet. Processed holds the finished ones.
  const stacks = useMemo(() => processedImages.filter(img => img.source === 'nebulis-stack'), [processedImages]);
  const finishedImages = useMemo(() => processedImages.filter(img => img.source !== 'nebulis-stack'), [processedImages]);

  const { data: telescopeStatus } = useQuery({
    queryKey: ['telescope-status'],
    queryFn: getTelescopeStatus,
    refetchInterval: 30_000,
    staleTime: 25_000,
  });
  const telescopeOnline = telescopeStatus?.online ?? false;

  const { data: imageFavoritePaths = [] } = useQuery({
    queryKey: ['image-favorites'],
    queryFn: getImageFavorites,
    staleTime: 60 * 1000,
  });

  const imageFavoriteMutation = useMutation({
    mutationKey: ['toggle-image-favorite'],
    mutationFn: ({ imagePath, isFavorite }: { imagePath: string; isFavorite: boolean }) =>
      toggleImageFavorite(imagePath, isFavorite),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['image-favorites'] });
      queryClient.invalidateQueries({ queryKey: ['all-library-images'] });
    },
  });

  // Unifying Lens: derive the favorite set by overlaying in-flight mutations
  // on the server cache. No setQueryData, no rollback — when each mutation
  // settles, its overlay entry disappears and the invalidated query takes over.
  const pendingFavorites = useMutationState<ImageFavoriteVars | null>({
    filters: { mutationKey: ['toggle-image-favorite'], status: 'pending' },
    select: m => (isImageFavoriteVars(m.state.variables) ? m.state.variables : null),
  });
  const imageFavoriteSet = useMemo(() => {
    const set = new Set(imageFavoritePaths);
    for (const p of pendingFavorites) {
      if (!p) continue;
      if (p.isFavorite) set.add(p.imagePath);
      else set.delete(p.imagePath);
    }
    return set;
  }, [imageFavoritePaths, pendingFavorites]);

  const files = observation?.files ?? EMPTY_FILES;
  // Memoized: both are passed down as props to SubframesPanel/SessionFileGrid
  // and read by the galleryItems derivation below — a fresh array reference
  // every render would defeat any memoization those children rely on.
  const subFrames = useMemo(() => files.filter(f => f.fileType === 'sub'), [files]);
  // The night's hardware: the optical configuration's gear, and the filters its sub-frames used.
  const gearList = useQuery({ queryKey: ['gear'], queryFn: listGear, staleTime: 60_000 });
  const nightGear = useMemo(() => {
    const config = telescopeForObs?.opticalConfigs.find(c => c.id === observation?.optics?.configId) ?? null;
    return nightGearParts(telescopeForObs?.id, config, gearList.data ?? [], observation?.optics?.fileCamera ?? null,
      subFrames.map(f => f.filter).filter((x): x is string => !!x));
  }, [telescopeForObs, observation?.optics, gearList.data, subFrames]);
  // With subframes synced, each frame's own timestamp and exposure say when the
  // telescope was actually capturing. Frames closer than a few minutes belong to
  // one run, so a night with a cloud break or a meridian flip shows its gap.
  const captureSpans = useMemo(() => {
    const frames = subFrames
      .map(f => {
        const at = f.timestamp ? parseCaptureTime(f.timestamp) : null;
        return at ? { at, seconds: exposureSeconds(f.exposure ?? '') ?? 0 } : null;
      })
      .filter((f): f is { at: Date; seconds: number } => f !== null)
      .sort((a, b) => a.at.getTime() - b.at.getTime());
    if (frames.length === 0) return null;
    const GAP_MS = 5 * 60_000;
    const spans: { start: Date; end: Date }[] = [];
    for (const f of frames) {
      const endMs = f.at.getTime() + f.seconds * 1000;
      const last = spans[spans.length - 1];
      if (last && f.at.getTime() - last.end.getTime() <= GAP_MS) {
        if (endMs > last.end.getTime()) last.end = new Date(endMs);
      } else {
        spans.push({ start: f.at, end: new Date(endMs) });
      }
    }
    return spans;
  }, [subFrames]);
  const filteredFiles = useMemo(() => files.filter(f => {
    if (f.fileType === 'sub') return false;
    if (viewMode === 'fits') return f.type === 'fits';
    if (viewMode === 'image') return f.type === 'image';
    return f.type === 'fits' || f.type === 'image';
  }), [files, viewMode]);

  // The Images tab badge counts everything that tab can ever show, not what the
  // current All/Image/FITS filter happens to leave visible. Using the filtered
  // length would make the badge change every time the user flips that toggle.
  const imageTabCount = files.filter(
    f => f.fileType !== 'sub' && (f.type === 'image' || f.type === 'fits'),
  ).length;

  // Lunar/planetary video and timelapse captures. Their own tab: a video has no
  // thumbnail to crown or compare, and the gallery lightbox only knows stills.
  const videoFiles = useMemo(() => files.filter(f => f.type === 'video'), [files]);
  // What Control recorded while imaging this object that night. Its routes are an administrator's.
  const { data: nightScopeLog } = useQuery({
    queryKey: ['night-scope-log', objectId, date],
    queryFn: () => getNightScopeLog(objectId, date),
    enabled: isAdmin && !!objectId && !!date,
    staleTime: 60 * 1000,
  });
  const logSessions = nightScopeLog?.sessions ?? [];
  // What an ASIAIR's own logs say about the night. Shown on the same tab; an older server answers 404 and it stays empty.
  const { data: nightCaptureLog } = useQuery({
    queryKey: ['night-capture-log', objectId, date],
    queryFn: () => getNightCaptureLog(objectId, date),
    enabled: !!objectId && !!date,
    staleTime: 60 * 1000,
    retry: false,
  });
  const captureNights = nightCaptureLog?.nights ?? [];
  const logCount = logSessions.length + captureNights.length;

  const stackedImages = files.filter(f => f.fileType === 'stacked' && f.type === 'image');
  const stackedImage = pickStackedHero(stackedImages);
  // Stacked FITS fallback: some sessions have a stacked .fit but no rendered .jpg.
  const stackedFits = files.find(f => f.fileType === 'stacked' && f.type === 'fits');

  // The shown tab: whatever the user pinned, else the first one with something in it (Images, Processed, Sub-frames,
  // Videos), so a night of raw frames only or a lunar timelapse never opens on an empty grid.
  const activeTab: ObservationTab = pinnedTab ?? (
    imageTabCount + stacks.length > 0 ? 'images'
      : finishedImages.length > 0 ? 'processed'
      : subFrames.length > 0 ? 'subframes'
      : videoFiles.length > 0 ? 'videos'
      : logCount > 0 ? 'log'
      : 'images'
  );
  const stackInList = activeTab === 'subframes' && subFrames.length > 0;
  const stackProgress = (inCard: boolean) => objectId && date ? (
    <StackProgress objectId={objectId} objectName={displayName} night={date} inCard={inCard} onStackAgain={run => setStackOpen({ nights: run.nights, stackId: run.specId })} />
  ) : null;

  // Picking a tab never moves the page, the same as on the object page.
  const { panel: tabsSectionRef, holdStyle: tabHold, hold: holdTabPosition } = useHoldScrollOnSwitch(`${objectId}/${date}`);
  const pickTab = useCallback((tab: ObservationTab) => {
    if (tab !== activeTab) holdTabPosition();
    setPinnedTab(tab);
  }, [activeTab, holdTabPosition]);

  // A button elsewhere on the page that opens a tab ("Review frames", the video hero) does bring the tabs into view,
  // once the tab it asked for has rendered.
  const scrollToTabs = useRef(false);
  const openTab = (tab: ObservationTab) => {
    setPinnedTab(tab);
    scrollToTabs.current = true;
  };
  useEffect(() => {
    if (!scrollToTabs.current) return;
    scrollToTabs.current = false;
    tabsSectionRef.current?.scrollIntoView({ block: 'start' });
  });

  // Designated session image (falls back to stacked image, then any image, then stacked FITS)
  const designatedSessionFile = observation?.sessionImage
    ? files.find(f => f.path === observation.sessionImage) ?? null
    : null;
  const designatedProcessedImage = observation?.sessionImage
    ? processedImages.find(img => img.path === observation.sessionImage) ?? null
    : null;
  /**
   * When nothing has been explicitly crowned, the most recent processed image
   * (if any) becomes the primary image automatically — a processed result is
   * almost always what the observer actually wanted shown, and requiring a
   * manual "set as session image" click every time defeats the point of
   * uploading one. Restricted to formats a browser can render inline
   * (jpg/png/tif): an XISF/FITS/PSD/RAW processed upload can't become the hero
   * even automatically, the same rule the upload picker and file grid already
   * enforce (see processedFormats.ts). `processedImages` is already sorted
   * newest-first by the server, so the first renderable match is the most
   * recent one.
   *
   * An explicit crown of any file — raw or processed — always wins over this;
   * see designatedSessionFile/designatedProcessedImage above, which this only
   * applies when both come back null.
   */
  const autoProcessedImage = !observation?.sessionImage
    ? processedImages.find(img => isRenderableProcessed(img.filename)) ?? null
    : null;
  const effectiveProcessedImage = designatedProcessedImage ?? autoProcessedImage;
  /**
   * Hero pick, ordered so a cheaply displayable image always beats an expensive
   * one even when the expensive one is the better-classified "stack".
   *
   * A Dwarf session holds both `img_stacked_all.tif` (a ~100 MB 32-bit float
   * master, classified `stacked`) and `stacked.jpg` (the device's own preview,
   * which classifies only as a plain image). Preferring the `stacked` category
   * first therefore featured the 100 MB TIFF, which crashed Safari when it was
   * handed to an `<img>` and still costs a full decode server-side even after
   * routing it through the preview tier. Cheap-first fixes the cause rather than
   * the symptom; the TIFF is still used when it is the only image there.
   */
  const anyImage = files.filter(f => f.type === 'image' && !f.isThumbnail);
  const heroFile = designatedSessionFile
    ?? (stackedImage && !isPoorHeroCandidate(stackedImage) ? stackedImage : undefined)
    ?? anyImage.find(f => !isPoorHeroCandidate(f))
    ?? stackedImage
    ?? anyImage[0]
    ?? stackedFits
    ?? null;
  const heroIsUserDesignated = (!!designatedSessionFile && designatedSessionFile !== stackedImage) || !!designatedProcessedImage;
  const heroIsFits = heroFile?.type === 'fits';

  const formattedDate = date && date !== 'unknown'
    ? formatDate(new Date(date + 'T12:00:00'), { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })
    : t('observationDetail.page.unknownDate');
  const shortDate = date && date !== 'unknown' ? formatObservationDate(date) : t('observationDetail.page.unknownDate');

  const accentText = 'text-accent-500';
  // The hero sits on dark imagery in every theme, and only a fixed set of
  // accent-* utilities is re-mapped for night and space, so it takes the bright
  // accent value directly rather than the light-mode-darkened token.
  // The brand amber on a dark panel, the burnt amber (accent-500 in the light theme) on a pale one, so the banner matches the page's buttons.
  const accent = isNight ? '#f87171' : isSpace ? '#a78bfa' : isDark ? '#fbbf24' : '#b45309';
  // Named as the object page names it: the common name ("Tadpoles Nebula"), with the catalog number in the line above.
  // An object with no common name keeps its number ("IC1613").
  const catalogTitle = formatObjectTitle(observation?.catalogId, observation?.objectName, objectId);
  const commonName = (observation?.objectName ?? '').trim();
  const displayName = commonName && catalogTitle !== catalogTitle.replace(/\s*\(.*\)$/, '') ? commonName : catalogTitle;

  const timeRange = observation?.startTime
    ? observation.endTime && observation.endTime !== observation.startTime
      ? `${captureClock(observation.startTime)} - ${captureClock(observation.endTime)}`
      : captureClock(observation.startTime)
    : null;

  function openGallery(index: number, source: 'files' | 'subframes' = 'files') {
    setGallerySource({ kind: source });
    setGalleryIndex(index);
    setGalleryOpen(true);
  }

  function openSingleFileGallery(file: SessionFile) {
    setGallerySource({ kind: 'single', file });
    setGalleryIndex(0);
    setGalleryOpen(true);
  }

  function openProcessedGallery(index: number) {
    setGallerySource({ kind: 'processed' });
    setGalleryIndex(index);
    setGalleryOpen(true);
  }

  const galleryItems = useMemo((): GalleryItem[] => {
    if (!gallerySource) return [];
    switch (gallerySource.kind) {
      case 'files': return filteredFiles.map(f => ({ kind: 'file' as const, file: f }));
      case 'subframes': return subFrames.map(f => ({ kind: 'file' as const, file: f }));
      case 'processed': return finishedImages.map(img => ({ kind: 'processed' as const, img }));
      case 'stacks': return stacks.map(img => ({ kind: 'processed' as const, img }));
      case 'single': return [{ kind: 'file' as const, file: gallerySource.file }];
      default: {
        const _exhaustive: never = gallerySource;
        void _exhaustive;
        return [];
      }
    }
  }, [gallerySource, filteredFiles, subFrames, finishedImages, stacks]);

  // The viewer's "mark as processed" and back, as on the object page. These reject on failure so the viewer can say
  // so, unlike the grid's handlers, and the viewer then follows the picture to where it went.
  const [viewerFollow, setViewerFollow] = useState<{ recordId: string } | { path: string } | null>(null);
  const [viewerKey, setViewerKey] = useState(0);
  const refreshAfterMark = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ['processedImages', objectId, date] }),
    queryClient.invalidateQueries({ queryKey: ['observation', objectId, date] }),
    queryClient.invalidateQueries({ queryKey: ['observation-files', objectId, date] }),
  ]);
  const viewerMarkAction = (path: string) => {
    if (!isAdmin) return null;
    const processed = processedImages.find(p => p.path === path);
    if (processed) {
      // A stack is already with the images, so there is nowhere to move it.
      if (processed.source === 'nebulis-stack') return null;
      // An XISF or PSD result has no picture to move back to a night.
      if (!isRenderableProcessed(processed.originalName) && !isFitsProcessed(processed.originalName)) return null;
      return {
        undo: true,
        run: async () => {
          const moved = await unmarkProcessedImage(objectId, date, processed.id);
          await refreshAfterMark();
          setViewerFollow({ path: moved.path });
        },
      };
    }
    const file = files.find(f => f.path === path);
    if (!file || file.fileType === 'sub' || (file.type !== 'image' && file.type !== 'fits')) return null;
    return {
      undo: false,
      run: async () => {
        const { id } = await markFileAsProcessed(objectId, date, path);
        await refreshAfterMark();
        setViewerFollow({ recordId: id });
      },
    };
  };
  if (viewerFollow) {
    const processedAt = 'recordId' in viewerFollow ? finishedImages.findIndex(p => p.id === viewerFollow.recordId) : -1;
    const movedFile = 'path' in viewerFollow ? files.find(f => f.path === viewerFollow.path) : undefined;
    if (processedAt >= 0 || movedFile) {
      setViewerFollow(null);
      if (movedFile) {
        const at = filteredFiles.indexOf(movedFile);
        setGallerySource(at >= 0 ? { kind: 'files' } : { kind: 'single', file: movedFile });
        setGalleryIndex(Math.max(0, at));
      } else {
        setGallerySource({ kind: 'processed' });
        setGalleryIndex(processedAt);
      }
      // The viewer copies its list when it opens, so it is opened again on the new one.
      setViewerKey(k => k + 1);
    }
  }

  // ─── What the hero shows ────────────────────────────────────────────────────
  // A processed image, when one is crowned or auto-picked, otherwise the best
  // telescope frame. The badge distinguishes the three: an explicit crown is the
  // observer's choice and gets the amber treatment, the other two are the page's
  // own pick and say plainly which kind of file they are.

  let heroMedia: HeroMedia = null;
  let heroBadge: HeroBadge = null;
  let openHeroMedia = () => {};

  if (effectiveProcessedImage) {
    const img = effectiveProcessedImage;
    heroMedia = {
      kind: 'image',
      src: img.url,
      alt: img.title || img.originalName,
      onEdit: () => openImageEditor(img.url, img.title || img.originalName, 'processed', { kind: 'processed', id: img.id }),
    };
    heroBadge = designatedProcessedImage
      ? { tone: 'crown', text: t('observationDetail.page.sessionImageBadge') }
      : { tone: 'processed', text: t('observationDetail.page.processedBadge') };
    openHeroMedia = () => {
      const idx = finishedImages.findIndex(p => p.id === img.id);
      if (idx >= 0) openProcessedGallery(idx);
    };
  } else if (heroFile) {
    const file = heroFile;
    heroMedia = heroIsFits
      ? { kind: 'fits', url: file.downloadUrl }
      : {
        kind: 'image',
        src: previewSrcFor(file),
        alt: displayName,
        onEdit: () => openImageEditor(
          file.downloadUrl, file.name, 'telescope',
          // Overwriting in place only makes sense for a JPEG original — the
          // editor always exports JPEG.
          /\.jpe?g$/i.test(file.name) ? { kind: 'telescope', path: file.path } : undefined,
        ),
      };
    // A plain stacked image gets no badge: the frame count and exposure are
    // already in the stats strip below the title.
    heroBadge = heroIsUserDesignated
      ? { tone: 'crown', text: t('observationDetail.page.sessionImageBadge') }
      : null;
    openHeroMedia = () => {
      const idx = filteredFiles.findIndex(f => f.path === file.path);
      // A stacked FITS is in filteredFiles under the default 'all' view but not
      // once the user switches to Image, so fall back to a gallery of just it.
      if (idx >= 0) openGallery(idx);
      else openSingleFileGallery(file);
    };
  } else if (videoFiles.length > 0) {
    // Lunar/planetary sessions that produced only video. Without this the hero
    // fell to "No images captured" even though the session has a capture to
    // show, and the object-page card (which borrows the object thumbnail) made
    // it look like a still existed. Prefer the main capture over its timelapse,
    // and a browser-playable container over an AVI.
    const isTimelapse = (n: string) => /-timelapse\.[^.]+$/i.test(n);
    const isPlayable = (n: string) => /\.(mp4|mov)$/i.test(n);
    const pick = videoFiles.find(f => isPlayable(f.name) && !isTimelapse(f.name))
      ?? videoFiles.find(f => isPlayable(f.name))
      ?? videoFiles.find(f => !isTimelapse(f.name))
      ?? videoFiles[0];
    const goToVideos = () => openTab('videos');
    heroMedia = {
      kind: 'video',
      src: pick.videoUrl ?? pick.downloadUrl,
      playable: isPlayable(pick.name),
      onOpen: goToVideos,
    };
    heroBadge = { tone: 'video', text: t('observationDetail.page.videoBadge', { count: videoFiles.length }) };
    openHeroMedia = goToVideos;
  }

  const canResetCrown = isAdmin && (!!designatedProcessedImage || heroIsUserDesignated);

  // The Sun, Moon and planets: no integration time, and no tab for files they do not have.
  const disc = isDiscTarget(objectId ?? '');
  const openStack = isAdmin && !disc && date && subFrames.length > 0 ? () => setStackOpen({ nights: [date] }) : null;
  const captureMetrics = buildCaptureMetrics({
    capture: observation?.capture,
    night: observation?.night,
    files,
    tempUnit,
    t,
  });

  // The catalog number goes in the line above the title whenever the title is the common name.
  const eyebrowCatalogId = displayName === catalogTitle ? null : catalogTitle.replace(/\s*\(.*\)$/, '');
  const known = (v: string | null | undefined) => (v && v !== 'Unknown' ? v : null);
  const eyebrow = [
    eyebrowCatalogId,
    known(objectInfo?.type || observation?.type),
    known(objectInfo?.constellation || observation?.constellation),
  ].filter((v): v is string => !!v);

  // ─── Session image handlers ─────────────────────────────────────────────────

  const handleSetSessionImage = useCallback(async (imagePath: string | null) => {
    if (!objectId || !date || settingSessionImage) return;
    setSettingSessionImage(true);
    try {
      await apiSetSessionImage(objectId, date, imagePath);
      // Crown changes a per-session preview that is read by:
      //   - this page (observation detail)
      //   - ObjectDetail's session cards (library-sessions)
      //   - the global observations list (library-observations)
      // Invalidate all three so the new image appears everywhere immediately.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['observation', objectId, date] }),
        queryClient.invalidateQueries({ queryKey: ['library-sessions', objectId] }),
        queryClient.invalidateQueries({ queryKey: ['observations'] }),
      ]);
    } catch { /* best-effort */ }
    finally { setSettingSessionImage(false); }
  }, [objectId, date, settingSessionImage, queryClient]);


  // ─── Processed image handlers ───────────────────────────────────────────────

  const handleDeleteProcessed = useCallback(async (id: string) => {
    if (!objectId || !date || deletingProcessedId) return;
    setDeletingProcessedId(id);
    try {
      await apiDeleteProcessedImage(objectId, date, id);
      await queryClient.invalidateQueries({ queryKey: ['processedImages', objectId, date] });
      setGalleryOpen(false);
    } catch { /* best-effort */ }
    finally { setDeletingProcessedId(null); }
  }, [objectId, date, deletingProcessedId, queryClient]);

  const handleMarkFileAsProcessed = useCallback(async (filePath: string) => {
    setDraggingPath(null);
    if (!objectId || !date) return;
    setMarkProcessedError(null);
    try {
      await markFileAsProcessed(objectId, date, filePath);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['processedImages', objectId, date] }),
        queryClient.invalidateQueries({ queryKey: ['observation', objectId, date] }),
        queryClient.invalidateQueries({ queryKey: ['observation-files', objectId, date] }),
      ]);
      holdTabPosition();
      setPinnedTab('processed');
    } catch (err) {
      setMarkProcessedError(err instanceof Error ? err.message : t('observationDetail.tabs.markProcessedFailedFallback'));
    }
  }, [objectId, date, queryClient, t, holdTabPosition]);

  const handleUnmarkProcessed = useCallback(async (id: string) => {
    if (!objectId || !date) return;
    setMarkProcessedError(null);
    try {
      await unmarkProcessedImage(objectId, date, id);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['processedImages', objectId, date] }),
        queryClient.invalidateQueries({ queryKey: ['observation', objectId, date] }),
        queryClient.invalidateQueries({ queryKey: ['observation-files', objectId, date] }),
      ]);
      holdTabPosition();
      setPinnedTab('images');
    } catch (err) {
      setMarkProcessedError(err instanceof Error ? err.message : t('observationDetail.tabs.markProcessedFailedFallback'));
    }
  }, [objectId, date, queryClient, t, holdTabPosition]);

  const handleSetProcessedAsGallery = useCallback(async (img: ProcessedImage) => {
    if (!objectId || settingGalleryId) return;
    setSettingGalleryId(img.id);
    try {
      const relativePath = img.path;
      await setGalleryImage(objectId, relativePath);
      queryClient.invalidateQueries({ queryKey: ['gallery-image', objectId] });
    } catch { /* best-effort */ }
    finally { setSettingGalleryId(null); }
  }, [objectId, settingGalleryId, queryClient]);


if (!objectId || !date) return null;

if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className={`w-8 h-8 animate-spin ${accentText}`} />
      </div>
    );
  }

  // The facts worth seeing without opening the section: how clear it was,
  // where, and how warm.
  const cloudNow = observation?.weather?.cloudCover;
  const tempNow = observation?.weather?.temperature;
  const detailsSummary = [
    cloudNow != null ? `${cloudVerdict(cloudNow, t, isNight).label} · ${Math.round(cloudNow)}%` : null,
    locationName,
    tempNow != null
      ? (tempUnit === 'fahrenheit' ? `${Math.round(tempNow * 9 / 5 + 32)}°F` : `${Math.round(tempNow)}°C`)
      : null,
  ].filter(Boolean).join(' · ');
  // The night's sky beside the title. Needs everything the chart needs: where
  // the object is, where you stood, and when the first frame was taken.
  const nightCoords = observation?.coordinates ?? observation?.fileCoordinates ?? null;
  const nightRa = parseRaHours(objectInfo?.ra ?? observation?.ra);
  const nightDec = parseDecDegrees(objectInfo?.dec ?? observation?.dec);
  const nightStart = observation?.startTime ? parseCaptureTime(observation.startTime) : null;
  const nightEnd = observation?.endTime ? parseCaptureTime(observation.endTime) : null;
  const nightPanel = nightCoords && nightRa != null && nightDec != null && nightStart ? (
    <SessionNightPanel
      raHours={nightRa}
      decDegrees={nightDec}
      lat={nightCoords.lat}
      lon={nightCoords.lon}
      start={nightStart}
      end={nightEnd}
      captureSpans={captureSpans}
      timeRange={timeRange}
      cloudCover={observation?.weather?.cloudCover}
      moonIllumination={observation?.note?.moonIllumination}
    />
  ) : null;

  // The Moon is judged at the middle of the imaging, from where it was shot.
  const moonSky = nightCoords && nightRa != null && nightDec != null && nightStart
    ? {
      raHours: nightRa,
      decDegrees: nightDec,
      lat: nightCoords.lat,
      lon: nightCoords.lon,
      at: nightEnd && nightEnd > nightStart ? new Date((nightStart.getTime() + nightEnd.getTime()) / 2) : nightStart,
    }
    : null;

  if (observationError) {
    return (
      <div className="max-w-lg mx-auto pt-20 text-center">
        <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
          {t('observationDetail.page.loadFailed')}
        </p>
        <Link
          to="/observations"
          className={`mt-6 inline-flex items-center gap-2 text-sm font-medium transition ${isDark ? 'text-accent-400 hover:text-accent-300' : 'text-accent-600 hover:text-accent-700'}`}
        >
          <ArrowLeft className="w-4 h-4" />
          {t('observationDetail.page.backToObservations')}
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <SessionHero
        objectId={objectId}
        onPrint={() => navigate(`/print/night/${encodeURIComponent(objectId)}/${encodeURIComponent(date)}`)}
        date={date}
        displayName={displayName}
        formattedDate={formattedDate}
        shortDate={shortDate}
        timeRange={timeRange}
        eyebrow={eyebrow}
        media={heroMedia}
        badge={heroBadge}
        onOpenMedia={openHeroMedia}
        onResetCrown={canResetCrown && !settingSessionImage ? () => handleSetSessionImage(null) : null}
        emptyReason={files.some(f => f.type === 'fits') ? t('observationDetail.page.rawFitsOnly') : t('observationDetail.page.noImagesCaptured')}
        // One telescope with several optical trains still needs the chip, to
        // say (and pick) which train shot the night.
        telescope={showTelescopeUI || (telescopeForObs?.opticalConfigs?.length ?? 0) >= 2 ? telescopeForObs : null}
        telescopes={telescopes}
        optics={observation?.optics}
        isAdmin={isAdmin}
        captureMetrics={disc ? captureMetrics.filter(m => m.key !== 'integration') : captureMetrics}
        accent={accent}
        sidePanel={nightPanel}
        onOpenNotes={observation && (isAdmin || !!existingNote) ? () => setNotesModalOpen(true) : null}
        hasNote={!!existingNote}
        onStack={openStack}
        onExport={isAdmin && subFrames.length > 0 ? () => setExportOpen(true) : null}
        emptyTabActions={disc && isAdmin ? {
          syncSubframes: subFrames.length === 0 && objectId && date ? { run: () => openSync(objectId, date), online: telescopeOnline } : null,
          addProcessed: finishedImages.length === 0 ? () => { setPendingUploadFile(null); setShowUploadModal(true); } : null,
        } : undefined}
        details={(
          <NightFacts
            weather={observation?.weather}
            tempUnit={tempUnit}
            sky={moonSky}
            location={locationName}
            fromTelescopeGps={!!observation && observation.siteId === null && !observation.matchedSite && observation.fileCoordinatesSource === 'exif'}
            note={existingNote?.notes?.trim() || null}
            onOpenNote={() => setNotesModalOpen(true)}
            gear={nightGear}
          />
        )}
        onMove={observation && isAdmin ? () => setShowMoveModal(true) : null}
        onDelete={observation && isAdmin ? () => setShowDeleteModal(true) : null}
      />

      {objectId && date && <ObjectProjects objectId={objectId} objectName={displayName} date={date} isAdmin={isAdmin} />}

      {/* Compare mode page-level banner */}
      {compareMode && (
        <div className={`flex items-center justify-between px-4 py-2.5 rounded-xl border text-sm ${
          isDark ? 'bg-accent-500/10 border-accent-500/30 text-accent-300' : 'bg-accent-50 border-accent-200 text-accent-700'
        }`}>
          <span>
            <Columns className="w-4 h-4 inline mr-1.5" />
            {!compareItems[0] && !compareItems[1] && t('observationDetail.page.compareSelectTwo')}
            {compareItems[0] && !compareItems[1] && t('observationDetail.page.compareOneSelected', { name: compareItems[0].file.name })}
            {compareItems[0] && compareItems[1] && t('observationDetail.page.compareReady')}
          </span>
          <Tip text={t('observationDetail.page.cancel')} describe={false} className="inline-flex">
            <button
              type="button"
              onClick={exitCompareMode}
              aria-label={t('observationDetail.page.cancel')}
              className="p-1 rounded-lg hover:opacity-70 transition"
            >
              <X className="w-4 h-4" />
            </button>
          </Tip>
        </div>
      )}

      {/* The session's files. One grid at a time, each with the full page
          width, so a new file category becomes a tab rather than another band
          down the page. */}
      {subFrames.length > 0 && (
        <NightReviewBar
          objectId={objectId}
          date={date}
          isAdmin={isAdmin}
          onReview={() => openTab('subframes')}
        />
      )}

      {/* The tab row is held with the content: on a phone it is taller while it carries the image controls. */}
      <div ref={tabsSectionRef} style={tabHold}>
        <ObservationTabs
          hideEmpty={disc}
          active={activeTab}
          onChange={pickTab}
          onDropFileOnProcessed={isAdmin ? handleMarkFileAsProcessed : undefined}
          dragActive={draggingPath !== null}
          trailing={activeTab === 'images' ? (
            <SessionFileControls
              viewMode={viewMode}
              onViewModeChange={mode => { setViewMode(mode); setGalleryPage(0); }}
              compareMode={compareMode}
              onToggleCompareMode={() => compareMode ? exitCompareMode() : setCompareMode(true)}
            />
          ) : undefined}
          counts={{
            images: imageTabCount + stacks.length,
            subframes: subFrames.length,
            processed: finishedImages.length,
            videos: videoFiles.length,
            log: logCount,
            logbook: logbookCount,
          }}
        />

        {markProcessedError && (
          <div role="alert" className="mt-4 flex items-start justify-between gap-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-400">
            <span>{t('observationDetail.tabs.markProcessedFailed', { message: markProcessedError })}</span>
            <button onClick={() => setMarkProcessedError(null)} aria-label={t('observationDetail.tabs.dismiss')} className="shrink-0 hover:text-red-300">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <div className="pt-5">
        {/* Under the tabs, so they never move. On Sub-frames it sits inside the list, beside the button that started it. */}
        {!stackInList && stackProgress(false)}
        {activeTab === 'images' && (
        <SessionFileGrid
          files={filteredFiles}
          stacks={viewMode === 'image' ? [] : stacks}
          onOpenStack={index => { setGallerySource({ kind: 'stacks' }); setGalleryIndex(index); setGalleryOpen(true); }}
          onDeleteStack={setConfirmDeleteProcessedId}
          galleryPage={galleryPage}
          setGalleryPage={setGalleryPage}
          compareMode={compareMode}
          compareItems={compareItems}
          toggleCompareItem={toggleCompareItem}
          sessionImagePath={observation?.sessionImage}
          // The crown marks whatever is actually being shown as the hero, so it
          // has to be heroFile, not the raw "first stacked file" pick. Those
          // diverge: hero selection prefers a cheaply displayable image, so a
          // Dwarf's `stacked.jpg` beats `img_stacked_all.tif` even though the
          // TIFF classifies as the stack.
          stackedImagePath={(heroFile ?? stackedFits)?.path}
          handleSetSessionImage={handleSetSessionImage}
          settingSessionImage={settingSessionImage}
          imageFavoriteSet={imageFavoriteSet}
          onToggleFavorite={(imagePath, isFavorite) => imageFavoriteMutation.mutate({ imagePath, isFavorite })}
          openGallery={openGallery}
          isAdmin={isAdmin}
          onMarkProcessed={setConfirmMarkProcessedPath}
          draggingPath={draggingPath}
          onDragPathChange={setDraggingPath}
        />
        )}

        {activeTab === 'videos' && (
        <VideoPanel videos={videoFiles} date={date} />
        )}

        {activeTab === 'log' && (
          <div className="space-y-4">
            {captureNights.length > 0 && <CaptureLogPanel nights={captureNights} objectId={objectId} onMaintenance={isAdmin ? setMaintenanceRig : null} />}
            {logSessions.length > 0 && <ScopeLogPanel sessions={logSessions} />}
          </div>
        )}

        {activeTab === 'logbook' && <NightLogbook night={date} objectId={objectId} objectName={displayName} isAdmin={isAdmin} />}

        {activeTab === 'subframes' && (
        <SubframesPanel
          objectId={objectId ?? ''}
          objectName={displayName}
          date={date ?? ''}
          subFrames={subFrames}
          isAdmin={isAdmin}
          telescopeOnline={telescopeOnline}
          onStack={openStack}
          status={stackProgress(true)}
          onOpenSync={() => objectId && date && openSync(objectId, date)}
          onFramesDeleted={() => {
            queryClient.invalidateQueries({ queryKey: ['observation', objectId, date] });
            queryClient.invalidateQueries({ queryKey: ['observation-files', objectId, date] });
          }}
        />
        )}

        {activeTab === 'processed' && (
        <ProcessedImagesGrid
          processedImages={finishedImages}
          compareMode={compareMode}
          compareItems={compareItems}
          toggleCompareItem={toggleCompareItem}
          openProcessedGallery={openProcessedGallery}
          sessionImagePath={observation?.sessionImage}
          isAdmin={isAdmin}
          handleSetSessionImage={handleSetSessionImage}
          settingSessionImage={settingSessionImage}
          handleSetProcessedAsGallery={handleSetProcessedAsGallery}
          settingGalleryId={settingGalleryId}
          deletingProcessedId={deletingProcessedId}
          onRequestDelete={setConfirmDeleteProcessedId}
          onRequestUnmark={setConfirmUnmarkId}
          isDragging={isDragging}
          setIsDragging={setIsDragging}
          onUploadClick={() => { setPendingUploadFile(null); setShowUploadModal(true); }}
          onDropFile={file => { setPendingUploadFile(file); setShowUploadModal(true); }}
        />
        )}

        </div>
      </div>

      {/* What the object is, what the sky was doing and where you were. The
          pictures come first because they are what a session page is for; this
          is reference, so it folds away (and its map is not loaded) until
          opened. The choice is remembered. */}
      <section>
        <button
          type="button"
          onClick={toggleDetails}
          aria-expanded={detailsOpen}
          className={`flex w-full items-center gap-2 rounded-xl px-1 py-2 text-left text-sm font-medium transition ${
            isDark ? 'text-slate-300 hover:text-slate-100' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <ChevronRight className={`h-4 w-4 transition-transform ${detailsOpen ? 'rotate-90' : ''}`} />
          {t('observationDetail.page.sessionDetails')}
          {!detailsOpen && detailsSummary && (
            <span className={`truncate font-normal ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
              {detailsSummary}
            </span>
          )}
        </button>
        {detailsOpen && (
          <div className="pt-2">
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)]">
                  <ObjectPanel
                    displayName={displayName}
                    info={objectInfo}
                    magnitude={observation?.magnitude}
                    distanceLy={observation?.distanceLy}
                  />
          
                  <ConditionsPanel
                    weather={observation?.weather}
                    sky={observation?.note}
                    tempUnit={tempUnit}
                  />
          
                  {observation && (
                    <SitePanel
                      objectId={objectId}
                      date={date}
                      siteId={observation.siteId}
                      coordinates={observation.coordinates}
                      fileCoordinates={observation.fileCoordinates}
                      fileCoordinatesSource={observation.fileCoordinatesSource ?? null}
                      fileElevationM={observation.fileElevationM ?? null}
                      matchedSite={observation.matchedSite ?? null}
                      locationName={locationName}
                      isAdmin={isAdmin}
                    />
                  )}
                </div>
          </div>
        )}
      </section>

      <UploadProcessedModal
        isOpen={showUploadModal}
        onClose={() => setShowUploadModal(false)}
        objectId={objectId}
        date={date}
        initialFile={pendingUploadFile}
      />

      <MoveObservationModal
        isOpen={showMoveModal}
        onClose={() => setShowMoveModal(false)}
        objectId={objectId}
        date={date}
        displayName={displayName}
        formattedDate={formattedDate}
      />

      {date && (
        <MaintenanceDialog isOpen={maintenanceRig !== null} onClose={() => setMaintenanceRig(null)} night={date} telescopeId={maintenanceRig} />
      )}
      {stackOpen && (
        <StackModal objectId={objectId} objectName={displayName} initialNights={stackOpen.nights} initialStackId={stackOpen.stackId} onClose={() => setStackOpen(null)} />
      )}
      {exportOpen && (
        <StackingExportModal objectId={objectId} initialNights={[date]} onClose={() => setExportOpen(false)} />
      )}

      <DeleteSessionModal
        isOpen={showDeleteModal}
        onClose={() => setShowDeleteModal(false)}
        objectId={objectId}
        date={date}
        displayName={displayName}
        formattedDate={formattedDate}
      />

      <GalleryModal
        key={viewerKey}
        isOpen={galleryOpen}
        markActionFor={viewerMarkAction}
        favorite={{
          isFavorite: path => imageFavoriteSet.has(path),
          toggle: (imagePath, isFavorite) => imageFavoriteMutation.mutate({ imagePath, isFavorite }),
        }}
        items={galleryItems}
        defaultIndex={galleryIndex}
        objectId={objectId}
        objectName={displayName}
        date={date}
        isAdmin={isAdmin}
        onClose={() => { setViewerFollow(null); setGalleryOpen(false); }}
        onEditImage={openImageEditor}
        onHeaderFileClick={setHeaderFile}
        onSetAsGallery={handleSetProcessedAsGallery}
        onDeleteProcessed={handleDeleteProcessed}
        settingGalleryId={settingGalleryId}
        deletingProcessedId={deletingProcessedId}
      />

      {/* Session Notes Modal */}
      {notesModalOpen && objectId && date && (
        <SessionNotesModal
          objectId={objectId}
          date={date}
          onClose={() => setNotesModalOpen(false)}
        />
      )}

      {/* FITS Header Modal */}
      {headerFile && (
        <FitsHeaderModal
          filePath={headerFile.path}
          fileName={headerFile.name}
          onClose={() => setHeaderFile(null)}
        />
      )}

      {/* Confirm delete subframes */}
      {confirmDeleteProcessedId && (
        <ConfirmModal
          title={t('observationDetail.page.deleteImageTitle')}
          message={t('observationDetail.page.deleteImageMessage')}
          confirmLabel={t('observationDetail.page.delete')}
          onCancel={() => setConfirmDeleteProcessedId(null)}
          onConfirm={() => {
            handleDeleteProcessed(confirmDeleteProcessedId);
            setConfirmDeleteProcessedId(null);
          }}
        />
      )}

      {confirmUnmarkId && (
        <ConfirmModal
          title={t('observationDetail.page.unmarkProcessedTitle')}
          message={t('observationDetail.page.unmarkProcessedMessage', sun)}
          confirmLabel={t('observationDetail.page.unmarkProcessedConfirm')}
          onCancel={() => setConfirmUnmarkId(null)}
          onConfirm={() => {
            void handleUnmarkProcessed(confirmUnmarkId);
            setConfirmUnmarkId(null);
          }}
        />
      )}

      {confirmMarkProcessedPath && (
        <ConfirmModal
          title={t('observationDetail.page.markProcessedTitle')}
          message={t('observationDetail.page.markProcessedMessage')}
          confirmLabel={t('observationDetail.page.markProcessedConfirm')}
          onCancel={() => setConfirmMarkProcessedPath(null)}
          onConfirm={() => {
            void handleMarkFileAsProcessed(confirmMarkProcessedPath);
            setConfirmMarkProcessedPath(null);
          }}
        />
      )}

      {/* Compare floating action bar */}
      {compareMode && compareItems[0] && compareItems[1] && (
        <div className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-40 flex items-center gap-4 px-4 py-3 rounded-2xl shadow-2xl border ${
          isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'
        }`}>
          <div className="flex items-center gap-2">
            <img src={thumbSrcFor(compareItems[0].file)} alt={t('observationDetail.page.compareImage1Alt')} className="w-12 h-12 rounded-lg object-cover border-2 border-accent-500" />
            <span className={`text-xs font-medium ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('observationDetail.page.vs')}</span>
            <img src={thumbSrcFor(compareItems[1].file)} alt={t('observationDetail.page.compareImage2Alt')} className="w-12 h-12 rounded-lg object-cover border-2 border-violet-500" />
          </div>
          <button
            onClick={() => setCompareModalOpen(true)}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-action text-action-ink text-sm font-semibold hover:bg-action-hover transition"
          >
            <Columns className="w-4 h-4" />
            {t('observationDetail.page.compareImages')}
          </button>
          <Tip text={t('observationDetail.page.cancel')} describe={false} className="inline-flex">
            <button
              type="button"
              onClick={exitCompareMode}
              aria-label={t('observationDetail.page.cancel')}
              className={`p-2 rounded-xl transition ${isDark ? 'hover:bg-slate-800 text-slate-500' : 'hover:bg-slate-100 text-slate-400'}`}
            >
              <X className="w-4 h-4" />
            </button>
          </Tip>
        </div>
      )}

      {/* Compare modal */}
      {compareModalOpen && compareItems[0] && compareItems[1] && (
        <ImageCompareModal
          leftFile={compareItems[0].file}
          rightFile={compareItems[1].file}
          onClose={() => setCompareModalOpen(false)}
          isDark={isDark}
        />
      )}

      {/* Image Editor Modal */}
      {editorOpen && editorSrc && objectId && date && (
        <ImageEditorModal
          imageUrl={editorSrc.url}
          imageName={editorSrc.name}
          objectId={objectId}
          date={date}
          sourceKind={editorSrc.sourceKind}
          overwriteTarget={editorSrc.overwriteTarget}
          onClose={() => { setEditorOpen(false); setEditorSrc(null); }}
          // Stay in the viewer after a save: the refetch below brings back the same item with newly stamped URLs, and
          // GalleryModal swaps its snapshot entry for that copy (see its shownItems merge).
          onSaved={() => invalidatePictureQueries(queryClient)}
        />
      )}
    </div>
  );
}
