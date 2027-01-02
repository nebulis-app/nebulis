import { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react';
import { Tip } from './ui/Tip';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ZoomIn, ZoomOut, RotateCw, Contrast, Loader2 } from 'lucide-react';
import { fetchBinary } from '../lib/api/client';
import { parseFits, renderFitsToCanvas, unlessDamaged } from '../lib/fits';
import { FITS_GC_MS, fitsFrameSizeQuery } from './lightbox/prefetchFits';
import { FITS_DEFAULT_STRETCH } from './lightbox/zoomControls';
import { formatDateTime } from '../lib/formatLocale';

interface FitsViewerProps {
  url: string;
  isDark: boolean;
  filePath?: string;
  /** A small picture of the frame the server has already rendered. With `hideControls` (the lightbox) it is shown
   *  straight away and the real frame is only fetched when zoom or stretch asks for more than a JPEG can give. */
  previewUrl?: string | null;
  /** When true, the controls toolbar is hidden — caller manages zoom/stretch in a header. */
  hideControls?: boolean;
  /** Controlled zoom; null means fit-to-container. Ignored when hideControls is false. */
  externalZoom?: number | null;
  /** Controlled stretch (0–1). Ignored when hideControls is false. */
  externalStretch?: number;
  /** Called whenever the fit-to-container zoom is (re)computed. */
  onFitZoomComputed?: (fz: number) => void;
  /** Pixel dimensions of the decoded frame, once they are known. Lets a caller
   *  size its own layout to the frame's shape (the lightbox sizes its panel). */
  onNaturalSize?: (width: number, height: number) => void;
  /** With `hideControls`: asked for a new zoom by a wheel or trackpad pinch over the frame. */
  onZoomChange?: (zoom: number | null) => void;
  /** Initial uncontrolled zoom (e.g. 0.32 for 32%). Overridden once the user zooms. */
  initialZoom?: number;
}

/**
 * The server's FITS preview, shown at the size the real frame will have.
 *
 * The preview is the whole frame at its own shape, with no black bars, so it fills the frame's box: the same size the
 * canvas that replaces it will be. `object-fit: contain` keeps it in proportion even if that size is briefly wrong,
 * as it can be while the next frame's header is still loading.
 */
function PreviewPicture({ src, frameW, frameH, zoom, onError }: {
  src: string | undefined; frameW: number; frameH: number; zoom: number; onError: () => void;
}) {
  // The frame size comes from the header and may not have arrived yet. The picture stays hidden until it is known, so it
  // does not appear at one size and then jump to another.
  if (frameW <= 0 || frameH <= 0) {
    return <img src={src} alt="" draggable={false} onError={onError} className="select-none" style={{ display: 'block', maxWidth: '100%', maxHeight: '100%', visibility: 'hidden' }} />;
  }
  return (
    <img
      src={src}
      alt=""
      draggable={false}
      onError={onError}
      className="flex-shrink-0 select-none"
      style={{ display: 'block', width: Math.round(frameW * zoom), height: Math.round(frameH * zoom), maxWidth: 'none', objectFit: 'contain' }}
    />
  );
}

