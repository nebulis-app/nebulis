import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Clock, Download, ImageOff, Images, MoreHorizontal, Pencil, PenLine, Star, Trash2 } from 'lucide-react';
import { deleteLibraryFile, type LibraryImage } from '../../lib/api/library';
import { isLinkedPath } from '../../lib/linkedPaths';
import { LightboxFrame, LightboxPane } from '../lightbox/LightboxFrame';
import { LightboxImage } from '../lightbox/LightboxImage';
import { useZoomPan } from '../lightbox/useZoomPan';
import { zoomControlsFromPan } from '../lightbox/zoomControls';
import { useLightboxKeys } from '../lightbox/useLightboxKeys';
import { useAdjacentPreload } from '../lightbox/useAdjacentPreload';
import { shareImage, shareOutcomeMessage, warmShareImage } from '../lightbox/shareImage';
import { useAnnotatedExport } from '../lightbox/useAnnotatedExport';
import { AnnotationOverlay } from '../lightbox/AnnotationOverlay';
import { AnnotateToggle, FavoriteButton, ShareButton } from '../lightbox/LightboxActions';
import { AddToAlbumDialog } from '../share/AddToAlbumDialog';
import { LightboxMenu, type LightboxMenuItem } from '../lightbox/LightboxMenu';
import { LightboxZoomPill } from '../lightbox/LightboxZoomPill';
import { DetailsButton } from '../lightbox/ViewerButtons';
import { LightboxInfoPanel, type InfoRow } from '../lightbox/LightboxInfoPanel';
import { LB_ICON_BTN } from '../lightbox/chrome';
import { formatDate, formatNumber } from '../../lib/formatLocale';
import { dateFromKey } from '../../lib/nightWindow';
import { AnnotationDock } from '../lightbox/AnnotationDock';
import { useDockReserve } from '../lightbox/dockReserve';
import { fadesEstimate, zoomRatio } from '../../lib/annotateFade';
import { AnnotationInfoCard } from '../lightbox/AnnotationInfoCard';
import { useImageAnnotations } from '../lightbox/useImageAnnotations';
import type { ThumbEntry } from '../lightbox/LightboxThumbStrip';
import { ConfirmModal } from '../ConfirmModal';
import { useViewerMark, type ViewerMarkAction } from '../lightbox/useViewerMark';
import { ImageHistoryPanel } from './ImageHistoryPanel';

interface ImageViewerProps {
  images: LibraryImage[];
  initialIndex: number;
  isAdmin: boolean;
  onClose: () => void;
  /** Omit to hide the favorite action (object-level processed images have no favorite state here). */
  onToggleFavorite?: (img: LibraryImage) => void;
  /** Opens the image editor on a picture. Omit to hide the Edit action. */
  onEditImage?: (img: LibraryImage) => void;
  /** Delete through the caller's own endpoint and cache keys. Omit to use the
   *  gallery's library-file delete. */
  onDeleteImage?: (img: LibraryImage) => Promise<void>;
  /** The mark or unmark as processed move for a picture, or null when it has none. Omit to hide it. */
  markActionFor?: (img: LibraryImage) => ViewerMarkAction | null;
  /** Makes a picture the object's own picture, or null when it cannot be one. Omit to hide the action. */
  setAsGalleryFor?: (img: LibraryImage) => (() => void) | null;
  /** True while a set-as-picture request is under way. */
  settingGallery?: boolean;
}

/**
 * Library-wide image viewer.
 *
 * Shares its chrome, zoom engine, keyboard handling, and thumbnail strip with
 * the observation viewer (`GalleryModal`) through `LightboxFrame`. The two used
 * to be separate implementations of the same thing and had drifted: only one
 * had wheel zoom, only one had a working thumbnail window, and neither was an
 * accessible dialog.
 */
