import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  Clock, Download, FileCode, FileImage, MoreHorizontal, Pencil, Plus, RotateCcw, Star, Trash2,
} from 'lucide-react';
import { deleteLibraryFile } from '../lib/api/library';
import { isLinkedPath } from '../lib/linkedPaths';
import { FitsViewer } from './FitsViewer';
import { FitsThumbnail } from './FitsThumbnail';
import { ConfirmModal } from './ConfirmModal';
import { Tip } from './ui/Tip';
import { ImageHistoryPanel } from './gallery/ImageHistoryPanel';
import type { SessionFile, ProcessedImage } from '../types';
import { previewSrcFor, thumbSrcFor, canPreviewImage } from '../lib/sessionImageSrc';
import { isRenderableProcessed, isFitsProcessed } from '../lib/processedFormats';
import type { OverwriteTarget } from './ImageEditorModal';
import { LightboxFrame, LightboxPane } from './lightbox/LightboxFrame';
import { LightboxImage } from './lightbox/LightboxImage';
import { useZoomPan } from './lightbox/useZoomPan';
import { useFullPicture } from '../hooks/useFullPicture';
import { zoomControlsFromPan, useFitsZoomControls } from './lightbox/zoomControls';
import { useLightboxKeys } from './lightbox/useLightboxKeys';
import { useAdjacentPreload } from './lightbox/useAdjacentPreload';
import { prefetchFits, fitsFrameSizeQuery } from './lightbox/prefetchFits';
import { ShareDialog } from './lightbox/ShareDialog';
import { burnSources } from '../lib/annotateBurn';
import { useAnnotatedExport } from './lightbox/useAnnotatedExport';
import { useViewerMark, type ViewerMarkAction } from './lightbox/useViewerMark';
import { useProcessItem } from './lightbox/useProcessItem';
import { sessionFileMeta, processedImageMeta, formatTimestamp } from './lightbox/itemMeta';
import { AnnotationOverlay } from './lightbox/AnnotationOverlay';
import { AnnotateToggle, FavoriteButton, ReviewActions, ShareButton } from './lightbox/LightboxActions';
import { DetailsButton } from './lightbox/ViewerButtons';
import { LightboxZoomPill } from './lightbox/LightboxZoomPill';
import { StretchSlider } from './lightbox/StretchSlider';
import { LightboxMenu, type LightboxMenuItem } from './lightbox/LightboxMenu';
import { LightboxInfoPanel, type InfoRow } from './lightbox/LightboxInfoPanel';
import { LB_ICON_BTN } from './lightbox/chrome';
import { AnnotationDock } from './lightbox/AnnotationDock';
import { useDockReserve } from './lightbox/dockReserve';
import { fadesEstimate, zoomRatio } from '../lib/annotateFade';
import { AnnotationInfoCard } from './lightbox/AnnotationInfoCard';
import { useImageAnnotations } from './lightbox/useImageAnnotations';
import type { ThumbEntry } from './lightbox/LightboxThumbStrip';
import { ReviewFinished } from './lightbox/ReviewFinished';
import { formatDate, formatNumber } from '../lib/formatLocale';
import { dateFromKey } from '../lib/nightWindow';
import { albumTarget, openAddToAlbum } from './share/albumPictures';

/** What the viewer needs to know about one frame to show its verdict and act on it. */
export interface GalleryFrameVerdict {
  /** A night that is never graded: show no score and no "not measured". */
  ungraded?: boolean;
  /** False for a frame the analyzer never read, or could not read. */
  measured: boolean;
  score: number | null;
  grade: 'good' | 'fair' | 'bad' | null;
  flags: string[];
  /** Why each flag was raised, in the display language. Shown as the tooltip of its chip. */
  flagReasons?: Record<string, string>;
  /** Why the frame could not be read. A graded frame says what is wrong on its chips instead. */
  reason: string | null;
}

/** The review surface's side of the viewer: one object, built by the frame list. */
export interface GalleryFrameReview {
  stateFor: (path: string) => 'keep' | 'reject' | null;
  /**
   * Apply a decision. `null` goes back to following the grade. Resolves false when the server did
   * not take it, so the viewer can stay on the frame and say so.
   */
  decide: (path: string, which: 'keep' | 'reject' | null) => Promise<boolean>;
  /** Undo the last decision made in this viewer. */
  undo: () => void;
  /** Delete this frame through the list's one confirmation dialog. */
  deleteFrame: (path: string) => void;
  verdictFor: (path: string) => GalleryFrameVerdict | null;
  /** Grades of the frames after this one, at most five. */
  upcomingFor: (path: string) => Array<'good' | 'fair' | 'bad' | null>;
  /** True once nothing is left to decide, so the viewer can say the queue is finished. */
  allDecided: boolean;
  /** Frames still waiting for a decision. */
  toDecide?: number;
  /** What the night came to, for the card shown when the last decision lands. */
  finish?: {
    total: number;
    kept: number;
    rejected: number;
    /** Kept frames the analyzer graded bad. */
    keptBad: number;
    /** Stacking export for this night, when the page offers one. */
    onExport?: () => void;
    /** The queue to go on to, when the page has one. The viewer closes first. */
    next?: { label: string; onNext: () => void };
  };
}

export type GalleryItem =
  | { kind: 'file'; file: SessionFile }
  | { kind: 'processed'; img: ProcessedImage };