export function FitsViewer({
  url,
  isDark,
  filePath,
  previewUrl,
  hideControls = false,
  externalZoom,
  externalStretch,
  onFitZoomComputed,
  onNaturalSize,
  onZoomChange,
  initialZoom,
}: FitsViewerProps) {
  const { t } = useTranslation('library');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Internal stretch — only used when hideControls=false
  const [internalStretch, setInternalStretch] = useState(FITS_DEFAULT_STRETCH);
  const stretch = hideControls && externalStretch !== undefined ? externalStretch : internalStretch;

  // The preview is a small JPEG the server renders and caches. The real frame is a download of tens of megabytes that
  // is then decoded, debayered and stretched on this tab's main thread, which is what made opening a frame slow. So a
  // caller that has a preview shows that first, and the real frame is only fetched once the user asks for something a
  // JPEG cannot give: zooming past fit, or moving the stretch. A frame fetched earlier is used as it is.
  const previewing = hideControls && !!previewUrl;

  // The preview is smaller than the frame, so the true frame size comes from its header (a few KB). It keeps the zoom
  // readout and the fit scale honest while only the preview is on screen.
  // The previous frame's size stands in while the next one's arrives, so stepping between frames never shows a
  // preview laid out for the wrong shape. Frames from one sensor share a shape, and the right size follows at once.
  const dimsQuery = useQuery({
    ...fitsFrameSizeQuery(filePath ?? ''),
    enabled: previewing && !!filePath,
    placeholderData: keepPreviousData,
  });
  const dims = dimsQuery.data ?? null;
  // Without the frame size a preview cannot be scaled like the real thing, so fall back to loading the frame.
  // A preview the server cannot draw gives way to the frame itself, which says what is wrong with it.
  const [failedPreview, setFailedPreview] = useState<string | null>(null);
  const previewUsable = previewing && !!filePath && !dimsQuery.isError && failedPreview !== previewUrl;

  const wantsFull = !previewUsable
    || (externalZoom !== undefined && externalZoom !== null)
    || (externalStretch !== undefined && externalStretch !== FITS_DEFAULT_STRETCH);

  // Cached by url (same key namespace as FitsThumbnail/FitsPreview) so
  // navigating away and back to this file — or reopening it in the lightbox
  // after already having viewed it in the grid — doesn't re-download it.
  // staleTime: Infinity because the bytes at a given library URL never change.
  // While `enabled` is false a frame that is already cached is still returned.
  const fitsQuery = useQuery({
    queryKey: ['fits-binary', url],
    queryFn: async ({ signal }) => parseFits(await fetchBinary(url, signal, t), t),
    enabled: unlessDamaged(wantsFull),
    staleTime: Infinity,
    gcTime: FITS_GC_MS,
    retry: false,
  });
  const fitsData = fitsQuery.data ?? null;
  const showPreview = previewUsable && !fitsData;
  const loading = fitsQuery.isPending;
  const error = fitsQuery.error instanceof Error ? fitsQuery.error.message : null;

  // Size of the frame in pixels, from the decoded data once there is some, else from the header.
  const frameW = fitsData?.width ?? dims?.width ?? 0;
  const frameH = fitsData?.height ?? dims?.height ?? 0;

  // Internal zoom state — only used when hideControls=false
  const [fitZoom, setFitZoom] = useState<number | null>(null);
  const [userZoom, setUserZoom] = useState<number | null>(initialZoom ?? null);
  const internalZoom = userZoom ?? fitZoom ?? 1;

  // Effective zoom: external when controlled, internal otherwise
  const zoom = hideControls
    ? (externalZoom !== undefined && externalZoom !== null ? externalZoom : fitZoom ?? 1)
    : internalZoom;

  useEffect(() => {
    if (frameW > 0) onNaturalSize?.(frameW, frameH);
  }, [frameW, frameH, onNaturalSize]);

  const computeFit = useCallback(() => {
    const el = containerRef.current;
    if (!el || frameW <= 0) return;
    const cw = el.clientWidth || el.offsetWidth;
    const ch = el.clientHeight || el.offsetHeight;
    if (cw > 10 && ch > 10) {
      const fz = Math.min(cw / frameW, ch / frameH, 1);
      setFitZoom(fz);
      onFitZoomComputed?.(fz);
    }
  }, [frameW, frameH, onFitZoomComputed]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || frameW <= 0) return;
    computeFit();
    const observer = new ResizeObserver(computeFit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [frameW, computeFit, showPreview]);

  // Wheel and trackpad pinch over the frame zoom the frame, not the page.
  // Chrome and Firefox report a pinch as a `wheel` with `ctrlKey`, Safari as
  // `gesturestart`/`gesturechange`; both have to be canceled natively
  // (non-passive) or the browser zooms the whole page. The point under the
  // pointer stays put: `pendingAnchor` is applied once the new size is laid out.
  const zoomRef = useRef(zoom);
  useLayoutEffect(() => { zoomRef.current = zoom; }, [zoom]);
  const zoomMax = hideControls ? 16 : 4;
  const applyZoom = useCallback((next: number) => {
    // Never smaller than Fit, the same as the image viewer: past it the frame only shrinks inside an empty stage.
    // Reaching Fit hands control back to it, so the frame re-fits with its pane and a preview stays a preview.
    const clamped = fitZoom !== null && next <= fitZoom + 1e-6 ? null : Math.min(zoomMax, next);
    if (hideControls) onZoomChange?.(clamped);
    else setUserZoom(clamped);
  }, [fitZoom, hideControls, onZoomChange, zoomMax]);
  const pendingAnchor = useRef<{ fx: number; fy: number; clientX: number; clientY: number } | null>(null);
  const gestureStartZoom = useRef<number | null>(null);

  const zoomAt = useCallback((next: number, clientX: number, clientY: number) => {
    const box = containerRef.current?.firstElementChild?.getBoundingClientRect();
    if (box && box.width > 0 && box.height > 0) {
      pendingAnchor.current = {
        fx: (clientX - box.left) / box.width,
        fy: (clientY - box.top) / box.height,
        clientX,
        clientY,
      };
    }
    applyZoom(next);
  }, [applyZoom]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        zoomAt(zoomRef.current * Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
        return;
      }
      // Two-finger trackpad scroll (or the wheel) pans the zoomed frame.
      el.scrollLeft += e.deltaX;
      el.scrollTop += e.deltaY;
    };
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      gestureStartZoom.current = zoomRef.current;
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      if (!('scale' in e) || !('clientX' in e) || !('clientY' in e)) return;
      const { scale, clientX, clientY } = e;
      if (typeof scale !== 'number' || typeof clientX !== 'number' || typeof clientY !== 'number') return;
      if (!Number.isFinite(scale) || scale <= 0) return;
      zoomAt((gestureStartZoom.current ?? zoomRef.current) * scale, clientX, clientY);
    };
    const onGestureEnd = () => { gestureStartZoom.current = null; };
    // Click and hold with a mouse (or pen) drags the frame, once it overflows the pane.
    let drag: { x: number; y: number; left: number; top: number } | null = null;
    const onPointerMove = (e: PointerEvent) => {
      if (!drag) return;
      el.scrollLeft = drag.left - (e.clientX - drag.x);
      el.scrollTop = drag.top - (e.clientY - drag.y);
    };
    const endDrag = () => {
      drag = null;
      el.style.cursor = '';
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerup', endDrag);
      document.removeEventListener('pointercancel', endDrag);
    };
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || e.button !== 0) return;
      if ((e.target as Element).closest('button, a, input')) return;
      if (el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1) return;
      e.preventDefault();
      drag = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
      el.style.cursor = 'grabbing';
      document.addEventListener('pointermove', onPointerMove);
      document.addEventListener('pointerup', endDrag);
      document.addEventListener('pointercancel', endDrag);
    };
    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGestureStart);
    el.addEventListener('gesturechange', onGestureChange);
    el.addEventListener('gestureend', onGestureEnd);
    return () => {
      endDrag();
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
      el.removeEventListener('gestureend', onGestureEnd);
    };
  }, [zoomAt]);

  useLayoutEffect(() => {
    const a = pendingAnchor.current;
    const el = containerRef.current;
    const box = el?.firstElementChild?.getBoundingClientRect();
    if (!a || !el || !box) return;
    pendingAnchor.current = null;
    el.scrollLeft += box.left + a.fx * box.width - a.clientX;
    el.scrollTop += box.top + a.fy * box.height - a.clientY;
  }, [zoom]);

  useEffect(() => {
    if (!fitsData || !canvasRef.current) return;
    renderFitsToCanvas(canvasRef.current, fitsData, stretch, 'gray', window.devicePixelRatio || 1);
  }, [fitsData, stretch]);

  return (
    <div className={hideControls ? 'w-full h-full flex flex-col' : 'space-y-4'}>
      {/* Loading / error */}
      {(loading || error) && !fitsData && !showPreview && (
        <div className={`flex items-center justify-center h-64 rounded-xl px-6 text-center text-sm ${
          error
            ? isDark ? 'bg-slate-900 text-danger-500' : 'bg-red-50 text-danger-600'
            : isDark ? 'bg-slate-900' : 'bg-slate-100'
        }`}>
          {error ? error : (
            <div className="flex items-center gap-3">
              <RotateCw className="w-5 h-5 animate-spin text-accent-500" />
              <span className={isDark ? 'text-slate-400' : 'text-slate-500'}>{t('fitsViewer.loadingFitsData')}</span>
            </div>
          )}
        </div>
      )}

      {(fitsData || showPreview) && (<>

      {/* Standalone controls — only rendered when not controlled by a parent */}
      {fitsData && !hideControls && (
        <div className={`flex flex-wrap items-center gap-4 p-3 rounded-xl ${isDark ? 'bg-slate-900' : 'bg-slate-100'}`}>
          <div className="flex items-center gap-2">
            <Tip text={t('fitsViewer.zoomOut')} describe={false} className="inline-flex">
              <button
                type="button"
                onClick={() => applyZoom(internalZoom - 0.1)}
                aria-label={t('fitsViewer.zoomOut')}
                className={`p-2 rounded-lg transition ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-200'}`}
              >
                <ZoomOut className="w-4 h-4" />
              </button>
            </Tip>
            <span className="text-sm font-medium w-14 text-center">{Math.round(internalZoom * 100)}%</span>
            <Tip text={t('fitsViewer.zoomIn')} describe={false} className="inline-flex">
              <button
                type="button"
                onClick={() => setUserZoom(Math.min(4, internalZoom + 0.1))}
                aria-label={t('fitsViewer.zoomIn')}
                className={`p-2 rounded-lg transition ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-200'}`}
              >
                <ZoomIn className="w-4 h-4" />
              </button>
            </Tip>
            <button
              onClick={() => setUserZoom(null)}
              className={`px-2 py-1 rounded-lg text-xs font-medium transition ${isDark ? 'hover:bg-slate-800 text-slate-400' : 'hover:bg-slate-200 text-slate-500'}`}
            >
              {t('fitsViewer.fit')}
            </button>
            <button
              onClick={() => setUserZoom(1)}
              className={`px-2 py-1 rounded-lg text-xs font-medium transition ${isDark ? 'hover:bg-slate-800 text-slate-400' : 'hover:bg-slate-200 text-slate-500'}`}
            >
              1:1
            </button>
          </div>

          <div className="flex items-center gap-2">
            <Contrast className="w-4 h-4 text-slate-500" />
            <input aria-label={t('fitsViewer.stretch')}
              type="range" min="0" max="1" step="0.01" value={internalStretch}
              onChange={e => setInternalStretch(parseFloat(e.target.value))}
              className="w-32 accent-accent-500"
            />
            <span className="text-xs text-slate-500 w-10">{t('fitsViewer.stretch')}</span>
          </div>

          <span className={`text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
            {t('fitsViewer.dimensions', { width: fitsData.width, height: fitsData.height })}
          </span>

          {fitsData?.header?.['DATE-OBS'] && (() => {
            const raw = String(fitsData.header['DATE-OBS']);
            const utc = raw.endsWith('Z') ? raw : raw + 'Z';
            return (
              <span className={`text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                {formatDateTime(new Date(utc), { dateStyle: 'medium', timeStyle: 'medium' })}
              </span>
            );
          })()}

        </div>
      )}

      {/* Canvas */}
      <div
        ref={containerRef}
        // Bordered black card on its own; nothing at all when the caller owns
        // the surround. In the lightbox the stage is already a black mat, so
        // the border and fill drew a second rectangle inside it: a wide box
        // with a hairline edge around a narrow portrait frame, which is not
        // what the JPG next to it in the same session looks like.
        className={`relative flex items-center justify-center overflow-auto ${
          hideControls
            ? 'flex-1 min-h-0'
            : `min-h-[300px] max-h-[65vh] rounded-xl border ${
                isDark ? 'border-slate-800 bg-black' : 'border-slate-200 bg-slate-950'
              }`
        }`}
      >
        {fitsData ? (
          <canvas
            ref={canvasRef}
            style={{
              display: 'block',
              width: Math.round(fitsData.width * zoom),
              height: Math.round(fitsData.height * zoom),
            }}
          />
        ) : (
          <PreviewPicture src={previewUrl ?? undefined} frameW={frameW} frameH={frameH} zoom={zoom} onError={() => setFailedPreview(previewUrl ?? null)} />
        )}

        {showPreview && wantsFull && !error && (
          <div className="absolute left-3 top-3 flex items-center gap-2 rounded-lg bg-black/60 px-2.5 py-1.5 text-xs text-white/80">
            <Loader2 className="h-3 w-3 animate-spin" />
            {t('fitsViewer.loadingFitsData')}
          </div>
        )}
        {showPreview && error && (
          <span className="on-dark absolute left-3 top-3 rounded-lg bg-red-900/80 px-2.5 py-1.5 text-xs text-red-300">{error}</span>
        )}

      </div>

      </>)}

    </div>
  );
}