export function ImageViewer({
  images: rawImages, initialIndex, isAdmin, onClose, onToggleFavorite, onEditImage, onDeleteImage, markActionFor, setAsGalleryFor, settingGallery = false,
}: ImageViewerProps) {
  const { t } = useTranslation('library');
  const { t: tb } = useTranslation('blog');
  const goTo = useNavigate();
  const queryClient = useQueryClient();
  const [rawIndex, setIndex] = useState(initialIndex);
  const [sharing, setSharing] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  // AstroBin-style fullscreen, left on across navigation like GalleryModal's.
  const [immersive, setImmersive] = useState(false);
  // Object rings and names over the picture. Left on across navigation, like
  // fullscreen, so paging through a night stays annotated.
  const [annotate, setAnnotate] = useState(false);

  // Deleted paths are hidden immediately rather than waiting on the parent's
  // query to refetch, the same reasoning GalleryModal's `localItems` snapshot
  // uses: without it, the just-deleted frame stays in the strip until the
  // invalidated `all-library-images` query resolves.
  const [removedPaths, setRemovedPaths] = useState<Set<string>>(() => new Set());
  const images = useMemo(
    () => rawImages.filter(img => !removedPaths.has(img.path)),
    [rawImages, removedPaths],
  );
  const [pendingDelete, setPendingDelete] = useState<LibraryImage | null>(null);
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false);

  const statusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flash = useCallback((msg: string | null) => {
    if (statusTimer.current) clearTimeout(statusTimer.current);
    setStatus(msg);
    if (msg) statusTimer.current = setTimeout(() => setStatus(null), 3000);
  }, []);
  useEffect(() => () => { if (statusTimer.current) clearTimeout(statusTimer.current); }, []);

  // Derived rather than stored: clamps onto a sensible neighbor the instant
  // the list shrinks (a deletion here, or the parent's own list narrowing)
  // without a corrective setState-in-effect.
  const index = images.length === 0 ? 0 : Math.min(rawIndex, images.length - 1);

  // Closing is a real external effect (it tells the parent to unmount this
  // viewer), so it stays in an effect; nothing else here needs to be.
  useEffect(() => {
    if (images.length === 0) onClose();
  }, [images.length, onClose]);

  const [infoOpen, setInfoOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  // The picture's prior states, from the more menu. Open only for a picture the
  // server says has history, so the menu never carries an empty promise.
  const [historyOpen, setHistoryOpen] = useState(false);
  const [albumOpen, setAlbumOpen] = useState(false);
  const zp = useZoomPan(index);
  const zoom = useMemo(() => zoomControlsFromPan(zp), [zp]);

  const image = images[index];
  const annotations = useImageAnnotations(image?.path, annotate, isAdmin);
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

  // Display + preload the bounded 2048 px preview tier, never the raw original.
  // A processed TIFF master can be 100-200 MB and stalls the tab; even a large
  // stacked JPEG is a needless multi-MB decode. Download/Share still use
  // `downloadUrl` for the true file.
  const srcs = useMemo(() => images.map(i => i.previewUrl), [images]);
  useAdjacentPreload(srcs, index);

  const navigate = useCallback((dir: -1 | 1) => {
    setIndex(prev => {
      const next = prev + dir;
      return next < 0 || next >= images.length ? prev : next;
    });
  }, [images.length]);

  const handleShare = useCallback(async () => {
    if (!image) return;
    setSharing(true);
    try {
      const title = image.objectName || image.name;
      flash(shareOutcomeMessage(await shareImage(image.downloadUrl, image.name, title), {
        copiedImage: t('imageViewer.copiedImage'),
        copiedLink: t('imageViewer.copiedLink'),
        failed: t('imageViewer.shareFailed'),
      }));
    } finally {
      setSharing(false);
    }
  }, [image, flash, t]);

  const handleDownload = useCallback(() => {
    if (!image) return;
    const a = document.createElement('a');
    a.href = image.downloadUrl;
    a.download = image.name;
    a.click();
  }, [image]);

  const exporter = useAnnotatedExport({
    data: annotate ? annotations.visibleData : undefined,
    original: image ? { url: image.downloadUrl, name: image.name } : null,
    previewUrl: image?.previewUrl ?? null,
    title: image?.objectName || image?.name || '',
    plainDownload: handleDownload,
    plainShare: handleShare,
    flash,
  });

  const confirmDelete = useCallback(async () => {
    // Re-entry guard: the confirm dialog stays mounted through the request, so
    // a double-click would otherwise fire two DELETEs for the same path.
    if (deletingRef.current) return;
    const target = pendingDelete;
    if (!target) return;
    deletingRef.current = true;
    setDeleting(true);
    try {
      if (onDeleteImage) {
        await onDeleteImage(target);
      } else {
        await deleteLibraryFile(target.path, { deleteLinked: isLinkedPath(target.path) });
        queryClient.invalidateQueries({ queryKey: ['all-library-images'] });
        queryClient.invalidateQueries({ queryKey: ['library-objects'] });
      }
      setRemovedPaths(prev => new Set(prev).add(target.path));
      setPendingDelete(null);
    } catch (err) {
      flash(err instanceof Error ? err.message : t('galleryModal.deleteFailed'));
      setPendingDelete(null);
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  }, [pendingDelete, queryClient, flash, t, onDeleteImage]);

  const mark = useViewerMark(image && markActionFor ? markActionFor(image) : null, flash);
  const canDelete = isAdmin && !!image;
  const setAsGallery = isAdmin && image && setAsGalleryFor ? setAsGalleryFor(image) : null;
  const canEdit = !!image && isAdmin && !!onEditImage && /\.(jpe?g|png|webp)$/i.test(image.name);

  useLightboxKeys({
    onPrev: () => navigate(-1),
    onNext: () => navigate(1),
    onFirst: () => setIndex(0),
    onLast: () => setIndex(images.length - 1),
    // Escape backs out of fullscreen first, then out of the viewer — see
    // GalleryModal's identical handling and LightboxFrame's effectiveOnClose.
    onClose: immersive
      ? () => setImmersive(false)
      : helpOpen ? () => setHelpOpen(false)
        : selectedAnnotation ? () => annotations.select(null)
          : infoOpen ? () => setInfoOpen(false) : onClose,
    onFit: zp.setFit,
    onActualSize: zp.setActualSize,
    onZoomIn: zoom.zoomIn,
    onZoomOut: zoom.zoomOut,
    onRotate: zp.rotate,
    onDownload: exporter.download,
    onDelete: canDelete ? () => setPendingDelete(image) : undefined,
    onToggleFavorite: image && onToggleFavorite ? () => onToggleFavorite(image) : undefined,
    onEdit: canEdit ? () => onEditImage?.(image) : undefined,
    onHelp: () => setHelpOpen(v => !v),
    // Escape must reach the confirmation dialog, not tear down the viewer
    // underneath it.
    suspended: !!pendingDelete || exporter.asking || mark.asking,
  });

  const thumbs = useMemo<ThumbEntry[]>(() => images.map(img => ({
    key: img.path,
    label: `${img.objectName || img.name}${img.date !== 'unknown' ? `, ${img.date}` : ''}`,
    content: (
      // A thumbnail that fails to load hides itself and shows the placeholder under it, not the browser's broken-image glyph.
      <span className="flex h-full w-full items-center justify-center bg-white/[0.05]">
        <ImageOff className="absolute h-5 w-5 text-white/25" aria-hidden="true" />
        <img
          src={img.thumbUrl}
          alt=""
          className="relative h-full w-full object-cover"
          loading="lazy"
          onError={e => { e.currentTarget.style.visibility = 'hidden'; }}
        />
      </span>
    ),
  })), [images]);

  if (!image) return null;

  const menuItems: LightboxMenuItem[] = [
    { key: 'download', label: t('imageViewer.download'), icon: <Download className="h-4 w-4" />, onSelect: exporter.download },
    ...mark.menuItems,
    ...(image.hasHistory
      ? [{
        key: 'history',
        label: t('imageViewer.history'),
        icon: <Clock className="h-4 w-4" />,
        onSelect: () => setHistoryOpen(true),
      }]
      : []),
    ...(setAsGallery
      ? [{
        key: 'gallery',
        label: t('objectDetail.processedSection.setAsGallery'),
        icon: <Star className="h-4 w-4" />,
        onSelect: setAsGallery,
        disabled: settingGallery,
      }]
      : []),
    // Albums are what Nebulis shares (from the Shares page): only a format the server can render goes in one.
    ...(isAdmin && image.isProcessed && image.recordId && /\.(jpe?g|png|tiff?|webp|avif)$/i.test(image.name)
      ? [
        { key: 'add-to-album', label: t('galleryModal.addToAlbum'), icon: <Images className="h-4 w-4" />, onSelect: () => setAlbumOpen(true) },
        { key: 'write-post', label: tb('writePost'), icon: <PenLine className="h-4 w-4" />, onSelect: () => goTo(`/blog/new?kind=picture&image=${encodeURIComponent(image.recordId!)}&title=${encodeURIComponent(image.objectName || image.name)}`) },
      ]
      : []),
    ...(canDelete
      ? [{ key: 'delete', label: t('objectDetail.processedSection.delete'), icon: <Trash2 className="h-4 w-4" />, onSelect: () => setPendingDelete(image), danger: true, disabled: deleting }]
      : []),
  ];

  // Few buttons, the way Google Photos and Apple Photos lay it out: the
  // picture's own tools, then the overflow menu for what is used rarely
  // (download) and what is destructive. Edit earns a visible button when the
  // picture can be edited.
  const headerActions = (
    <>
      <AnnotateToggle active={annotate} quality={annotations.data?.quality ?? null} onToggle={() => setAnnotate(v => !v)} />
      {onToggleFavorite && <FavoriteButton isFavorite={image.isFavorite} onToggle={() => onToggleFavorite(image)} />}
      {canEdit && (
        <button
          type="button"
          onClick={() => onEditImage?.(image)}
          title={t('galleryModal.editImage')}
          aria-label={t('galleryModal.editImage')}
          className={LB_ICON_BTN}
        >
          <Pencil className="h-4 w-4" />
        </button>
      )}
      <ShareButton busy={sharing} onShare={exporter.share} onWarm={() => warmShareImage(image.downloadUrl)} />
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

  const infoRows = [
    { label: t('lightboxFrame.infoObject'), value: image.objectName || image.name },
    image.objectType ? { label: t('lightboxFrame.infoType'), value: image.objectType } : null,
    image.date !== 'unknown' ? { label: t('lightboxFrame.infoDate'), value: formatDate(dateFromKey(image.date), { dateStyle: 'long' }) } : null,
    { label: t('lightboxFrame.infoFile'), value: image.name, copyPathOf: image.path },
    zp.natural ? { label: t('lightboxFrame.infoSize'), value: `${formatNumber(zp.natural.w)} × ${formatNumber(zp.natural.h)} px` } : null,
  ].filter((r): r is InfoRow => r !== null);

  const subtitleText = [
    image.objectType,
    image.date !== 'unknown' ? formatDate(dateFromKey(image.date), { dateStyle: 'medium' }) : null,
  ].filter(Boolean).join(' · ');
  // A finished picture says so, in the accent, so it is never mistaken for the telescope's own JPEG.
  const subtitle = image.isProcessed ? (
    <>
      <span className="mr-1.5 inline-block rounded-full bg-accent-500/15 px-2 py-px align-baseline text-[0.6875rem] font-semibold text-accent-300">
        {t('imageViewer.processedBadge')}
      </span>
      {subtitleText}
    </>
  ) : subtitleText;

  const displayName = image.objectName || image.name;
  const title = image.objectId ? (
    <Link
      to={`/object/${encodeURIComponent(image.objectId)}`}
      title={t('imageViewer.goTo', { name: displayName })}
      className="transition-colors hover:text-accent-400 hover:underline underline-offset-2"
    >
      {displayName}
    </Link>
  ) : displayName;

  return (
    <>
      <LightboxFrame
        isOpen
        onClose={onClose}
        onEscape={helpOpen ? () => setHelpOpen(false) : selectedAnnotation ? () => annotations.select(null) : infoOpen ? () => setInfoOpen(false) : undefined}
        dialogTitle={t('imageViewer.dialogTitle', { name: displayName })}
        title={title}
        subtitle={subtitle}
        index={index}
        count={images.length}
        onPrev={() => navigate(-1)}
        onNext={() => navigate(1)}
        onSelectIndex={setIndex}
        compactHeader={headerActions}
        zoomPill={<LightboxZoomPill zoom={zoom} onFullscreen={() => setImmersive(true)} />}
        immersive={immersive}
        onToggleImmersive={() => setImmersive(v => !v)}
        shortcuts={{ open: helpOpen, onToggle: () => setHelpOpen(v => !v), edit: canEdit, favorite: !!onToggleFavorite }}
        thumbs={thumbs}
        swipeDisabled={!zp.isFit}
        status={status}
        ambientSrc={image.thumbUrl}
        minPanelRem={40}
        contentAspect={zp.natural
          ? (zp.rotation % 180 === 90 ? zp.natural.h / zp.natural.w : zp.natural.w / zp.natural.h)
          : null}
      >
        <LightboxPane
          zpRef={zp.containerRef}
          isPanning={zp.isPanning}
          canPan={zp.overflows}
          handlers={zp.paneHandlers}
          flush={immersive}
          reserve={dock.reserve}
        >
          <LightboxImage
            src={image.previewUrl}
            thumbSrc={image.thumbUrl}
            alt={image.objectName || image.name}
            zp={zp}
            overlay={annotate && annotations.visibleData
              ? <AnnotationOverlay data={annotations.visibleData} zp={zp} selectedId={annotations.selectedId} onSelect={annotations.select} />
              : null}
          />
          {annotate && selectedAnnotation && (
            <AnnotationInfoCard annotation={selectedAnnotation} zp={zp} onClose={() => annotations.select(null)} />
          )}
        </LightboxPane>
        {infoOpen && !immersive && <LightboxInfoPanel rows={infoRows} onClose={() => setInfoOpen(false)} topOffset={dock.reserve.top} />}
        {/* Sized to the free strip beside the picture, hidden when there is none: never over the picture, never moving it. */}
        {annotate && !immersive && (
          <AnnotationDock
            annotations={annotations}
            canInstall={isAdmin}
            zoomedPastEstimate={fadesEstimate('approximate', zoomRatio(zp.zoom, zp.fitZoom))}
            zp={zp}
            onReserve={dock.onReserve}
          />
        )}
      </LightboxFrame>

      {exporter.dialog}
      {mark.dialog}

      {image.isProcessed && image.recordId && (
        <AddToAlbumDialog
          isOpen={albumOpen}
          onClose={() => setAlbumOpen(false)}
          processedImageId={image.recordId}
          title={image.objectName || image.name}
          suggestedAlbum={image.objectName || image.name}
        />
      )}

      {historyOpen && image && (
        <ImageHistoryPanel
          owner={
            image.isProcessed && image.recordId
              ? { kind: 'processed', key: image.recordId }
              : { kind: 'telescope', key: image.path }
          }
          fileName={image.name}
          onClose={() => setHistoryOpen(false)}
        />
      )}

      {pendingDelete && (
        <ConfirmModal
          title={t('galleryModal.deleteFileTitle')}
          message={t(isLinkedPath(pendingDelete.path) ? 'galleryModal.deleteLinkedFileMessage' : 'galleryModal.deleteFileMessage', { name: pendingDelete.name })}
          confirmLabel={deleting ? t('galleryModal.deleting') : t('objectDetail.processedSection.delete')}
          pending={deleting}
          onCancel={() => setPendingDelete(null)}
          onConfirm={confirmDelete}
        />
      )}
    </>
  );
}
