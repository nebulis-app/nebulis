import { useParams, Link, useNavigate, useSearchParams } from 'react-router-dom';
import { isDiscTarget, isSunObject, isWideCaptureType } from '../lib/solarObject';
import { namedFileFilters } from '../lib/nightFilter';
import { SolarObjectContext, useSunWording } from '../components/objectMedia/solarObjectContext';
import { useQuery, useQueryClient, useMutation, useMutationState } from '@tanstack/react-query';
import { isImageFavoriteVars, type ImageFavoriteVars } from '../lib/favoriteMutations';
import { Tip } from '../components/ui/Tip';
import { QueryFailure } from '../components/ui/QueryFailure';
import { failedQueries, isNotFound } from '../lib/failedQuery';
import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ChevronDown, ChevronRight, X, Loader2, Columns, Printer, Share2 } from 'lucide-react';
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
  getLibrarySessions,
  getObjectMedia,
} from '../lib/api/library';
import { getSettings } from '../lib/api/settings';
import { getTelescopeStatus, listTelescopes } from '../lib/api/telescopes';
import { listGear } from '../lib/api/gear';
import { nightGearParts } from '../lib/opticalGear';
import { getNote } from '../lib/api/notes';
import { formatObjectTitle } from '../lib/dsoSearch';
import { formatObservationDate, parseRaHours, parseDecDegrees } from '../lib/observationDisplay';
import { formatDate } from '../lib/formatLocale';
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
import { buildCaptureMetrics, exposureSeconds, formatDuration } from '../lib/captureMetrics';
import { isPartlySynced, neighborNights, nightNextStep } from '../lib/nightNextStep';
import { useFrameNights } from '../lib/frameReview/useFrameNights';
import { queueOf } from '../lib/frameReview/logic';
import { opticsLabel } from '../lib/rigLabel';
import { burnSources } from '../lib/annotateBurn';
import type { SharedPicture } from '../lib/pictureShareFacts';
import { ShareDialog } from '../components/lightbox/ShareDialog';
import { CardDialog } from '../components/objectDetail/cards/CardDialog';
import type { ShareMenuItem } from '../components/objectDetail/HeroShareMenu';
import { FEATURED_MAX } from '../components/objectMedia/FeaturedProcessed';
import { FramesCard } from '../components/observationDetail/FramesCard';
import { NightProjectsCard } from '../components/observationDetail/NightProjectsCard';
import { PlaceCard } from '../components/observationDetail/PlaceCard';
import { NightStepper } from '../components/observationDetail/NightStepper';
import { OtherNights } from '../components/observationDetail/OtherNights';
import { ScopeLogPanel } from '../components/observationDetail/ScopeLogPanel';
import { CaptureLogPanel } from '../components/observationDetail/CaptureLogPanel';
import { getNightCaptureLog } from '../lib/api/captureLog';
import { MaintenanceDialog } from '../components/rigTrends/MaintenanceForm';
import { useBuiltInTools } from '../hooks/useBuiltInTools';
import { StackingExportModal } from '../components/StackingExportModal';
import { StackModal } from '../components/stacking/StackModal';
import { StackProgress } from '../components/stacking/StackProgress';
import { ConditionsPanel } from '../components/observationDetail/ConditionsPanel';
import { SessionNightPanel } from '../components/observationDetail/SessionNightPanel';
import { NightLogbook } from '../components/logbook/NightLogbook';
import { useNightJournal } from '../hooks/useNightJournal';
import { entriesFor } from '../lib/logbook';
import { ObservationTabs, type ObservationTab } from '../components/observationDetail/ObservationTabs';
import { VideoPanel } from '../components/observationDetail/VideoPanel';
import { PictureTools, SessionFileGrid } from '../components/observationDetail/SessionFileGrid';
import { SubframesPanel } from '../components/observationDetail/SubframesPanel';
import { ProcessedImagesGrid } from '../components/observationDetail/ProcessedImagesGrid';
import { useTheme } from '../hooks/useTheme';
import { useHoldScrollOnSwitch } from '../hooks/useHoldScrollOnSwitch';
import { useAuth } from '../contexts/AuthContext';
import type { SessionFile, ProcessedImage } from '../types';
import type { CompareItem } from '../components/observationDetail/types';
import { invalidatePictureQueries } from '../lib/pictureQueries';
import { captureClock, parseCaptureTime } from '../lib/captureTime';