interface Props {
  isOpen: boolean;
  items: GalleryItem[];
  defaultIndex: number;
  objectId: string;
  date: string;
  isAdmin: boolean;
  onClose: () => void;
  onEditImage: (url: string, name: string, kind: 'telescope' | 'processed', overwriteTarget?: OverwriteTarget) => void;
  onHeaderFileClick?: (file: SessionFile) => void;
  onSetAsGallery: (img: ProcessedImage) => void;
  onDeleteProcessed: (id: string) => void;
  settingGalleryId: string | null;
  deletingProcessedId: string | null;
  /** Object display name, used to give the header a real title. */
  objectName?: string;
  /** Hides the Edit action. For a caller with no working onEditImage handler
   *  (e.g. an object-level aggregate view spanning many/no sessions, where
   *  "edit and save back into session X" doesn't have a single X to target)
   *  rather than wiring a handler that would silently do nothing. */
  hideEditButton?: boolean;
  /**
   * Reviewing a night's frames. Only set by the frame list; every other caller leaves it off, and
   * then neither the keys nor the buttons appear.
   *
   * `K` / `X` decide and move to the next frame, `Shift` with either stays on it, and `Z` puts the
   * last decision back. The buttons in the toolbar decide and stay, because a click is deliberate.
   */
  frameReview?: GalleryFrameReview;
  /** The mark or unmark as processed move for the item with this library path, or null when it has none. */
  markActionFor?: (path: string) => ViewerMarkAction | null;
  /** Favoriting a still picture, by library path. Omit to hide the heart. */
  favorite?: { isFavorite: (path: string) => boolean; toggle: (path: string, next: boolean) => void };
}

/** True for a FITS frame, whether a raw session file or a processed restack. */
function isFitsItem(it: GalleryItem): boolean {
  return it.kind === 'file' ? it.file.type === 'fits' : isFitsProcessed(it.img.originalName);
}

/** Identity of an item across a refetch: a file keeps its library path, a processed image its row id. */
function itemKey(it: GalleryItem): string {
  return it.kind === 'file' ? `file:${it.file.path}` : `processed:${it.img.id}`;
}

/** `<img>` src for an item, or null when the format cannot be rendered.
 *  A processed image can be a FITS restack or a stored-only deliverable
 *  (XISF, PSD, RAW) same as a raw session file can — those get routed to
 *  the FITS viewer or the "no preview" card below instead of an `<img>`. */
function displaySrc(item: GalleryItem): string | null {
  if (item.kind === 'processed') {
    if (!isRenderableProcessed(item.img.originalName)) return null;
    // Bounded preview tier for display; `img.url` (the raw original, often the
    // largest file in the library) stays the Download / Share target.
    return item.img.previewUrl ?? item.img.url;
  }
  if (item.file.type === 'fits') return null;
  if (!canPreviewImage(item.file)) return null;
  return previewSrcFor(item.file);
}

/** The server-rendered picture of a FITS frame, which the viewer shows before (and often instead of) the real frame. */
function fitsPreviewSrc(item: GalleryItem): string | null {
  if (!isFitsItem(item)) return null;
  const url = item.kind === 'file' ? item.file.previewUrl : item.img.previewUrl;
  // The viewer's own darker sky, so the picture does not change when the real frame replaces it.
  return url ? `${url}&look=viewer` : null;
}

