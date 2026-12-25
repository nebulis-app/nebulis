import { useTranslation } from 'react-i18next';
import { Columns, Crown, Download, Star, ChevronLeft, ChevronRight, FileImage, Sparkles, Trash2 } from 'lucide-react';
import { FitsThumbnail } from '../FitsThumbnail';
import { useTheme } from '../../hooks/useTheme';
import type { ProcessedImage, SessionFile } from '../../types';
import { StackBadge } from '../stacking/StackBadge';
import type { CompareItem } from './types';
import type { CompareFile } from '../ImageCompareModal';
import { thumbSrcFor, canPreviewImage } from '../../lib/sessionImageSrc';
import { processedFormatLabel as formatLabel } from '../../lib/processedFormats';
import { formatBytes } from '../../lib/utils';
import { SESSION_FILE_DRAG_TYPE } from './ObservationTabs';
import { ProcessLink } from '../ui/ProcessLink';
import { Tip } from '../ui/Tip';
import { choiceSelected, segment, segmentGroup } from '../filters/selection';
import { buttonClass } from '../ui/buttonClass';

const GALLERY_PAGE_SIZE = 24;

/** Compare and the All / Image / FITS filter. They sit at the right of the tab row, not inside the grid's card. */
export function SessionFileControls({ viewMode, onViewModeChange, compareMode, onToggleCompareMode }: {
  viewMode: 'all' | 'fits' | 'image';
  onViewModeChange: (mode: 'all' | 'fits' | 'image') => void;
  compareMode: boolean;
  onToggleCompareMode: () => void;
}) {
  const { isDark } = useTheme();
  const { t } = useTranslation('observations');
  const viewModeLabels: Record<'all' | 'image' | 'fits', string> = {
    all: t('observationDetail.sessionFileGrid.viewModeAll'),
    image: t('observationDetail.sessionFileGrid.viewModeImage'),
    fits: t('observationDetail.sessionFileGrid.viewModeFits'),
  };

  return (
    <div className="flex items-center gap-2">
      {/* A ghost button at rest; while compare is on it shows the neutral selected look (section 2.5, row 3),
          since it switches how the grid behaves rather than narrowing it. */}
      <button
        type="button"
        onClick={onToggleCompareMode}
        aria-pressed={compareMode}
        className={compareMode
          ? `inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60 ${choiceSelected(isDark)}`
          : buttonClass('ghost', 'md', isDark, 'gap-1.5')}
      >
        <Columns className="w-4 h-4" aria-hidden="true" />
        {compareMode ? t('observationDetail.sessionFileGrid.exitCompare') : t('observationDetail.sessionFileGrid.compare')}
      </button>
      {/* Picks which files the grid shows; one is always picked, so it is the shared segmented control. */}
      <div role="group" aria-label={t('observationDetail.sessionFileGrid.viewModeLabel')} className={segmentGroup(isDark)}>
        {(['all', 'image', 'fits'] as const).map(mode => (
          <button
            key={mode}
            type="button"
            aria-pressed={viewMode === mode}
            onClick={() => onViewModeChange(mode)}
            className={segment(isDark, viewMode === mode)}
          >
            {viewModeLabels[mode]}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The "Images" panel: telescope-captured files (stacked + individual, not
 *  subframes), with view-mode filtering, pagination, compare-mode selection,
 *  session-image designation, and per-image favoriting. */
export function SessionFileGrid({
  files,
  stacks,
  onOpenStack,
  onDeleteStack,
  galleryPage,
  setGalleryPage,
  compareMode,
  compareItems,
  toggleCompareItem,
  sessionImagePath,
  stackedImagePath,
  handleSetSessionImage,
  settingSessionImage,
  imageFavoriteSet,
  onToggleFavorite,
  openGallery,
  isAdmin,
  onMarkProcessed,
  draggingPath,
  onDragPathChange,
}: {
  files: SessionFile[];
  /** Pictures Nebulis stacked from this night. They lead the first page. */
  stacks: ProcessedImage[];
  onOpenStack: (index: number) => void;
  onDeleteStack: (id: string) => void;
  galleryPage: number;
  setGalleryPage: React.Dispatch<React.SetStateAction<number>>;
  compareMode: boolean;
  compareItems: [CompareItem | null, CompareItem | null];
  toggleCompareItem: (key: string, file: CompareFile) => void;
  sessionImagePath: string | null | undefined;
  stackedImagePath: string | undefined;
  handleSetSessionImage: (path: string | null) => void;
  settingSessionImage: boolean;
  imageFavoriteSet: Set<string>;
  onToggleFavorite: (imagePath: string, isFavorite: boolean) => void;
  openGallery: (index: number) => void;
  isAdmin: boolean;
  /** Admin action: mark this image as processed (moves it to the Processed tab). */
  onMarkProcessed: (path: string) => void;
  /** Path of the tile currently being dragged, so it can dim while in flight. */
  draggingPath: string | null;
  onDragPathChange: (path: string | null) => void;
}) {
  const { isDark } = useTheme();
  const { t } = useTranslation('observations');

  return (
    <div className={`rounded-2xl border ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'}`}>
      {files.length > 0 || stacks.length > 0 ? (
        <>
          {/* Two columns on a phone; from sm, auto-fill rather than auto-fit, so a night with two files keeps two
              tile-sized columns instead of stretching each across half the page. */}
          <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-[repeat(auto-fill,minmax(200px,1fr))]">
            {galleryPage === 0 && stacks.map((stack, i) => (
              <div key={stack.id} className={`group min-w-0 ${compareMode ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}`}>
                <div className={`relative aspect-square overflow-hidden rounded-lg ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
                  <button
                    type="button"
                    onClick={() => { if (!compareMode) onOpenStack(i); }}
                    aria-label={stack.title || stack.originalName}
                    className="w-full h-full block cursor-pointer [&_canvas]:object-cover"
                  >
                    <FitsThumbnail url={stack.url} thumbUrl={stack.previewUrl ?? stack.thumbUrl ?? undefined} alt={stack.title || stack.originalName} stretch={1.0} isDark={isDark} />
                  </button>
                  <Tip
                    text={t('observationDetail.sessionFileGrid.download')}
                    describe={false}
                    className={`absolute top-1.5 ${isAdmin ? 'right-9' : 'right-1.5'} inline-flex`}
                  >
                    <a
                      href={stack.url}
                      download={stack.originalName}
                      aria-label={t('observationDetail.sessionFileGrid.download')}
                      className="p-1.5 rounded-full bg-black/45 text-white opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity hover:bg-black/70 focus-visible:ring-2 focus-visible:ring-accent-500"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </a>
                  </Tip>
                  {isAdmin && (
                    <Tip text={t('observationDetail.processedImagesGrid.delete')} describe={false} className="absolute top-1.5 right-1.5 inline-flex">
                      <button
                        type="button"
                        onClick={() => onDeleteStack(stack.id)}
                        aria-label={t('observationDetail.processedImagesGrid.delete')}
                        className="p-1.5 rounded-full bg-black/45 text-white opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity hover:bg-red-500 focus-visible:ring-2 focus-visible:ring-accent-500"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </Tip>
                  )}
                  {isAdmin && !compareMode && (
                    <ProcessLink
                      picture={{ name: stack.originalName, recordId: stack.id, path: stack.path }}
                      wrapClass="absolute top-1.5 right-[66px] inline-flex"
                      className="rounded-full bg-black/45 p-1.5 text-white opacity-0 transition-opacity hover:bg-black/70 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-accent-500 group-hover:opacity-100"
                    />
                  )}
                  <div className="absolute bottom-1.5 right-1.5 rounded-full bg-slate-950/70 px-2 py-0.5 text-[0.6875rem] font-medium text-white ring-1 ring-inset ring-white/15 pointer-events-none">
                    FIT
                  </div>
                </div>
                <div className="px-0.5 pt-1.5">
                  <p className={`flex items-center justify-between gap-2 text-[0.6875rem] ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                    <span className="truncate font-medium" title={stack.originalName}>{stack.title || stack.originalName}</span>
                    <span className={`shrink-0 tabular-nums text-[0.625rem] ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{formatBytes(stack.size)}</span>
                  </p>
                  <StackBadge image={stack} className={`mt-0.5 inline-flex max-w-full items-center gap-1 text-[0.6875rem] font-medium ${isDark ? 'text-accent-400' : 'text-accent-600'}`} />
                </div>
              </div>
            ))}
            {files.slice(galleryPage * GALLERY_PAGE_SIZE, (galleryPage + 1) * GALLERY_PAGE_SIZE).map((file, localIdx) => {
              const globalIdx = galleryPage * GALLERY_PAGE_SIZE + localIdx;
              const isSessionImage = sessionImagePath
                ? file.path === sessionImagePath
                : file.path === stackedImagePath && !sessionImagePath;
              const isImageFile = file.type === 'image' && !file.isThumbnail;
              // A stack or integration saved as FITS can be a finished picture too. Sub-frames never are: a night
              // holds hundreds and would flood the Processed tab and the Gallery.
              const canMarkProcessed = isImageFile || (file.type === 'fits' && file.fileType === 'stacked');
              const compareSlot = compareItems[0]?.key === file.path ? 1 : compareItems[1]?.key === file.path ? 2 : null;
              const isFitsInCompareMode = compareMode && file.type === 'fits';
              return (
                <div
                  key={file.path}
                  // An admin can drag a finished image onto the Processed tab to
                  // mark it processed (see ObservationTabs). Not in compare mode,
                  // where a click selects instead.
                  draggable={isAdmin && canMarkProcessed && !compareMode}
                  onDragStart={e => {
                    e.dataTransfer.setData(SESSION_FILE_DRAG_TYPE, file.path);
                    e.dataTransfer.effectAllowed = 'move';
                    onDragPathChange(file.path);
                  }}
                  onDragEnd={() => onDragPathChange(null)}
                  // A thumbnail with its caption under it, not a card inside the panel's card: 8px corners
                  // (docs/DESIGN.md section 5). Compare picks ring the picture.
                  className={`group min-w-0 cursor-pointer transition-opacity ${draggingPath === file.path ? 'opacity-40' : ''} ${
                    isFitsInCompareMode ? 'opacity-40 cursor-not-allowed' : ''
                  }`}
                >
                  {/* Image area */}
                  <div className={`relative aspect-square overflow-hidden rounded-lg ${isDark ? 'bg-slate-800' : 'bg-slate-100'} ${
                    compareSlot === 1 ? 'ring-2 ring-accent-500' : compareSlot === 2 ? 'ring-2 ring-violet-500' : ''
                  }`}>
                    <button
                      onClick={() => (compareMode && !isFitsInCompareMode) ? toggleCompareItem(file.path, { name: file.name, downloadUrl: file.downloadUrl, thumbUrl: file.thumbUrl, previewUrl: file.previewUrl, exposure: file.exposure, frameCount: file.frameCount, filter: file.filter }) : openGallery(globalIdx)}
                      className="w-full h-full block cursor-pointer [&_canvas]:object-cover"
                    >
                      {file.type === 'fits' ? (
                        <FitsThumbnail url={file.downloadUrl} thumbUrl={file.thumbUrl} stretch={1.0} isDark={isDark} />
                      ) : !canPreviewImage(file) ? (
                        // Defensive fallback for a format the server has flagged as
                        // untrustworthy to render (or an older response with no
                        // thumbUrl at all) — say what the file is instead of
                        // showing a blank or broken image.
                        <div className={`w-full h-full flex flex-col items-center justify-center gap-1.5 ${
                          isDark ? 'bg-slate-800/60 text-slate-400' : 'bg-slate-100 text-slate-500'
                        }`}>
                          <FileImage className="w-6 h-6" />
                          <span className="text-[0.625rem] font-medium tracking-wide">
                            {formatLabel(file.name)}
                          </span>
                          <span className="text-[0.625rem] opacity-70">{t('observationDetail.sessionFileGrid.noPreview')}</span>
                        </div>
                      ) : (
                        <img
                          src={thumbSrcFor(file)}
                          alt={file.name}
                          draggable={false}
                          className="w-full h-full object-cover"
                          onError={e => { if (e.target instanceof HTMLImageElement) e.target.style.display = 'none'; }}
                        />
                      )}
                    </button>

                    {/* Session image crown badge */}
                    {isSessionImage && isImageFile && (
                      <div className="absolute top-1.5 left-1.5 p-1.5 rounded-full bg-accent-400 text-slate-950 pointer-events-none">
                        <Crown className="w-3.5 h-3.5" />
                      </div>
                    )}

                    {/* Set as session image button (visible on hover) */}
                    {isImageFile && !isSessionImage && isAdmin && (
                      <Tip text={t('observationDetail.sessionFileGrid.setAsSessionImage')} describe={false} className="absolute top-1.5 left-1.5 inline-flex">
                        <button
                          type="button"
                          onClick={e => { e.stopPropagation(); handleSetSessionImage(file.path); }}
                          disabled={settingSessionImage}
                          aria-label={t('observationDetail.sessionFileGrid.setAsSessionImage')}
                          className="p-1.5 rounded-full bg-black/45 text-white opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity hover:bg-black/70 hover:text-accent-400 focus-visible:ring-2 focus-visible:ring-accent-500"
                        >
                          <Crown className="w-3.5 h-3.5" />
                        </button>
                      </Tip>
                    )}

                    {/* Mark as processed (admin, on hover). Same place and look as on the
                        object's All view, left of the star; the drag onto the Processed
                        tab is the shortcut for the same thing. */}
                    {canMarkProcessed && isAdmin && !compareMode && (
                      <Tip text={t('observationDetail.sessionFileGrid.markAsProcessed')} describe={false} className="absolute top-1.5 right-9 inline-flex">
  <button
                          onClick={e => { e.stopPropagation(); onMarkProcessed(file.path); }}
                          className="p-1.5 rounded-full bg-black/45 text-white opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity hover:bg-black/70 focus-visible:ring-2 focus-visible:ring-accent-500"
                          aria-label={t('observationDetail.sessionFileGrid.markAsProcessed')}
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                        </button>
                    </Tip>
                    )}

                    {/* Process a telescope's own stack. A FITS file has no star, so this takes its corner. */}
                    {file.type === 'fits' && file.fileType === 'stacked' && isAdmin && !compareMode && (
                      <ProcessLink
                        picture={{ name: file.name, path: file.path }}
                        wrapClass="absolute top-1.5 right-1.5 inline-flex"
                        className="rounded-full bg-black/45 p-1.5 text-white opacity-0 transition-opacity hover:bg-black/70 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-accent-500 group-hover:opacity-100"
                      />
                    )}

                    {/* Download button (images only, on hover), left of the other top-right buttons */}
                    {file.type === 'image' && (
                      <Tip
                        text={t('observationDetail.sessionFileGrid.download')}
                        describe={false}
                        className={`absolute top-1.5 ${canMarkProcessed && isAdmin && !compareMode ? 'right-[66px]' : 'right-9'} inline-flex`}
                      >
                        <a
                          href={file.downloadUrl}
                          download={file.name}
                          onClick={e => e.stopPropagation()}
                          aria-label={t('observationDetail.sessionFileGrid.download')}
                          className="p-1.5 rounded-full bg-black/45 text-white opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity hover:bg-black/70 focus-visible:ring-2 focus-visible:ring-accent-500"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </a>
                      </Tip>
                    )}

                    {/* Favorite button (images only), top right like the object's All view */}
                    {file.type === 'image' && !file.isThumbnail && (
                      <Tip
                        text={imageFavoriteSet.has(file.path) ? t('observationDetail.sessionFileGrid.removeFromFavorites') : t('observationDetail.sessionFileGrid.addToFavorites')}
                        describe={false}
                        className="absolute top-1.5 right-1.5 inline-flex"
                      >
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            onToggleFavorite(file.path, !imageFavoriteSet.has(file.path));
                          }}
                          aria-pressed={imageFavoriteSet.has(file.path)}
                          aria-label={imageFavoriteSet.has(file.path) ? t('observationDetail.sessionFileGrid.removeFromFavorites') : t('observationDetail.sessionFileGrid.addToFavorites')}
                          className={`p-1.5 rounded-full bg-black/45 transition-opacity focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-accent-500 ${
                            imageFavoriteSet.has(file.path) ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                          }`}
                        >
                          <Star className={`w-3.5 h-3.5 ${imageFavoriteSet.has(file.path) ? 'fill-accent-400 text-accent-400' : 'text-white'}`} />
                        </button>
                      </Tip>
                    )}

                    {/* File type, bottom left like the object's All view: FIT and TIFF are always labeled
                        (they are not pictures a browser shows as they are), and every type shows a small
                        dull label on hover. */}
                    {(() => {
                      const ext = file.name.split('.').pop()?.toUpperCase();
                      let label: string | null = null;
                      if (file.type === 'fits') label = 'FIT';
                      else if (ext === 'JPG' || ext === 'JPEG') label = 'JPG';
                      else if (ext === 'PNG') label = 'PNG';
                      else if (ext === 'TIFF' || ext === 'TIF') label = 'TIFF';
                      if (!label) return null;
                      return (
                        <div className="absolute bottom-1.5 right-1.5 rounded-full bg-slate-950/70 px-2 py-0.5 text-[0.6875rem] font-medium text-white ring-1 ring-inset ring-white/15 pointer-events-none">
                          {label}
                        </div>
                      );
                    })()}

                    {/* Compare selection badge */}
                    {compareSlot && (
                      <div className={`absolute top-1 left-1 w-6 h-6 rounded-full flex items-center justify-center text-white text-xs font-bold shadow-lg pointer-events-none ${
                        compareSlot === 1 ? 'bg-accent-500' : 'bg-violet-500'
                      }`}>
                        {compareSlot}
                      </div>
                    )}
                  </div>

                  {/* Footer — name + size (every tile shares the page's date), never darkened by hover */}
                  <div className="px-0.5 pt-1.5">
                    <p className={`flex items-center justify-between gap-2 text-[0.6875rem] ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                      <span className="truncate font-medium" title={file.name}>
                        {/* A stack's filename is mostly the same for every
                            file of the night; say what the file is instead. */}
                        {file.fileType === 'stacked' && file.frameCount
                          ? `${t('observationDetail.page.stacked')} · ${file.frameCount}${file.exposure ? ` × ${file.exposure}` : ''}`
                          : file.name}
                      </span>
                      {file.size > 0 && (
                        <span className={`shrink-0 tabular-nums text-[0.625rem] ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{formatBytes(file.size)}</span>
                      )}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Pagination */}
          {files.length > GALLERY_PAGE_SIZE && (
            <div className={`flex items-center justify-between px-4 pb-4 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              <span className="text-xs">
                {t('observationDetail.sessionFileGrid.showingRange', {
                  from: galleryPage * GALLERY_PAGE_SIZE + 1,
                  to: Math.min((galleryPage + 1) * GALLERY_PAGE_SIZE, files.length),
                  total: files.length,
                })}
              </span>
              <div className="flex items-center gap-1">
                <Tip text={t('list.previousPage')} describe={false} className="inline-flex">
                  <button
                    type="button"
                    onClick={() => setGalleryPage(p => Math.max(0, p - 1))}
                    disabled={galleryPage === 0}
                    aria-label={t('list.previousPage')}
                    className={`min-w-[44px] min-h-[44px] p-1.5 rounded-lg transition disabled:opacity-30 ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                </Tip>
                {Array.from({ length: Math.ceil(files.length / GALLERY_PAGE_SIZE) }, (_, i) => (
                  <button
                    key={i}
                    type="button"
                    aria-current={galleryPage === i ? 'page' : undefined}
                    onClick={() => setGalleryPage(i)}
                    className={`min-w-[44px] min-h-[44px] rounded-lg text-xs font-medium transition ${
                      galleryPage === i
                        ? choiceSelected(isDark)
                        : isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'
                    }`}
                  >
                    {i + 1}
                  </button>
                )).slice(
                  Math.max(0, galleryPage - 2),
                  Math.min(Math.ceil(files.length / GALLERY_PAGE_SIZE), galleryPage + 3)
                )}
                <Tip text={t('list.nextPage')} describe={false} className="inline-flex">
                  <button
                    type="button"
                    onClick={() => setGalleryPage(p => Math.min(Math.ceil(files.length / GALLERY_PAGE_SIZE) - 1, p + 1))}
                    disabled={galleryPage >= Math.ceil(files.length / GALLERY_PAGE_SIZE) - 1}
                    aria-label={t('list.nextPage')}
                    className={`min-w-[44px] min-h-[44px] p-1.5 rounded-lg transition disabled:opacity-30 ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </Tip>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className={`p-8 text-center ${isDark ? 'text-slate-400' : 'text-slate-400'}`}>
          {t('observationDetail.sessionFileGrid.empty')}
        </div>
      )}
    </div>
  );
}