/**
 * One night of one object: the banner says what was shot, when, how the sky was and what to do next; under it the
 * pictures stand beside three cards (frames, projects, place), and the other tabs hold the sub-frames and the logs.
 */
// Stable across renders (unlike `observation?.files || []`, a fresh array
// literal every time observation is loading) so `files` itself is a safe
// useMemo dependency below without needing its own memo layer.
const EMPTY_FILES: SessionFile[] = [];

/** The Sun is imaged by day, so wording that says "night" for other objects says "day" for it. */
export function ObservationDetail() {
  const { objectId = '', date = '' } = useParams<{ objectId: string; date: string }>();
  return (
    <SolarObjectContext.Provider value={isSunObject(objectId)}>
      {/* A page of its own per night, so stepping to the next one never carries over a tab, a dialog or a pick to compare. */}
      <ObservationDetailPage key={`${objectId}/${date}`} />
    </SolarObjectContext.Provider>
  );
}

function ObservationDetailPage() {
  const sun = useSunWording();
  const { objectId = '', date = '' } = useParams<{ objectId: string; date: string }>();
  const { t } = useTranslation(['observations', 'library']);
  const { stacking } = useBuiltInTools();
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
  const [headerFile, setHeaderFile] = useState<SessionFile | null>(null);
  const [galleryPage, setGalleryPage] = useState(0);
  const [fitsPage, setFitsPage] = useState(0);
  // Null until the person opens or folds the FITS files: they start folded when there are pictures to look at.
  const [fitsPicked, setFitsPicked] = useState<boolean | null>(null);
  const [conditionsOpen, setConditionsOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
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
  const [stackOpen, setStackOpen] = useState<{ nights: string[]; stackId?: string; combineGains?: boolean } | null>(null);
  // The rig a maintenance entry is being written for, from its card on the Telescope log tab.
  const [maintenanceRig, setMaintenanceRig] = useState<string | null>(null);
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

  const observationQuery = useQuery({
    queryKey: ['observation', objectId, date],
    queryFn: () => getObservationDetail(objectId, date),
    enabled: !!objectId && !!date,
    staleTime: 5 * 60 * 1000,
  });

  const { data: observation, isLoading } = observationQuery;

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

  // The time in the stack each finished picture was made from.
  const { data: finishedMedia } = useQuery({
    queryKey: ['object-media', objectId, 'night-processed', date],
    queryFn: () => getObjectMedia(objectId, { kind: 'processed', group: 'none', sort: 'newest', night: date, limit: 100 }),
    enabled: finishedImages.length > 0,
    staleTime: 60_000,
  });
  const pictureSeconds = useMemo(
    () => new Map((finishedMedia?.items ?? []).flatMap(i => (i.recordId && i.integrationSec ? [[i.recordId, i.integrationSec] as const] : []))),
    [finishedMedia],
  );

  // The object's nights, for the steps to the one before and after and for the pictures of the others.
  const { data: objectSessions } = useQuery({
    queryKey: ['library-sessions', objectId],
    queryFn: () => getLibrarySessions(objectId),
    enabled: !!objectId,
  });
  const neighbors = useMemo(() => neighborNights((objectSessions ?? []).map(s => s.date), date), [objectSessions, date]);
  const otherNights = useMemo(
    () => (objectSessions ?? []).filter(s => s.date !== date && /^\d{4}-\d{2}-\d{2}$/.test(s.date)).sort((a, b) => b.date.localeCompare(a.date)),
    [objectSessions, date],
  );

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
  const { hardware, filters: nightFilters } = useMemo(() => {
    const config = telescopeForObs?.opticalConfigs.find(c => c.id === observation?.optics?.configId) ?? null;
    const parts = (filters: string[]) => nightGearParts(telescopeForObs?.id, config, gearList.data ?? [], observation?.optics?.fileCamera ?? null, filters);
    const withoutFilters = parts([]);
    // The filters come last, so what is left after the rest is theirs.
    return { hardware: withoutFilters, filters: parts(subFrames.map(f => f.filter).filter((x): x is string => !!x)).slice(withoutFilters.length) };
  }, [telescopeForObs, observation?.optics, gearList.data, subFrames]);
  // With subframes synced, each frame's own timestamp and exposure say when the
  // telescope was actually capturing. Frames closer than a few minutes belong to
  // one run, so a night with a cloud break or a meridian flip shows its gap.
  // The capture stamps are the wall clock of the place it was shot from, not of whoever is looking.
  const siteZone = observation?.timeZone;
  const captureSpans = useMemo(() => {
    const frames = subFrames
      .map(f => {
        const at = f.timestamp ? parseCaptureTime(f.timestamp, siteZone) : null;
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
  }, [subFrames, siteZone]);
  // The night's own pictures, then its FITS files: the order the page and the viewer list them in.
  const imageFiles = useMemo(() => files.filter(f => f.fileType !== 'sub' && f.type === 'image'), [files]);
  const fitsFiles = useMemo(() => files.filter(f => f.fileType !== 'sub' && f.type === 'fits'), [files]);
  const filteredFiles = useMemo(() => [...imageFiles, ...fitsFiles], [imageFiles, fitsFiles]);
  // Everything the All tab shows, so its badge matches it.
  const allCount = filteredFiles.length + stacks.length + finishedImages.length;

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

  // The shown tab: whatever the user pinned, else the first one with something in it (All, Sub-frames,
  // Videos), so a night of raw frames only or a lunar timelapse never opens on an empty grid.
  const activeTab: ObservationTab = pinnedTab ?? (
    allCount > 0 ? 'images'
      : subFrames.length > 0 ? 'subframes'
      : videoFiles.length > 0 ? 'videos'
      : logCount > 0 ? 'log'
      : 'images'
  );
  const stackInList = activeTab === 'subframes' && subFrames.length > 0;
  const stackProgress = (inCard: boolean) => objectId && date ? (
    <StackProgress objectId={objectId} objectName={displayName} night={date} inCard={inCard} onStackAgain={run => setStackOpen({ nights: run.nights, stackId: run.specId, combineGains: run.combineGains })} />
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
  // The brand amber on a dark panel, the dark amber (accent-500 in the light theme) on a pale one.
  const accent = isNight ? '#ee4242' : isSpace ? '#a78bfa' : isDark ? '#fbbf24' : '#9a5b00';
  // Named as the object page names it: the common name ("Tadpoles Nebula"), with the catalog number in the line above.
  // An object with no common name keeps its number ("IC1613").
  const catalogTitle = formatObjectTitle(observation?.catalogId, observation?.objectName, objectId);
  const commonName = (observation?.objectName ?? '').trim();
  const displayName = commonName && catalogTitle !== catalogTitle.replace(/\s*\(.*\)$/, '') ? commonName : catalogTitle;

  const timeRange = observation?.startTime
    ? observation.endTime && observation.endTime !== observation.startTime
      ? `${captureClock(observation.startTime, siteZone)} - ${captureClock(observation.endTime, siteZone)}`
      : captureClock(observation.startTime, siteZone)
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
    // A finished picture is often made from several nights, which the figures beside it do not say.
    const combined = img.runDates && img.runDates.length > 1 ? t('observationDetail.nightPage.nights', { count: img.runDates.length }) : null;
    const seconds = combined ? pictureSeconds.get(img.id) : undefined;
    const from = [combined, seconds ? formatDuration(seconds) : null];
    heroBadge = designatedProcessedImage
      ? { tone: 'crown', text: [t('observationDetail.page.sessionImageBadge'), ...from].filter(Boolean).join(' · ') }
      : { tone: 'processed', text: [t('observationDetail.page.processedBadge'), ...from].filter(Boolean).join(' · ') };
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
  // Lining the stars up from frame to frame would remove the trails, so their exposures are not offered for stacking.
  const wide = [objectInfo?.type, observation?.type].some(isWideCaptureType);
  const canCombine = isAdmin && !disc && !wide && !!date && subFrames.length > 0;
  const openStack = canCombine && stacking ? () => setStackOpen({ nights: [date] }) : null;
  /** With stacking off, exporting for another program is what a reviewed night is ready for. */
  const exportInstead = canCombine && !stacking ? () => setExportOpen(true) : null;
  const review = useFrameNights(objectId, [date], subFrames.length > 0, false);
  const reviewAnswer = review.data?.nights?.[0];
  const reviewReport = reviewAnswer && !('error' in reviewAnswer) ? reviewAnswer : null;
  const reviewQueue = reviewReport ? queueOf(reviewReport) : undefined;
  const reviewFailed = review.isError || (!!reviewAnswer && 'error' in reviewAnswer);
  const stackedByTelescope = observation?.night?.framesStacked ?? observation?.capture?.framesStacked ?? null;
  const partlySynced = isPartlySynced(subFrames.length, stackedByTelescope);
  const librarySec = subFrames.reduce((sum, f) => sum + (exposureSeconds(f.exposure ?? '') ?? 0), 0);
  // What a stack would use: every frame that was not rejected.
  const stackLabel = t('observationDetail.nightPage.stack', {
    count: Math.max(0, subFrames.length - (reviewReport?.frames.filter(f => f.review === 'reject').length ?? 0)),
  });
  const getFrames = isAdmin && !disc ? () => openSync(objectId, date) : null;
  const step = isAdmin && !disc ? nightNextStep({
    inLibrary: subFrames.length,
    stacked: stackedByTelescope,
    toReview: reviewQueue ? (reviewQueue.graded ? reviewQueue.toDecide : 0) : reviewFailed ? 0 : null,
    canStack: openStack !== null || exportInstead !== null,
    telescopeOnline,
  }) : null;
  // The banner's export button is the next step itself, so the menu does not repeat it.
  const exportIsNext = step === 'stack' && !openStack && exportInstead !== null;
  const nextStep = step === 'sync' && getFrames ? { kind: step, label: t('observationDetail.nightPage.getOthers'), run: getFrames }
    : step === 'review' ? { kind: step, label: t('library:objectDetail.hero.reviewFrames', { count: reviewQueue?.toDecide ?? 0 }), run: () => openTab('subframes') }
      : step === 'stack' && openStack ? { kind: step, label: stackLabel, run: openStack }
        : step === 'stack' && exportInstead ? { kind: 'export' as const, label: t('library:objectDetail.hero.exportForStacking'), run: exportInstead }
          : null;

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

  // The night's sky beside the title. Needs everything the chart needs: where
  // the object is, where you stood, and when the first frame was taken.
  const nightCoords = observation?.coordinates ?? observation?.fileCoordinates ?? null;
  const nightRa = parseRaHours(objectInfo?.ra ?? observation?.ra);
  const nightDec = parseDecDegrees(objectInfo?.dec ?? observation?.dec);
  const nightStart = observation?.startTime ? parseCaptureTime(observation.startTime, siteZone) : null;
  const nightEnd = observation?.endTime ? parseCaptureTime(observation.endTime, siteZone) : null;
  const nightPanel = (
    <SessionNightPanel
      sky={nightCoords && nightRa != null && nightDec != null && nightStart
        ? { raHours: nightRa, decDegrees: nightDec, lat: nightCoords.lat, lon: nightCoords.lon, timeZone: siteZone, start: nightStart, end: nightEnd }
        : null}
      captureSpans={captureSpans}
      partlySynced={partlySynced}
      weather={observation?.weather}
      tempUnit={tempUnit}
      moonIllumination={observation?.note?.moonIllumination}
      onAllConditions={() => setConditionsOpen(true)}
    />
  );

  // One telescope with several optical trains still needs the chip, to say (and pick) which train shot the night.
  const telescopeChip = showTelescopeUI || (telescopeForObs?.opticalConfigs?.length ?? 0) >= 2 ? telescopeForObs : null;
  const train = opticsLabel(observation?.optics);
  const metric = (key: string) => captureMetrics.find(m => m.key === key);
  const stats = ['integration', 'frames', 'exposure', 'subs'].flatMap(key => {
    const m = metric(key);
    if (!m || (key === 'integration' && disc)) return [];
    return [key === 'subs' ? { ...m, label: t('observationDetail.nightPage.inLibrary') } : m];
  });
  const fact = (label: string, value: string | null | undefined) => (value ? [{ label, value }] : []);
  const fromGps = !!observation && observation.siteId === null && !observation.matchedSite && observation.fileCoordinatesSource === 'exif';
  const placeFacts = [
    ...fact(t('observationDetail.nightPage.site'), locationName ?? (fromGps ? t('observationDetail.observedFromPanel.fromTelescopeGps') : null)),
    ...fact(t('observationDetail.nightPage.telescope'), telescopeForObs?.name),
    ...fact(t('observationDetail.nightPage.focalLength'), train),
    ...fact(t('observationDetail.nightFacts.gear'), hardware.join(' · ')),
    ...fact(t('observationDetail.captureMetrics.filter'), nightFilters.join(', ')),
    ...fact(t('observationDetail.captureMetrics.gain'), metric('gain')?.value),
    ...fact(t('observationDetail.nightPage.sensorTemp'), metric('sensor')?.value),
  ];

  const heroPicture: SharedPicture | null = effectiveProcessedImage
    ? {
      path: effectiveProcessedImage.path,
      fileName: effectiveProcessedImage.originalName,
      originalUrl: effectiveProcessedImage.url,
      sources: burnSources({ url: effectiveProcessedImage.url, name: effectiveProcessedImage.originalName }, effectiveProcessedImage.previewUrl),
      objectId, objectName: displayName, date: effectiveProcessedImage.date ?? date, isProcessed: true,
    }
    : heroFile && !heroIsFits
      ? {
        path: heroFile.path,
        fileName: heroFile.name,
        originalUrl: heroFile.downloadUrl,
        sources: burnSources({ url: heroFile.downloadUrl, name: heroFile.name }, previewSrcFor(heroFile)),
        objectId, objectName: displayName, date, isProcessed: false,
      }
      : null;
  const nightFileFilters = namedFileFilters(subFrames.map(f => f.filter));
  const shareItems: ShareMenuItem[] = [
    ...(heroPicture ? [{ id: 'picture', icon: Share2, label: t('observationDetail.nightPage.sharePicture'), title: t('observationDetail.nightPage.sharePictureTitle'), onSelect: () => setShareOpen(true) }] : []),
    {
      id: 'print', icon: Printer, label: t('observationDetail.hero.print'), title: t('observationDetail.nightPage.printTitle', sun),
      onSelect: () => navigate(`/print/night/${encodeURIComponent(objectId)}/${encodeURIComponent(date)}`),
    },
  ];
  const sectionHeading = `text-xs font-medium ${isDark ? 'text-slate-400' : 'text-slate-500'}`;
  const fitsCount = fitsFiles.length + stacks.length;
  const fitsOpen = fitsPicked ?? imageFiles.length + finishedImages.length === 0;
  const FoldIcon = fitsOpen ? ChevronDown : ChevronRight;
  const processedGrid = (featured: boolean) => (
    <ProcessedImagesGrid
      processedImages={finishedImages}
      origins={pictureSeconds}
      featured={featured}
      compareMode={compareMode}
      compareItems={compareItems}
      toggleCompareItem={toggleCompareItem}
      openProcessedGallery={openProcessedGallery}
      sessionImagePath={effectiveProcessedImage?.path}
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
      onUploadClick={() => addImage?.()}
      onDropFile={file => { setPendingUploadFile(file); setShowUploadModal(true); }}
    />
  );
  /** `from` is where these files start in the viewer's list. */
  const fileGrid = (list: SessionFile[], from: number, withStacks: ProcessedImage[], page: number, setPage: React.Dispatch<React.SetStateAction<number>>) => (
    <SessionFileGrid
      files={list}
      stacks={withStacks}
      onOpenStack={index => { setGallerySource({ kind: 'stacks' }); setGalleryIndex(index); setGalleryOpen(true); }}
      onDeleteStack={setConfirmDeleteProcessedId}
      galleryPage={page}
      setGalleryPage={setPage}
      compareMode={compareMode}
      compareItems={compareItems}
      toggleCompareItem={toggleCompareItem}
      heroPath={heroPath}
      handleSetSessionImage={handleSetSessionImage}
      settingSessionImage={settingSessionImage}
      imageFavoriteSet={imageFavoriteSet}
      onToggleFavorite={(imagePath, isFavorite) => imageFavoriteMutation.mutate({ imagePath, isFavorite })}
      openGallery={index => openGallery(from + index)}
      isAdmin={isAdmin}
      onMarkProcessed={setConfirmMarkProcessedPath}
      draggingPath={draggingPath}
      onDragPathChange={setDraggingPath}
    />
  );
  const addImage = isAdmin ? () => { setPendingUploadFile(null); setShowUploadModal(true); } : null;
  // The crown marks the picture the banner shows. That is a finished one when there is one, and then no telescope
  // picture carries it.
  const heroPath = (effectiveProcessedImage ?? heroFile ?? stackedFits)?.path;

  if (failedQueries([observationQuery]).length > 0) {
    return (
      <div className="max-w-xl mx-auto pt-20 text-center">
        {isNotFound(observationQuery.error) ? (
          <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            {t('observationDetail.page.loadFailed')}
          </p>
        ) : (
          <QueryFailure queries={[observationQuery]} />
        )}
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
        stepper={<NightStepper objectId={objectId} nights={neighbors} />}
        telescope={telescopeChip}
        telescopeLabel={[telescopeForObs?.name, train].filter(Boolean).join(', ') || null}
        filter={metric('filter')?.value ?? null}
        telescopes={telescopes}
        optics={observation?.optics}
        isAdmin={isAdmin}
        stats={stats}
        accent={accent}
        sidePanel={nightPanel}
        onOpenNotes={observation && (isAdmin || !!existingNote) ? () => setNotesModalOpen(true) : null}
        note={existingNote?.notes?.trim() || null}
        nextStep={nextStep}
        stack={openStack && step !== 'stack' ? { label: t('stacking.stack'), run: openStack } : null}
        onGetFrames={getFrames && telescopeOnline && subFrames.length === 0 && !!stackedByTelescope ? getFrames : null}
        share={shareItems}
        onExport={!exportIsNext && isAdmin && !wide && subFrames.length > 0 ? () => setExportOpen(true) : null}
        emptyTabActions={disc && isAdmin ? {
          syncSubframes: subFrames.length === 0 && objectId && date ? { run: () => openSync(objectId, date), online: telescopeOnline } : null,
          addProcessed: finishedImages.length === 0 ? () => { setPendingUploadFile(null); setShowUploadModal(true); } : null,
        } : undefined}
        onMove={observation && isAdmin ? () => setShowMoveModal(true) : null}
        onDelete={observation && isAdmin ? () => setShowDeleteModal(true) : null}
        filterOverride={observation?.filterOverride}
        fileFilters={observation && (subFrames.length > 0 || observation.filterOverride) ? nightFileFilters : undefined}
      />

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

      {/* The tab row is held with the content: on a phone it is taller while it carries the image controls. */}
      <div ref={tabsSectionRef} style={tabHold}>
        <ObservationTabs
          hideEmpty={disc}
          active={activeTab}
          onChange={pickTab}
          onDropFileOnProcessed={isAdmin ? handleMarkFileAsProcessed : undefined}
          dragActive={draggingPath !== null}
          trailing={activeTab === 'images' || activeTab === 'processed' ? (
            <PictureTools
              compareMode={compareMode}
              onToggleCompareMode={compareMode ? exitCompareMode : imageFiles.length + finishedImages.length > 1 ? () => setCompareMode(true) : null}
              onAddImage={addImage}
            />
          ) : undefined}
          counts={{
            images: allCount,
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
          <div className="xl:grid xl:grid-cols-[minmax(0,1fr)_22.5rem] xl:items-start xl:gap-4">
            {/* Sticky only in a window tall enough to show them all, as on the object page. */}
            <div className="mb-4 grid grid-cols-1 items-start gap-2 sm:grid-cols-2 xl:col-start-2 xl:row-start-1 xl:mb-0 xl:grid-cols-1 xl:gap-3 xl:[@media(min-height:52rem)]:sticky xl:[@media(min-height:52rem)]:top-20">
              {!disc && (
                <FramesCard
                  objectId={objectId}
                  inLibrary={subFrames.length}
                  stacked={stackedByTelescope}
                  librarySec={librarySec}
                  queue={reviewQueue}
                  failed={reviewFailed}
                  isAdmin={isAdmin}
                  canStack={openStack !== null}
                  telescopeOnline={telescopeOnline}
                />
              )}
              {!disc && <NightProjectsCard objectId={objectId} objectName={displayName} date={date} isAdmin={isAdmin} />}
              {observation && (
                <PlaceCard
                  facts={placeFacts}
                  site={{
                    objectId,
                    date,
                    siteId: observation.siteId,
                    coordinates: observation.coordinates,
                    fileCoordinates: observation.fileCoordinates,
                    fileCoordinatesSource: observation.fileCoordinatesSource ?? null,
                    fileElevationM: observation.fileElevationM ?? null,
                    matchedSite: observation.matchedSite ?? null,
                    locationName,
                    isAdmin,
                  }}
                />
              )}
            </div>
            <div className="min-w-0 space-y-6 xl:col-start-1 xl:row-start-1">
              {finishedImages.length > 0 && (
                <section aria-label={t('library:objectMedia.featured.title')} className="space-y-2">
                  <div className="flex items-center gap-2">
                    <h3 className={sectionHeading}>{t('library:objectMedia.featured.title')}</h3>
                    {finishedImages.length > FEATURED_MAX && (
                      <button
                        type="button"
                        onClick={() => pickTab('processed')}
                        className={`rounded-lg text-xs font-medium hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${isDark ? 'text-accent-400' : 'text-accent-600'}`}
                      >
                        {t('library:objectMedia.featured.seeAll', { count: finishedImages.length })}
                      </button>
                    )}
                  </div>
                  {processedGrid(true)}
                </section>
              )}
              {allCount === 0 && <p className={`py-8 text-center text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('observationDetail.sessionFileGrid.empty')}</p>}
              {/* A night with one or two pictures shares its row with the object's other nights. */}
              <div className={imageFiles.length > 0 && imageFiles.length <= 2 && otherNights.length > 0 ? 'grid gap-6 lg:grid-cols-2' : 'space-y-6'}>
                {imageFiles.length > 0 && (
                  <section aria-label={t('observationDetail.nightPage.fromThisNight', sun)} className="min-w-0 space-y-2">
                    <h3 className={sectionHeading}>{t('observationDetail.nightPage.fromThisNight', sun)}</h3>
                    {fileGrid(imageFiles, 0, [], galleryPage, setGalleryPage)}
                  </section>
                )}
                <OtherNights objectId={objectId} objectName={displayName} nights={otherNights} max={imageFiles.length > 0 && imageFiles.length <= 2 ? 2 : 5} />
              </div>
              {fitsCount > 0 && (
                <section aria-label={t('observationDetail.nightPage.fitsFiles', { count: fitsCount })}>
                  <button
                    type="button"
                    onClick={() => setFitsPicked(!fitsOpen)}
                    aria-expanded={fitsOpen}
                    className={`-ml-2 inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
                      isDark ? 'text-slate-300 hover:text-slate-100' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <FoldIcon className="h-4 w-4" aria-hidden="true" />
                    {t('observationDetail.nightPage.fitsFiles', { count: fitsCount })}
                  </button>
                  {fitsOpen && <div className="pt-2">{fileGrid(fitsFiles, imageFiles.length, stacks, fitsPage, setFitsPage)}</div>}
                </section>
              )}
            </div>
          </div>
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
          onExport={exportInstead}
          status={stackProgress(true)}
          onOpenSync={() => objectId && date && openSync(objectId, date)}
          onFramesDeleted={() => {
            queryClient.invalidateQueries({ queryKey: ['observation', objectId, date] });
            queryClient.invalidateQueries({ queryKey: ['observation-files', objectId, date] });
          }}
        />
        )}

        {activeTab === 'processed' && processedGrid(false)}

        </div>
      </div>

      {conditionsOpen && (
        <CardDialog title={t('observationDetail.conditionsPanel.title')} onClose={() => setConditionsOpen(false)}>
          <ConditionsPanel bare weather={observation?.weather} sky={observation?.note} tempUnit={tempUnit} night={date} siteId={observation?.siteId ?? null} />
        </CardDialog>
      )}
      {shareOpen && heroPicture && <ShareDialog picture={heroPicture} onClose={() => setShareOpen(false)} />}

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
        <StackModal objectId={objectId} objectName={displayName} initialNights={stackOpen.nights} initialStackId={stackOpen.stackId} initialCombineGains={stackOpen.combineGains} onClose={() => setStackOpen(null)} />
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
