import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Star, Trash2, Loader2, FileDown, Layers, Sparkles, ChevronRight, ChevronDown, ImagePlus, AlertTriangle } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { isRenderableProcessed, isFitsProcessed, processedFormatLabel, PROCESSED_UPLOAD_EXTENSIONS } from '../../lib/processedFormats';
import { getAllProcessedImagesForObject, deleteObjectProcessedImage, setGalleryImage, uploadObjectProcessedImage, getLibraryFileThumbnailUrl, type LibraryImage } from '../../lib/api/library';
import type { GalleryItem } from '../GalleryModal';
import { ImageViewer } from '../gallery/ImageViewer';
import { ConfirmModal } from '../ConfirmModal';
import { ObjectImageEditor } from './ObjectImageEditor';
import { editRequestFor, type ObjectEditRequest } from './objectEditRequest';
import { FitsThumbnail } from '../FitsThumbnail';
import { Tip } from '../ui/Tip';
import { StackBadge } from '../stacking/StackBadge';
import { formatDate } from '../../lib/formatLocale';
import type { ProcessedImage } from '../../types';
import { useOfferMarkProcessed } from '../../hooks/useOfferMarkProcessed';

/**
 * Object-level rollup of every processed image an object has: the union of
 * ordinary per-session uploads, Dwarf RESTACKED auto-imports (source:
 * 'dwarf-restack', no session date), and images uploaded straight to the
 * object here (source: 'user', no session date). Sits above the observations
 * list because a finished/combined image is what this hobby is ultimately for,
 * not buried inside whichever single night it happened to be filed under.
 *
 * The section is always shown. When the object has no processed images it
 * renders collapsed so it stays out of the way; expanding it explains the two
 * upload paths and offers a drop zone. An empty object always starts
 * collapsed, so that state is not remembered across visits.
 */