export function GalleryModal({
  isOpen,
  items,
  defaultIndex,
  objectId,
  date,
  isAdmin,
  onClose,
  onEditImage,
  onHeaderFileClick,
  onSetAsGallery,
  onDeleteProcessed,
  settingGalleryId,
  deletingProcessedId,
  objectName,
  hideEditButton,
  frameReview,
  markActionFor,
  favorite,
}: Props) {
  const { t } = useTranslation('library');
  const queryClient = useQueryClient();

  // Snapshot of `items` taken on open, so deletions can be reflected without
  // waiting for the parent's query to refetch.
  const [localItems, setLocalItems] = useState<GalleryItem[]>([]);
  const [index, setIndex] = useState(0);
  const [pendingDelete, setPendingDelete] = useState<GalleryItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  // Synchronous re-entry guard for confirmDelete: two clicks in one tick land
  // before the `deleting` state commits, but a ref updates immediately.
  const deletingRef = useRef(false);
  const [shareOpen, setShareOpen] = useState(false);
  if (!isOpen && shareOpen) setShareOpen(false);
  const [status, setStatus] = useState<string | null>(null);
  // AstroBin-style fullscreen. Left on across navigation (paging through a
  // session while fullscreen should stay fullscreen), reset only when the
  // whole viewer closes, via the same open-transition snapshot below.
  const [immersive, setImmersive] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  if (!isOpen && helpOpen) setHelpOpen(false);
  // The details card (object, date, dimensions, file), the same one the image viewer uses.
  const [infoOpen, setInfoOpen] = useState(false);
  if (!isOpen && infoOpen) setInfoOpen(false);
  // The picture's prior states, from the more menu. Shown only when the item carries
  // history, so the menu never carries an empty promise.
  const [historyOpen, setHistoryOpen] = useState(false);
  if (!isOpen && historyOpen) setHistoryOpen(false);
  // The queue finishing while the viewer is open: the last decision lands, and the viewer says it is done. Opening on a
  // night that is already decided shows nothing, and undoing a decision takes the card away.
  const allDecidedNow = !!frameReview?.allDecided;
  const [seenDecided, setSeenDecided] = useState(allDecidedNow);
  const [finished, setFinished] = useState(false);
  if (allDecidedNow !== seenDecided) {
    setSeenDecided(allDecidedNow);
    setFinished(isOpen && allDecidedNow);
  }
  if (!isOpen && finished) setFinished(false);
  // Object rings and names over the picture; stays on while paging.
  const [annotate, setAnnotate] = useState(false);

  const statusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flash = useCallback((msg: string | null) => {
    if (statusTimer.current) clearTimeout(statusTimer.current);
    setStatus(msg);
    if (msg) statusTimer.current = setTimeout(() => setStatus(null), 3000);
  }, []);
  useEffect(() => () => { if (statusTimer.current) clearTimeout(statusTimer.current); }, []);

  // Snapshot on the open transition only. Re-snapshotting whenever `items`
  // changes identity would discard local deletions mid-session.
  const [wasOpen, setWasOpen] = useState(false);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      // The viewer pages through one kind only: opening a rendered image
      // never steps onto a FITS frame, and opening a FITS frame stays among
      // the FITS frames.
      const opened = items[defaultIndex];
      const group = opened ? isFitsItem(opened) : null;
      const scoped = group === null ? items : items.filter(it => isFitsItem(it) === group);
      setLocalItems(scoped);
      setIndex(opened ? Math.max(0, scoped.indexOf(opened)) : defaultIndex);
      setPendingDelete(null);
      setStatus(null);
      setImmersive(false);
    }
  }

  /**
   * Take the refreshed copy of any item still in the snapshot.
   *
   * Saving an edit in place keeps the picture's path but changes the server's
   * URL stamps (the `?v=<mtime>` on its download, thumbnail and preview
   * addresses). The parent refetches after a save, and this is what lets the
   * viewer stay open on the picture it was showing and swap in the new pixels.
   * Items deleted during this session are never re-added, because only entries
   * already in the snapshot can be replaced.
   */
  const latestByKey = useMemo(() => new Map(items.map(i => [itemKey(i), i])), [items]);
  const shownItems = useMemo(
    () => localItems.map(li => latestByKey.get(itemKey(li)) ?? li),
    [localItems, latestByKey],
  );

  const item = shownItems[index];
  const isFits = item
    ? item.kind === 'file' ? item.file.type === 'fits' : isFitsProcessed(item.img.originalName)
    : false;
  const noPreview = item
    ? item.kind === 'file'
      ? !isFits && !canPreviewImage(item.file)
      : !isFits && !isRenderableProcessed(item.img.originalName)
    : false;

  // What the preview on screen is a copy of: zoom and Details go by the file, and its own pixels are fetched on zoom.
  const fullPicture = useFullPicture(isOpen && item && !isFits && !noPreview
    ? item.kind === 'file'
      ? { name: item.file.name, path: item.file.path, url: item.file.downloadUrl, previewUrl: item.file.previewUrl }
      : { name: item.img.originalName, path: item.img.path, url: item.img.url, previewUrl: item.img.previewUrl }
    : null);
  const zp = useZoomPan(index, fullPicture.size);
  const annotatePath = item && !isFits && !noPreview
    ? (item.kind === 'file' ? item.file.path : item.img.path)
    : null;
  const annotations = useImageAnnotations(annotatePath, annotate, isAdmin);
  const selectedAnnotation = annotations.visibleData?.annotations.find(a => a.id === annotations.selectedId) ?? null;
  const dock = useDockReserve();
  // The tile is hidden once a zoomed picture leaves it no room, which is exactly when an estimate starts to look wrong,
  // so the first time the rings fade the reason is said once, as a brief notice.
  const estimateFaded = annotate && annotations.data?.quality === 'approximate'
    && fadesEstimate('approximate', zoomRatio(zp.zoom, zp.fitZoom));
  const wasFaded = useRef(false);
  useEffect(() => {
    if (estimateFaded && !wasFaded.current) flash(t('annotate.zoomedToast'));
    wasFaded.current = estimateFaded;
  }, [estimateFaded, flash, t]);
  const fits = useFitsZoomControls();
  const imageZoom = useMemo(() => zoomControlsFromPan(zp), [zp]);

  /**
   * Shape of the decoded FITS frame, so the panel can size itself to a raw
   * frame the same way it does to a JPG.
   *
   * Without this, stepping from a stack to the sub-frame it came from snapped
   * the whole viewer from portrait-width to full width, even though both
   * frames came off the same sensor and are the same shape. Not cleared on
   * navigation: `LightboxFrame` holds the last known shape until a new one
   * arrives, and clearing here would reintroduce the snap it prevents.
   */
  const [fitsAspect, setFitsAspect] = useState<number | null>(null);
  // The frame's pixel size as well, so the Details card can name it without reading the header again.
  const [fitsNatural, setFitsNatural] = useState<{ w: number; h: number } | null>(null);
  const noteFitsSize = useCallback((w: number, h: number) => {
    setFitsAspect(h > 0 ? w / h : null);
    setFitsNatural(w > 0 && h > 0 ? { w, h } : null);
  }, []);

  // Reset the FITS controls when moving between frames, the same way the image
  // engine resets itself. Done during render so a new frame is never drawn for
  // a frame at the previous one's zoom and stretch.
  const [seenIndex, setSeenIndex] = useState(index);
  if (seenIndex !== index) {
    setSeenIndex(index);
    fits.reset();
  }

  // A FITS frame's neighbors are warmed through their previews, which is all the viewer shows until zoom or stretch asks for more.
  const srcs = useMemo(() => shownItems.map(it => displaySrc(it) ?? fitsPreviewSrc(it)), [shownItems]);
  useAdjacentPreload(srcs, index);

  // The viewer lays a preview out from its frame's size, which comes from the header, so the neighbors' are fetched now.
  useEffect(() => {
    if (!isOpen) return;
    for (const i of [index + 1, index - 1]) {
      const it = shownItems[i];
      if (!it || !fitsPreviewSrc(it)) continue;
      const path = it.kind === 'file' ? it.file.path : it.img.path;
      if (path) void queryClient.prefetchQuery(fitsFrameSizeQuery(path));
    }
  }, [isOpen, index, shownItems, queryClient]);

  // A FITS frame with no preview is not an image the browser can warm, so its neighbors are downloaded, parsed and
  // prepared here. Held back a moment so the frame being shown gets the first go at the CPU.
  const stretchNow = fits.stretch;
  useEffect(() => {
    if (!isOpen) return;
    const urls = [index + 1, index - 1].flatMap(i => {
      const it = shownItems[i];
      if (!it) return [];
      if (fitsPreviewSrc(it)) return [];
      if (it.kind === 'file') return it.file.type === 'fits' ? [it.file.downloadUrl] : [];
      return isFitsProcessed(it.img.originalName) ? [it.img.url] : [];
    });
    if (urls.length === 0) return;
    const timer = window.setTimeout(() => prefetchFits(queryClient, urls, stretchNow), 300);
    return () => window.clearTimeout(timer);
  }, [isOpen, index, shownItems, queryClient, stretchNow]);

  const navigate = useCallback((dir: -1 | 1) => {
    setIndex(prev => {
      const next = prev + dir;
      return next < 0 || next >= shownItems.length ? prev : next;
    });
  }, [shownItems.length]);

  const src = item ? displaySrc(item) : null;
  // Fullscreen + the hover magnifier only make sense for the plain-image
  // path (LightboxPane/LightboxImage/useZoomPan) — the FITS canvas viewer
  // has its own zoom engine and fills the panel in the same way.
  const canGoImmersive = isFits || (!noPreview && !!src);
  const fileName = item ? (item.kind === 'file' ? item.file.name : item.img.originalName) : '';
  const meta = item
    ? (item.kind === 'file' ? sessionFileMeta(item.file, objectName) : processedImageMeta(item.img))
    : { title: '', detail: '', summary: '' };

  const downloadUrl = item
    ? (item.kind === 'file' ? item.file.downloadUrl : item.img.url)
    : '';

  const openShare = useCallback(() => setShareOpen(true), []);

  const handleDownload = useCallback(() => {
    if (!downloadUrl) return;
    const a = document.createElement('a');
    a.href = downloadUrl;
    a.download = fileName;
    a.click();
  }, [downloadUrl, fileName]);

  const exporter = useAnnotatedExport({
    data: annotate ? annotations.visibleData : undefined,
    original: item && downloadUrl ? { url: downloadUrl, name: fileName } : null,
    previewUrl: src,
    title: meta.title,
    plainDownload: handleDownload,
    plainShare: openShare,
    flash,
  });

  /**
   * Removes the item at `index` from the local list and lands on a sensible
   * neighbor.
   *
   * There used to be two hand-rolled copies of this, one per file type, and
   * they disagreed: the FITS branch closed the viewer when a single item was
   * left rather than showing it. Processed images had no local removal at all,
   * so deleting one left it on screen with a dead thumbnail until close.
   */
  const removeCurrent = useCallback(() => {
    setLocalItems(prev => {
      const next = prev.filter((_, i) => i !== index);
      if (next.length === 0) onClose();
      return next;
    });
    setIndex(prev => Math.max(0, Math.min(prev, shownItems.length - 2)));
  }, [index, shownItems.length, onClose]);

  const confirmDelete = useCallback(async () => {
    // Re-entry guard: the confirm dialog stays mounted through the request, so a
    // double-click otherwise fires two DELETEs and runs removeCurrent() twice,
    // splicing by a stale index and evicting the neighboring (still-present)
    // frame from the strip.
    if (deletingRef.current) return;
    const target = pendingDelete;
    if (!target) return;
    deletingRef.current = true;
    setDeleting(true);
    try {
      if (target.kind === 'file') {
        await deleteLibraryFile(target.file.path, { deleteLinked: isLinkedPath(target.file.path) });
        queryClient.invalidateQueries({ queryKey: ['observation-files', objectId, date] });
        queryClient.invalidateQueries({ queryKey: ['observation', objectId, date] });
        // The object's file counts and hero thumbnail are derived from this
        // list, so they go stale too. The old code never invalidated it.
        queryClient.invalidateQueries({ queryKey: ['library-objects'] });
      } else {
        onDeleteProcessed(target.img.id);
      }
      setPendingDelete(null);
      removeCurrent();
    } catch (err) {
      flash(err instanceof Error ? err.message : t('galleryModal.deleteFailed'));
      setPendingDelete(null);
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  }, [pendingDelete, queryClient, objectId, date, onDeleteProcessed, removeCurrent, flash, t]);

  // Review keys and buttons act on a raw session frame only, and only for an administrator (the server refuses others).
  const reviewPath = frameReview && isAdmin && item?.kind === 'file' ? item.file.path : null;
  const reviewState = reviewPath && frameReview ? frameReview.stateFor(reviewPath) : null;
  const reviewVerdict = reviewPath && frameReview ? frameReview.verdictFor(reviewPath) : null;
  const reviewUpcoming = reviewPath && frameReview ? frameReview.upcomingFor(reviewPath) : undefined;

  /**
   * One decision, then on to the next frame unless the person asked to stay. The step happens here
   * rather than in the list so the viewer keeps its own place: it holds the index, the list only
   * holds the rows.
   *
   * Only one decision runs at a time. A second key press while the first is still being saved would
   * otherwise hit the same frame and then step forward again, skipping the next frame unmarked. A press
   * made meanwhile waits and lands on the frame that comes up, so quick work is not lost.
   */
  const deciding = useRef(false);
  type Press = { which: 'keep' | 'reject'; stay: boolean };
  const waiting = useRef<Press[]>([]);
  const decide = useCallback(async (which: 'keep' | 'reject', stay: boolean) => {
    if (!reviewPath || !frameReview) return;
    if (deciding.current) { waiting.current.push({ which, stay }); return; }
    deciding.current = true;
    try {
      let press: Press | undefined = { which, stay };
      while (press) {
        const saved = await frameReview.decide(reviewPath, press.which);
        if (!saved) {
          // Stay, so the frame on screen is the one that failed.
          waiting.current = [];
          flash(t('galleryModal.decisionFailed'));
          return;
        }
        // Moving on: what was pressed meanwhile belongs to the frame that comes up, and the effect below gives it.
        if (!press.stay && index < shownItems.length - 1) { navigate(1); return; }
        // Staying: the next press belongs to this frame, so it goes now, in the order it was made.
        press = waiting.current.shift();
      }
    } finally {
      deciding.current = false;
    }
  }, [reviewPath, frameReview, index, shownItems.length, navigate, flash, t]);
  // The frame that comes up takes the first press made while the last one was being saved, and the rest follow it.
  useEffect(() => {
    const [next, ...rest] = waiting.current;
    waiting.current = rest;
    if (!next || !reviewPath) { waiting.current = []; return; }
    void decide(next.which, next.stay);
    // Only a new frame on screen releases a waiting press.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewPath]);
  const mark = useViewerMark(
    item && markActionFor ? markActionFor(item.kind === 'file' ? item.file.path : item.img.path) : null, flash);
  const processItem = useProcessItem(!isAdmin || !item ? null
    : item.kind === 'processed' ? { name: item.img.originalName, recordId: item.img.id, path: item.img.path }
      : item.file.fileType === 'sub' ? null : { name: item.file.name, path: item.file.path });
  const canDelete = isAdmin && !!item;
  const busyDelete = deleting || (item?.kind === 'processed' && deletingProcessedId === item.img.id);

  // Edit and Share both need a decodable image in hand: Edit feeds the file into a canvas, Share fetches it as a
  // blob. A TIFF or 16-bit PNG can be neither, so those items get no such buttons.
  const shareable = !noPreview && !!src;
  const edit = item && isAdmin && shareable && !isFits && !hideEditButton
    ? () => onEditImage(
      item.kind === 'file' ? item.file.downloadUrl : item.img.url,
      fileName,
      item.kind === 'file' ? 'telescope' : 'processed',
      item.kind === 'file'
        ? (/\.jpe?g$/i.test(item.file.name) ? { kind: 'telescope', path: item.file.path } : undefined)
        : { kind: 'processed', id: item.img.id },
    )
    : undefined;
  // FITS has no heart in the object page's viewer either.
  const itemPath = item ? (item.kind === 'file' ? item.file.path : item.img.path) : null;
  const heart = favorite && itemPath && !isFits
    ? {
      isFavorite: favorite.isFavorite(itemPath),
      onToggle: () => favorite.toggle(itemPath, !favorite.isFavorite(itemPath)),
    }
    : undefined;

  useLightboxKeys({
    onPrev: () => navigate(-1),
    onNext: () => navigate(1),
    onFirst: () => setIndex(0),
    onLast: () => setIndex(shownItems.length - 1),
    // Escape backs out one level at a time: out of fullscreen first, then
    // out of the viewer, matching what Modal's own Escape/backdrop handling
    // does for the dialog itself (see LightboxFrame's effectiveOnClose).
    onClose: helpOpen
      ? () => setHelpOpen(false)
      : immersive
        ? () => setImmersive(false)
        : infoOpen
          ? () => setInfoOpen(false)
          : selectedAnnotation ? () => annotations.select(null) : onClose,
    onHelp: () => setHelpOpen(v => !v),
    onFit: isFits ? fits.controls.setFit : zp.setFit,
    onActualSize: isFits ? fits.controls.setActualSize : zp.setActualSize,
    onZoomIn: isFits ? fits.controls.zoomIn : imageZoom.zoomIn,
    onZoomOut: isFits ? fits.controls.zoomOut : imageZoom.zoomOut,
    // No rotate for FITS — it's a separate canvas engine with its own
    // (unrelated) sense of "up", and rotating a calibration frame view isn't
    // a thing anyone needs here. Nor for a format with no preview to rotate.
    onRotate: isFits || noPreview ? undefined : zp.rotate,
    onDownload: exporter.download,
    // In a review the list owns the one delete dialog, so the key goes there as the button does.
    onDelete: canDelete
      ? () => (reviewPath && frameReview ? frameReview.deleteFrame(reviewPath) : setPendingDelete(item))
      : undefined,
    onKeep: reviewPath ? (stay: boolean) => decide('keep', stay) : undefined,
    onReject: reviewPath ? (stay: boolean) => decide('reject', stay) : undefined,
    onUndo: reviewPath ? () => frameReview?.undo() : undefined,
    onEdit: edit,
    onToggleFavorite: heart?.onToggle,
    // Escape must reach the confirmation dialog, not tear down the viewer
    // underneath it.
    suspended: !!pendingDelete || exporter.asking || shareOpen || mark.asking,
  }, isOpen);

  const thumbs = useMemo<ThumbEntry[]>(() => shownItems.map(entry => {
    if (entry.kind === 'processed') {
      const img = entry.img;
      const renderable = isRenderableProcessed(img.originalName);
      const fits = !renderable && isFitsProcessed(img.originalName);
      return {
        key: img.id,
        label: img.title || img.originalName,
        content: renderable ? (
          <img src={img.thumbUrl ?? img.previewUrl ?? img.url} alt="" className="w-full h-full object-cover" loading="lazy" />
        ) : fits ? (
          <FitsThumbnail url={img.url} thumbUrl={img.thumbUrl ?? undefined} stretch={1.0} isDark />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-white/[0.06] text-white/40">
            <FileImage className="h-5 w-5" />
          </div>
        ),
      };
    }
    const f = entry.file;
    const thumbIsFits = f.type === 'fits';
    // `thumbSrcFor` falls back to the raw file when the server produced no
    // thumbnail. For a 100 MB float TIFF that fallback is the full original,
    // which is exactly the decode the preview gate exists to avoid, so the
    // check applies to strip tiles as well as the viewed item.
    const unrenderable = !thumbIsFits && !canPreviewImage(f);
    return {
      key: f.path,
      label: f.name,
      content: thumbIsFits ? (
        <FitsThumbnail url={thumbSrcFor(f)} thumbUrl={f.thumbUrl} stretch={1.0} isDark />
      ) : unrenderable ? (
        <div className="flex h-full w-full items-center justify-center bg-white/[0.06] text-white/40">
          <FileImage className="h-5 w-5" />
        </div>
      ) : (
        <img src={thumbSrcFor(f)} alt="" className="w-full h-full object-cover" loading="lazy" />
      ),
    };
  }), [shownItems]);

  // Decisions change as the person works, so the marks are laid on after the memo rather than rebuilding every tile.
  const reviewThumbs = !frameReview || !isAdmin
    ? thumbs
    : thumbs.map((entry, i) => {
        const entryItem = shownItems[i];
        return entryItem?.kind === 'file' ? { ...entry, mark: frameReview.stateFor(entryItem.file.path) } : entry;
      });

  if (!isOpen || !item) return null;

  // No header source exists for a processed FITS restack (only raw session files have one).
  const headerFile = isFits && item.kind === 'file' ? item.file : null;

  // The picture's prior states, when it has any: the same kind+key pair the editor
  // preview takes. Offered as the History action on the image row.
  const historyOwner = item.kind === 'file'
    ? { kind: 'telescope' as const, key: item.file.path }
    : { kind: 'processed' as const, key: item.img.id };
  const hasHistory = item.kind === 'file' ? !!item.file.hasHistory : !!item.img.hasHistory;

  // A view control, so it sits with the zoom at the foot of the picture rather than in the header.
  const stretchControl = isFits ? <StretchSlider value={fits.stretch} onChange={fits.setStretch} /> : null;

  const forAlbum = item.kind === 'processed'
    ? { ids: [item.img.id], title: item.img.title || item.img.originalName }
    : albumTarget({ path: item.file.path, name: item.file.name });

  // The image viewer's compact header: the file's own actions in a menu, a Details card beside the title.
  const menuItems: LightboxMenuItem[] = [
    ...(headerFile && onHeaderFileClick
      ? [{
        key: 'fits-header',
        label: t('galleryModal.fitsHeader'),
        icon: <FileCode className="h-4 w-4" />,
        onSelect: () => onHeaderFileClick(headerFile),
      }]
      : []),
    { key: 'download', label: t('imageViewer.download'), icon: <Download className="h-4 w-4" />, onSelect: exporter.download },
    ...(forAlbum
      ? [{
        key: 'album',
        label: t('imageViewer.addToAlbum'),
        icon: <Plus className="h-4 w-4" />,
        onSelect: () => openAddToAlbum(forAlbum),
      }]
      : []),
    ...processItem,
    ...mark.menuItems,
    ...(hasHistory
      ? [{
        key: 'history',
        label: t('imageViewer.history'),
        icon: <Clock className="h-4 w-4" />,
        onSelect: () => setHistoryOpen(true),
      }]
      : []),
    ...(reviewPath && frameReview && reviewState !== null
      ? [{
        key: 'follow-grade',
        label: t('galleryModal.followGrade'),
        icon: <RotateCcw className="h-4 w-4" />,
        onSelect: () => void frameReview.decide(reviewPath, null),
      }]
      : []),
    ...(isAdmin && item.kind === 'processed'
      ? [{
        key: 'gallery',
        label: t('objectDetail.processedSection.setAsGallery'),
        icon: <Star className="h-4 w-4" />,
        onSelect: () => onSetAsGallery(item.img),
        disabled: !!settingGalleryId,
      }]
      : []),
    ...(canDelete
      ? [{
        key: 'delete',
        label: t('objectDetail.processedSection.delete'),
        icon: <Trash2 className="h-4 w-4" />,
        // In a review the list owns the one delete dialog, so the viewer hands the frame back
        // to it rather than opening a second confirmation of its own.
        onSelect: () => (reviewPath && frameReview ? frameReview.deleteFrame(reviewPath) : setPendingDelete(item)),
        danger: true,
        disabled: busyDelete,
      }]
      : []),
  ];

  const headerActions = (
    <>
      {reviewPath && frameReview && (
        <ReviewActions
          hideFollowGrade
          review={{
            state: reviewState,
            // A click is deliberate: decide and stay, so the person sees the result on the frame.
            onKeep: () => void decide('keep', true),
            onReject: () => void decide('reject', true),
            onFollowGrade: () => frameReview.decide(reviewPath, null),
          }}
        />
      )}
      {annotatePath && (
        <AnnotateToggle active={annotate} quality={annotations.data?.quality ?? null} onToggle={() => setAnnotate(v => !v)} />
      )}
      {heart && <FavoriteButton {...heart} />}
      {edit && (
        <Tip text={t('galleryModal.editImage')} describe={false} className="inline-flex">
          <button type="button" onClick={edit} aria-label={t('galleryModal.editImage')} className={LB_ICON_BTN}>
            <Pencil className="h-4 w-4" />
          </button>
        </Tip>
      )}
      {shareable && !isFits && (
        <ShareButton onShare={exporter.share} />
      )}
      <DetailsButton open={infoOpen} onToggle={() => setInfoOpen(o => !o)} />
      <LightboxMenu
        alignRight
        label={t('lightboxFrame.moreActions')}
        trigger={<MoreHorizontal className="h-4 w-4" />}
        triggerClassName={LB_ICON_BTN}
        items={menuItems}
      />
    </>
  );

  const fitsWhen = item.kind === 'file'
    ? formatTimestamp(item.file.timestamp)
      ?? (item.file.date ? formatDate(dateFromKey(item.file.date), { dateStyle: 'long' }) : null)
    : formatTimestamp(item.img.uploadedAt)
      ?? (item.img.date ? formatDate(dateFromKey(item.img.date), { dateStyle: 'long' }) : null);
  // A still picture has its file's size (useFullPicture), a FITS frame from its header.
  const natural = isFits ? fitsNatural : zp.natural;
  // The page's observing night first: a frame taken after midnight carries the next calendar day. An object-level
  // viewer passes no date, so there the item's own is used.
  const nightKey = date || (item.kind === 'file' ? item.file.date : item.img.date);
  const when = !isFits && nightKey ? formatDate(dateFromKey(nightKey), { dateStyle: 'long' }) : fitsWhen;
  const infoRows: InfoRow[] = [
    { label: t('lightboxFrame.infoObject'), value: objectName || fileName },
    ...(when ? [{ label: t('lightboxFrame.infoDate'), value: when }] : []),
    { label: t('lightboxFrame.infoFile'), value: fileName, copyPathOf: item.kind === 'file' ? item.file.path : item.img.path },
    ...(natural
      ? [{ label: t('lightboxFrame.infoSize'), value: `${formatNumber(natural.w)} × ${formatNumber(natural.h)} px` }]
      : []),
  ];

  // A still is titled as the object page's viewer titles it: the object, then the night. A sub-frame keeps its name in
  // the header: keep or reject is decided there, and the name says which frame.
  const isSubFrame = item.kind === 'file' && item.file.fileType === 'sub';
  const asPicture = !isFits && !isSubFrame && !!objectName;
  const night = nightKey ? formatDate(dateFromKey(nightKey), { dateStyle: 'medium' }) : '';
  const title = asPicture ? (
    <Link
      to={`/object/${encodeURIComponent(objectId)}`}
      title={t('imageViewer.goTo', { name: objectName })}
      className="transition-colors hover:text-accent-400 hover:underline underline-offset-2"
    >
      {objectName}
    </Link>
  ) : meta.title;
  const subtitle = isSubFrame ? meta.detail : isFits ? meta.summary : !asPicture ? meta.detail : item.kind === 'processed' ? (
    <>
      <span className="mr-1.5 inline-block rounded-full bg-accent-500/15 px-2 py-px align-baseline text-[0.6875rem] font-semibold text-accent-300">
        {t('imageViewer.processedBadge')}
      </span>
      {night}
    </>
  ) : night;

  return (
    <>
      <LightboxFrame
        isOpen
        onClose={onClose}
        onEscape={helpOpen ? () => setHelpOpen(false) : infoOpen ? () => setInfoOpen(false) : selectedAnnotation ? () => annotations.select(null) : undefined}
        shortcuts={{ open: helpOpen, onToggle: () => setHelpOpen(v => !v), edit: !!edit, favorite: !!heart }}
        dialogTitle={t('imageViewer.dialogTitle', { name: meta.title })}
        title={title}
        subtitle={subtitle}
        compactHeader={headerActions}
        minPanelRem={isFits ? 44 : 40}
        verdict={reviewVerdict ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.75rem]">
            {reviewVerdict.ungraded ? null : reviewVerdict.measured ? (
              <>
                <span className={`font-semibold tabular-nums ${
                  reviewVerdict.grade === 'good' ? 'text-emerald-300' : reviewVerdict.grade === 'fair' ? 'text-amber-300' : 'text-red-300'
                }`}>
                  {reviewVerdict.score}
                </span>
                <span className="text-white/55">
                  {t(`observationDetail.frameAnalysisModal.grades.${reviewVerdict.grade}`, { ns: 'observations' })}
                </span>
              </>
            ) : (
              <span className="text-white/55">{t('galleryModal.notMeasured')}</span>
            )}
            {reviewVerdict.flags.map(flag => (
              <Tip
                key={flag}
                text={reviewVerdict.flagReasons?.[flag]}
                focusable
                below
                className="inline-flex cursor-help rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              >
                <span className="rounded-full bg-white/[0.08] px-2 py-0.5 text-[0.6875rem] text-white/70 ring-1 ring-inset ring-white/10">
                  {t(`observationDetail.frameAnalysisModal.flags.${flag}`, { ns: 'observations' })}
                </span>
              </Tip>
            ))}
            {reviewState !== null && (
              <span className={`rounded-full px-2 py-0.5 text-[0.6875rem] font-medium ring-1 ring-inset ${
                reviewState === 'keep'
                  ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/30'
                  : 'bg-red-500/15 text-red-300 ring-red-400/30'
              }`}>
                {t(`observationDetail.frameList.review.${reviewState}`, { ns: 'observations' })}
              </span>
            )}
          </div>
        ) : undefined}
        verdictNote={reviewVerdict && (reviewVerdict.reason || frameReview?.allDecided) ? (
          <>
            {reviewVerdict.reason && (
              // One or two lines, never a column: the strip is the panel's width and no more.
              <p className="line-clamp-2 max-w-[60rem] text-[0.6875rem] leading-snug text-white/55">{reviewVerdict.reason}</p>
            )}
            {frameReview?.allDecided && (
              <p className="text-[0.6875rem] font-medium text-emerald-300">{t('galleryModal.lastFrame')}</p>
            )}
          </>
        ) : undefined}
        upcoming={reviewUpcoming}
        remaining={reviewPath ? frameReview?.toDecide : undefined}
        reviewHints={!!reviewPath}
        index={index}
        count={shownItems.length}
        onPrev={() => navigate(-1)}
        onNext={() => navigate(1)}
        onSelectIndex={setIndex}
        immersive={canGoImmersive && immersive}
        onToggleImmersive={canGoImmersive ? () => setImmersive(v => !v) : undefined}
        zoomPill={isFits
          ? <LightboxZoomPill zoom={fits.controls} extra={stretchControl} onFullscreen={() => setImmersive(true)} />
          : !noPreview
            ? <LightboxZoomPill zoom={imageZoom} onFullscreen={canGoImmersive ? () => setImmersive(true) : undefined} />
            : undefined}
        thumbs={reviewThumbs}
        swipeDisabled={isFits ? !fits.controls.isFit : !zp.isFit}
        status={status}
        // The thumbnail, not `src`: blurring a 4000px stacked frame to nothing
        // is work the GPU does not need to do, and the tile is already cached.
        ambientSrc={noPreview || isFits
          ? null
          : item.kind === 'file' ? thumbSrcFor(item.file) : (item.img.previewUrl ?? item.img.url)}
        // Swapped when rotated a quarter turn, so the windowed panel's own
        // width tracks what's actually on screen, not the file's own shape.
        contentAspect={isFits
          ? fitsAspect
          : zp.natural
            ? (zp.rotation % 180 === 90 ? zp.natural.h / zp.natural.w : zp.natural.w / zp.natural.h)
            : null}
      >
        {noPreview ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4">
            <FileImage className="h-12 w-12 text-white/30" />
            <div className="space-y-1 text-center">
              <p className="text-sm font-medium text-white/80">{t('galleryModal.noPreviewTitle')}</p>
              <p className="text-xs text-white/50">
                {t('galleryModal.storedInFull', { fileName })}
              </p>
            </div>
            <a
              href={downloadUrl}
              download={fileName}
              className="inline-flex items-center gap-2 rounded-xl bg-white/[0.07] px-4 py-2 text-sm
                font-medium text-white/90 ring-1 ring-inset ring-white/15 transition
                hover:bg-white/15 hover:text-white"
            >
              <Download className="h-4 w-4" />
              {t('imageViewer.download')}
            </a>
          </div>
        ) : isFits ? (
          <>
            {/* From `sm` up the sides stay clear for the stretch slider (and the arrows). A portrait frame is limited by
                the height and loses nothing; a wide one gives up the two columns instead of being covered. */}
            <div data-fits-stage="" className={immersive ? 'absolute inset-0 flex flex-col' : 'absolute inset-2 flex flex-col sm:inset-x-14 sm:inset-y-4'}>
              <FitsViewer
                url={item.kind === 'file' ? item.file.downloadUrl : item.img.url}
                // The stage is night-side in every theme, so the FITS canvas and
                // its loading state are told the same, rather than following the
                // page's theme and flashing a light panel inside a black frame.
                isDark
                filePath={item.kind === 'file' ? item.file.path : item.img.path}
                previewUrl={fitsPreviewSrc(item)}
                hideControls
                externalZoom={fits.zoom}
                externalStretch={fits.stretch}
                onFitZoomComputed={fits.setFitZoom}
                onZoomChange={fits.setZoom}
                onNaturalSize={noteFitsSize}
              />
            </div>
            {infoOpen && !immersive && (
              <LightboxInfoPanel rows={infoRows} onClose={() => setInfoOpen(false)} />
            )}
          </>
        ) : (
          <>
          <LightboxPane
            zpRef={zp.containerRef}
            isPanning={zp.isPanning}
            canPan={zp.overflows}
            handlers={zp.paneHandlers}
            flush={canGoImmersive && immersive}
            reserve={dock.reserve}
          >
            {src && (
              <LightboxImage
                src={src}
                fullSrc={fullPicture.src}
                thumbSrc={item.kind === 'file' ? thumbSrcFor(item.file) : undefined}
                alt={meta.title}
                zp={zp}
                overlay={annotate && annotatePath && annotations.visibleData
                  ? <AnnotationOverlay data={annotations.visibleData} zp={zp} selectedId={annotations.selectedId} onSelect={annotations.select} />
                  : null}
              />
            )}
            {annotate && annotatePath && selectedAnnotation && (
              <AnnotationInfoCard annotation={selectedAnnotation} zp={zp} onClose={() => annotations.select(null)} />
            )}
          </LightboxPane>
          {infoOpen && !(canGoImmersive && immersive) && (
            <LightboxInfoPanel rows={infoRows} onClose={() => setInfoOpen(false)} topOffset={dock.reserve.top} />
          )}
          {/* Sized to the free strip beside the picture, hidden when there is none: never over the picture, never moving it. */}
          {annotate && annotatePath && !(canGoImmersive && immersive) && (
            <AnnotationDock
              annotations={annotations}
              canInstall={isAdmin}
              zoomedPastEstimate={fadesEstimate('approximate', zoomRatio(zp.zoom, zp.fitZoom))}
              zp={zp}
              onReserve={dock.onReserve}
            />
          )}
          </>
        )}
        {finished && frameReview?.finish && (
          <ReviewFinished
            {...frameReview.finish}
            onBack={onClose}
            onExport={frameReview.finish.onExport ? () => { onClose(); frameReview.finish?.onExport?.(); } : undefined}
            next={frameReview.finish.next && {
              label: frameReview.finish.next.label,
              onNext: () => { onClose(); frameReview.finish?.next?.onNext(); },
            }}
            onStay={() => setFinished(false)}
          />
        )}
      </LightboxFrame>

      {exporter.dialog}
      {shareOpen && item && (
        <ShareDialog
          picture={{
            path: item.kind === 'file' ? item.file.path : item.img.path,
            fileName,
            originalUrl: downloadUrl,
            sources: burnSources({ url: downloadUrl, name: fileName }, src),
            objectId: objectId || null,
            objectName: objectName ?? '',
            date: (item.kind === 'file' ? item.file.date : item.img.date) || date || null,
            isProcessed: item.kind === 'processed',
          }}
          onClose={() => setShareOpen(false)}
        />
      )}
      {mark.dialog}

      {historyOpen && (
        <ImageHistoryPanel
          owner={historyOwner}
          fileName={fileName}
          onClose={() => setHistoryOpen(false)}
        />
      )}

      {pendingDelete && (
        <ConfirmModal
          title={pendingDelete.kind === 'file' ? t('galleryModal.deleteFileTitle') : t('galleryModal.deleteImageTitle')}
          message={
            pendingDelete.kind === 'file'
              ? t(isLinkedPath(pendingDelete.file.path) ? 'galleryModal.deleteLinkedFileMessage' : 'galleryModal.deleteFileMessage', { name: pendingDelete.file.name })
              : t('galleryModal.deleteImageMessage')
          }
          confirmLabel={deleting ? t('galleryModal.deleting') : t('objectDetail.processedSection.delete')}
          pending={deleting}
          onCancel={() => setPendingDelete(null)}
          onConfirm={confirmDelete}
        />
      )}
    </>
  );
}
