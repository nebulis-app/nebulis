import { Tip } from '../ui/Tip';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { AnnotationOverlay } from '../lightbox/AnnotationOverlay';
import { AnnotationInfoCard } from '../lightbox/AnnotationInfoCard';
import type { AnnotationData } from '../../lib/api/annotate';

interface Props {
  data: AnnotationData | undefined;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  loading: boolean;
  /** An admin may install the plate solver. */
  canInstall?: boolean;
  onInstall?: () => void;
  installPending?: boolean;
  /** How far the picture is zoomed (1 = the whole picture). The rings follow it; their size on screen does not change. */
  scale?: number;
  /** Where the zoomed picture sits, so an open card moves with the ring it belongs to. */
  pan?: { x: number; y: number };
  /** The box that does not zoom. Notes and the details card go there, so they stay on screen while the picture moves. */
  host?: HTMLElement | null;
}

/**
 * The same rings, names and (i) cards the image viewer draws, over a picture that does not zoom. It fills the box its parent gives it,
 * which must be the same box as the picture (an `inset-0` box around the image, or a shrink-wrapped wrapper), and works out the picture's
 * scale from that box, so the rings stay on their stars at any size, in the small panel and enlarged.
 */
export function LiveAnnotationLayer({ data, selectedId, onSelect, loading, canInstall = false, onInstall, installPending = false, scale = 1, pan = { x: 0, y: 0 }, host = null }: Props): ReactNode {
  const { t } = useTranslation('library');
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(el.getBoundingClientRect().width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const natural = data && data.imageWidth > 0 && data.imageHeight > 0 ? { w: data.imageWidth, h: data.imageHeight } : null;
  const zoom = natural && width > 0 ? width / natural.w : 0;
  // `zoom` is the picture's real size on screen now; the size that shows it whole is `scale` times smaller.
  const fit = { zoom, fitZoom: zoom / scale, natural, rotation: 0 };
  const selected = data?.annotations.find(a => a.id === selectedId) ?? null;
  const solverState = data?.solver.state;
  const installing = installPending || solverState === 'downloading' || solverState === 'extracting';
  const canOfferInstall = canInstall && !!onInstall && data?.solver.supported === true && !data.solver.ready && !installing;
  const note = loading && !data ? t('annotate.loading')
    : installing ? t(solverState === 'extracting' ? 'annotate.install.extracting' : 'annotate.install.downloading')
      : data?.solve.state === 'running' ? t('annotate.solving')
        : data?.solve.state === 'failed' && data.quality !== 'solved' ? t('annotate.solveFailed')
          : data?.quality === 'unavailable' && data.reason ? t(`annotate.reason.${data.reason}`)
            : data && data.quality !== 'unavailable' && data.annotations.length === 0 ? t('annotate.none')
              : null;

  const floating = (
    <div className="pointer-events-none absolute inset-0">
      {selected && natural && <div className="pointer-events-auto"><AnnotationInfoCard annotation={selected} zp={{ zoom, rotation: 0, pan }} onClose={() => onSelect(null)} /></div>}
      <div className="absolute left-2 top-14 flex max-w-[calc(100%-1rem)] flex-col items-start gap-1.5">
        {note && <p role="status" className="rounded-lg bg-black/65 px-2.5 py-1.5 text-xs text-white/90 backdrop-blur-sm">{note}</p>}
        {canOfferInstall && data?.quality !== 'solved' && (
          <Tip text={t('annotate.install.detail')} describe={false} className="pointer-events-auto inline-flex">
            <button type="button" onClick={onInstall} className="pointer-events-auto rounded-lg bg-accent-500/90 px-2.5 py-1.5 text-xs font-semibold text-black transition hover:bg-accent-400">
              {t('annotate.install.cta')}
            </button>
          </Tip>
        )}
      </div>
    </div>
  );

  return (
    <div ref={box} className="pointer-events-none absolute inset-0">
      {data && data.quality !== 'unavailable' && natural && zoom > 0 && (
        <AnnotationOverlay data={data} zp={fit} selectedId={selectedId} onSelect={onSelect} />
      )}
      {host ? createPortal(floating, host) : floating}
    </div>
  );
}