export function ObjectProcessedSection({
  objectId,
  objectName,
  objectType = null,
  isAdmin,
  openClassName = '',
  closedClassName = '',
}: {
  objectId: string;
  /** Display name for the viewer's title; falls back to the catalogue id. */
  objectName?: string;
  objectType?: string | null;
  isAdmin: boolean;
  /** Classes for the card when open (e.g. to fill its grid row); the
   *  collapsed card is styled by closedClassName. */
  openClassName?: string;
  /** Classes for the card when collapsed (e.g. `self-start` in a stretched
   *  grid row, so a closed card keeps its own height). */
  closedClassName?: string;
}) {
  const { isDark } = useTheme();
  const { t } = useTranslation('library');
  const queryClient = useQueryClient();

  const { data: images = [] } = useQuery({
    queryKey: ['processed-images-all', objectId],
    queryFn: () => getAllProcessedImagesForObject(objectId),
    enabled: !!objectId,
  });

  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [settingGalleryId, setSettingGalleryId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  // Off by default and un-persisted (plain useState, no localStorage) — every
  // fresh visit to the object page starts with FITS restacks hidden, since
  // they're raw material underneath the deliverable JPG/PNG, not something
  // most visits need to see.
  const [showFits, setShowFits] = useState(false);

  const hasImages = images.length > 0;
  // null = follow the default (collapsed when empty, open when there are
  // images); true/false = the user clicked the header. Reset when the object
  // changes so a different object still starts from its own default.
  const [manualOpen, setManualOpen] = useState<boolean | null>(null);
  // Reset the manual override when the object changes (this component is not
  // remounted on navigation) so a different object starts from its own
  // default. See react.dev "resetting state when a prop changes".
  const [prevObjectId, setPrevObjectId] = useState(objectId);
  if (objectId !== prevObjectId) {
    setPrevObjectId(objectId);
    setManualOpen(null);
  }
  const isOpen = manualOpen ?? hasImages;

  const { imageItems, fitsItems } = useMemo(() => ({
    imageItems: images.filter(img => isRenderableProcessed(img.originalName)),
    fitsItems: images.filter(img => !isRenderableProcessed(img.originalName)),
  }), [images]);

  // A stack made here is a result, not raw material, so it shows with the pictures although it is a FITS.
  const visibleItems = showFits ? images : images.filter(img => img.source === 'nebulis-stack' || isRenderableProcessed(img.originalName));

  // The viewer is the same one the Gallery page uses. It only takes
  // renderable pictures (FITS and other stored-only formats stay in the grid
  // as file cards), so the list and the index are over `imageItems`.
  const viewerImages = useMemo<LibraryImage[]>(() => imageItems.map(img => ({
    name: img.originalName,
    path: img.path,
    date: img.date ?? 'unknown',
    objectId,
    objectName: objectName || objectId,
    objectType,
    distanceLy: null,
    downloadUrl: img.url,
    thumbUrl: img.thumbUrl ?? getLibraryFileThumbnailUrl(img.path, 160, 160),
    previewUrl: img.previewUrl ?? img.url,
    isFavorite: false,
    isProcessed: true,
    isEdited: !!img.hasHistory,
    hasHistory: !!img.hasHistory,
    recordId: img.id,
  })), [imageItems, objectId, objectName, objectType]);

  const openViewerAt = useCallback((img: ProcessedImage) => {
    const index = imageItems.findIndex(i => i.id === img.id);
    if (index >= 0) setViewerIndex(index);
  }, [imageItems]);

  const handleSetAsGallery = useCallback(async (img: ProcessedImage) => {
    if (!objectId || settingGalleryId) return;
    setSettingGalleryId(img.id);
    try {
      await setGalleryImage(objectId, img.path);
      queryClient.invalidateQueries({ queryKey: ['gallery-image', objectId] });
      queryClient.invalidateQueries({ queryKey: ['library-objects'] });
    } catch { /* best-effort */ }
    finally { setSettingGalleryId(null); }
  }, [objectId, settingGalleryId, queryClient]);

  // The grid's trash button asks first; the viewer has its own question.
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const handleDelete = useCallback(async (id: string) => {
    if (!objectId || deletingId) return;
    setDeletingId(id);
    setDeleteError('');
    try {
      await deleteObjectProcessedImage(objectId, id);
      await queryClient.invalidateQueries({ queryKey: ['processed-images-all', objectId] });
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : t('objectDetail.processedSection.deleteFailed'));
    } finally { setDeletingId(null); }
  }, [objectId, deletingId, queryClient, t]);

  const galleryItems: GalleryItem[] = images.map(img => ({ kind: 'processed', img }));

  const [editRequest, setEditRequest] = useState<ObjectEditRequest | null>(null);
  const openEditor = (
    url: string, name: string, sourceKind: 'telescope' | 'processed', overwriteTarget?: Parameters<typeof editRequestFor>[5],
  ) => {
    setEditRequest(editRequestFor(galleryItems, objectId, url, name, sourceKind, overwriteTarget));
  };

  return (
    <div className={`flex flex-col rounded-2xl border ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'} ${
      isOpen ? openClassName : closedClassName
    }`}>
      <div className={`flex items-center gap-2 p-4 ${isOpen ? `border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}` : ''}`}>
        <button
          type="button"
          onClick={() => setManualOpen(!isOpen)}
          aria-expanded={isOpen}
          className="flex items-center gap-2 flex-1 min-w-0 text-left"
        >
          {isOpen
            ? <ChevronDown className={`w-4 h-4 shrink-0 ${isDark ? 'text-slate-500' : 'text-slate-400'}`} />
            : <ChevronRight className={`w-4 h-4 shrink-0 ${isDark ? 'text-slate-500' : 'text-slate-400'}`} />}
          <Sparkles className={`w-4 h-4 shrink-0 ${isDark ? 'text-slate-400' : 'text-slate-500'}`} />
          <span className={`text-sm font-semibold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{t('objectDetail.processedSection.heading')}</span>
          <span className={`text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
            {hasImages ? t('objectDetail.processedSection.countAcross', { count: images.length }) : t('objectDetail.processedSection.noneYet')}
          </span>
        </button>
        {isOpen && fitsItems.length > 0 && (
          <Tip
            text={showFits ? t('objectDetail.processedSection.hideFits') : t('objectDetail.processedSection.showFits')}
            describe={false}
            className="inline-flex shrink-0"
          >
            <button
              type="button"
              onClick={() => setShowFits(v => !v)}
              aria-pressed={showFits}
              className={`text-[0.6875rem] font-mono font-semibold tracking-wide px-2 py-1 rounded-full border transition-colors ${
                showFits
                  ? isDark ? 'bg-accent-500/15 border-accent-500/40 text-accent-400' : 'bg-accent-50 border-accent-300 text-accent-700'
                  : isDark ? 'bg-slate-800 border-slate-700 text-slate-500 hover:text-slate-300' : 'bg-slate-100 border-slate-200 text-slate-400 hover:text-slate-600'
              }`}
            >
              {t('objectDetail.processedSection.fitCount', { count: fitsItems.length })}
            </button>
          </Tip>
        )}
      </div>

      {isOpen && (
        <>
          {!hasImages && (
            <div className="p-4 space-y-3">
              <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                {t('objectDetail.processedSection.emptyHint')}
              </p>
              {isAdmin
                ? <ObjectProcessedUploader objectId={objectId} isDark={isDark} />
                : (
                  <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-400'}`}>
                    {t('objectDetail.processedSection.adminOnlyUpload')}
                  </p>
                )}
            </div>
          )}

          {hasImages && (
            <div className="p-4 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
              {visibleItems.map(img => {
                const canRender = isRenderableProcessed(img.originalName);
                const isFits = !canRender && isFitsProcessed(img.originalName);
                return (
                  <div
                    key={img.id}
                    className={`group rounded-xl overflow-hidden border ${canRender ? 'cursor-pointer' : ''} ${
                      isDark ? 'border-slate-800 bg-slate-800' : 'border-slate-200 bg-slate-100'
                    }`}
                    onClick={() => { if (canRender) openViewerAt(img); }}
                  >
                    <div className="relative aspect-square">
                      {canRender ? (
                        <img src={img.previewUrl ?? img.url} alt={img.title || img.originalName} className="w-full h-full object-cover" />
                      ) : isFits ? (
                        <FitsThumbnail url={img.url} thumbUrl={img.thumbUrl ?? undefined} stretch={1.0} isDark={isDark} />
                      ) : (
                        <div className={`w-full h-full flex flex-col items-center justify-center gap-2 ${isDark ? 'bg-slate-800/60' : 'bg-slate-100'}`}>
                          <FileDown className={`w-6 h-6 ${isDark ? 'text-slate-400' : 'text-slate-400'}`} />
                          <span className={`font-mono text-[0.625rem] font-bold tracking-wide ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                            {processedFormatLabel(img.originalName) ?? t('objectDetail.processedSection.genericFile')}
                          </span>
                        </div>
                      )}

                      <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 touch:opacity-100 touch:bg-transparent transition-opacity flex flex-wrap content-start items-start justify-end gap-1 p-2">
                        <Tip text={t('objectDetail.processedSection.download')} describe={false} className="inline-flex">
                          <a
                            href={img.url}
                            download={img.originalName}
                            onClick={e => e.stopPropagation()}
                            aria-label={t('objectDetail.processedSection.download')}
                            className="p-1.5 rounded-lg bg-white/20 touch:bg-black/60 text-white hover:bg-white/30 transition"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </a>
                        </Tip>
                        {canRender && isAdmin && (
                          <Tip text={t('objectDetail.processedSection.setAsGallery')} describe={false} className="inline-flex">
                            <button
                              type="button"
                              onClick={e => { e.stopPropagation(); handleSetAsGallery(img); }}
                              disabled={!!settingGalleryId}
                              aria-label={t('objectDetail.processedSection.setAsGallery')}
                              className="p-1.5 rounded-lg bg-white/20 touch:bg-black/60 text-white hover:bg-white/30 transition disabled:opacity-50"
                            >
                              {settingGalleryId === img.id
                                ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                : <Star className="w-3.5 h-3.5" />}
                            </button>
                          </Tip>
                        )}
                        {isAdmin && (
                          <Tip text={t('objectDetail.processedSection.delete')} describe={false} className="inline-flex">
                            <button
                              type="button"
                              onClick={e => { e.stopPropagation(); setConfirmDeleteId(img.id); }}
                              disabled={!!deletingId}
                              aria-label={t('objectDetail.processedSection.delete')}
                              className="p-1.5 rounded-lg bg-red-500/80 text-white hover:bg-red-500 transition disabled:opacity-50"
                            >
                              {deletingId === img.id
                                ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                : <Trash2 className="w-3.5 h-3.5" />}
                            </button>
                          </Tip>
                        )}
                      </div>

                      {(canRender || isFits) && processedFormatLabel(img.originalName) && (
                        <div className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded-lg text-[0.625rem] font-bold tracking-wide bg-black/60 text-white/80 pointer-events-none">
                          {processedFormatLabel(img.originalName)}
                        </div>
                      )}
                    </div>

                    <div className={`px-2 py-1.5 ${isDark ? 'bg-slate-900/80' : 'bg-white/90'}`}>
                      {img.source === 'dwarf-restack' ? (
                        <p className={`text-xs font-medium truncate ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                          {t('objectDetail.processedSection.dwarfRestack')}
                        </p>
                      ) : img.title ? (
                        <p className={`text-xs font-medium truncate ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{img.title}</p>
                      ) : (
                        <p className={`text-xs truncate ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{img.originalName}</p>
                      )}
                      {img.source === 'nebulis-stack' && (
                        <StackBadge image={img} className={`mt-0.5 inline-flex max-w-full items-center gap-1 text-[0.6875rem] font-medium ${isDark ? 'text-accent-400' : 'text-accent-600'}`} />
                      )}
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <p className={`text-[0.625rem] ${isDark ? 'text-slate-400' : 'text-slate-400'}`}>
                          {img.date
                            ? formatDate(new Date(img.date + 'T12:00:00'), { month: 'short', day: 'numeric', year: 'numeric' })
                            : t('objectDetail.processedSection.noSpecificSession')}
                        </p>
                        {img.runDates && img.runDates.length > 1 && (
                          <Tip
                            text={t('objectDetail.processedSection.combinesNights', { count: img.runDates.length, list: img.runDates.join(', ') })}
                            describe={false}
                            className="inline-flex"
                          >
                            <span className={`inline-flex items-center gap-0.5 px-1 py-0.5 rounded-lg text-[0.625rem] font-medium ${
                              isDark ? 'bg-accent-500/10 text-accent-400' : 'bg-accent-50 text-accent-600'
                            }`}>
                              <Layers className="w-2.5 h-2.5" />
                              {img.runDates.length}
                            </span>
                          </Tip>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {deleteError && <p role="alert" className={`px-4 pb-3 text-sm ${isDark ? 'text-red-400' : 'text-red-700'}`}>{deleteError}</p>}

          {hasImages && isAdmin && (
            <div className={`px-4 pb-4 pt-0`}>
              <ObjectProcessedUploader objectId={objectId} isDark={isDark} compact />
            </div>
          )}
        </>
      )}

      {confirmDeleteId && (
        <ConfirmModal
          title={t('observations:observationDetail.page.deleteImageTitle')}
          message={t('observations:observationDetail.page.deleteImageMessage')}
          confirmLabel={t('objectDetail.processedSection.delete')}
          onCancel={() => setConfirmDeleteId(null)}
          onConfirm={() => {
            void handleDelete(confirmDeleteId);
            setConfirmDeleteId(null);
          }}
        />
      )}

      {viewerIndex !== null && viewerImages.length > 0 && (
        <ImageViewer
          images={viewerImages}
          initialIndex={viewerIndex}
          isAdmin={isAdmin}
          onClose={() => setViewerIndex(null)}
          onEditImage={img => openEditor(img.downloadUrl, img.name, 'processed',
            img.recordId ? { kind: 'processed', id: img.recordId } : undefined)}
          onDeleteImage={async img => {
            // Delete through the processed-image endpoint so its metadata row
            // goes too, not just the file on disk.
            const processed = images.find(p => p.path === img.path);
            if (processed) await handleDelete(processed.id);
          }}
        />
      )}


      {/* Keep the viewer open: the edited record comes back from the refetch with a new URL, and the viewer swaps in
          the new picture in place instead of leaving the user on the grid to hunt for it. */}
      <ObjectImageEditor
        request={editRequest}
        onClose={() => setEditRequest(null)}
        onSaved={() => {
          void queryClient.invalidateQueries({ queryKey: ['processed-images-all', objectId] });
        }}
      />
    </div>
  );
}

/**
 * Drop zone + file picker for an object-level processed-image upload (no
 * session date). Uploads immediately on selection — no title/notes step,
 * since object-level uploads carry no metadata. `compact` shrinks it to a
 * single-line strip for the "already has images" case.
 */
function ObjectProcessedUploader({
  objectId,
  isDark,
  compact = false,
}: {
  objectId: string;
  isDark: boolean;
  compact?: boolean;
}) {
  const { t } = useTranslation('library');
  const queryClient = useQueryClient();
  const offerMarkProcessed = useOfferMarkProcessed();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState('');

  const accepted = useMemo(() => new Set(PROCESSED_UPLOAD_EXTENSIONS.map(e => e.toLowerCase())), []);

  const handleFile = useCallback(async (file: File) => {
    if (isUploading) return;
    const ext = `.${file.name.split('.').pop()?.toLowerCase() ?? ''}`;
    if (!accepted.has(ext)) {
      setError(ext && ext !== '.'
        ? t('objectDetail.processedUploader.unsupportedFormat', { ext })
        : t('objectDetail.processedUploader.unsupportedFormatGeneric'));
      return;
    }
    setError('');
    setIsUploading(true);
    try {
      await uploadObjectProcessedImage(objectId, file);
      offerMarkProcessed(objectId);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['processed-images-all', objectId] }),
        queryClient.invalidateQueries({ queryKey: ['all-processed-images', objectId] }),
        queryClient.invalidateQueries({ queryKey: ['all-library-images'] }),
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('objectDetail.processedUploader.uploadFailed'));
    } finally {
      setIsUploading(false);
    }
  }, [accepted, isUploading, objectId, offerMarkProcessed, queryClient, t]);

  return (
    <div className="space-y-2">
      <button type="button"
        className={`block w-full rounded-xl border-2 border-dashed transition cursor-pointer ${
          isDragging
            ? isDark ? 'border-accent-500/60 bg-accent-500/10' : 'border-accent-400 bg-accent-50'
            : isDark ? 'border-slate-700 hover:border-slate-600' : 'border-slate-200 hover:border-slate-300'
        } ${compact ? 'py-3 px-4' : 'py-8 px-4'}`}
        onClick={() => { if (!isUploading) fileInputRef.current?.click(); }}
        onDragOver={e => { e.preventDefault(); setIsDragging(true); }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={e => {
          e.preventDefault();
          setIsDragging(false);
          const f = e.dataTransfer.files[0];
          if (f) void handleFile(f);
        }}
      >
        <span className={`flex items-center justify-center gap-2 ${compact ? '' : 'flex-col'}`}>
          {isUploading ? (
            <Loader2 className={`w-5 h-5 animate-spin ${isDark ? 'text-slate-400' : 'text-slate-500'}`} />
          ) : (
            <ImagePlus className={`${compact ? 'w-4 h-4' : 'w-6 h-6'} ${isDark ? 'text-slate-500' : 'text-slate-400'}`} />
          )}
          <span className={`block text-sm font-medium ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
            {isUploading
              ? t('objectDetail.processedUploader.uploading')
              : compact
                ? t('objectDetail.processedUploader.addAnother')
                : t('objectDetail.processedUploader.dropHint')}
          </span>
          {!compact && !isUploading && (
            <span className={`block text-xs ${isDark ? 'text-slate-400' : 'text-slate-400'}`}>
              {t('objectDetail.processedUploader.formatsHint')}
            </span>
          )}
        </span>
      </button>
      <input
        ref={fileInputRef}
        type="file"
        accept={PROCESSED_UPLOAD_EXTENSIONS.join(',')}
        className="hidden"
        onChange={e => { const f = e.target.files?.[0]; if (f) void handleFile(f); e.target.value = ''; }}
      />
      {error && (
        <div className="flex items-center gap-2 text-sm text-red-500">
          <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          {error}
        </div>
      )}
    </div>
  );
}
