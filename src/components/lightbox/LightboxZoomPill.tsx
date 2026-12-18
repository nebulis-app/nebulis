import type { ReactNode } from 'react';
import { ChevronDown, Maximize, Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { LightboxMenu } from './LightboxMenu';
import type { ZoomControls } from './zoomControls';
import { Tip } from '../ui/Tip';

/**
 * Zoom as one small readout, the way Dropbox, Drive and Figma show it, instead of four buttons in the
 * toolbar. Scroll, pinch, double-click and the keys still do the zooming.
 *
 * It does not place itself: `LightboxFrame` (its `zoomPill` prop) docks it at the left end of the
 * thumbnail row, on the same line as the strip, or floats it at the foot of the picture when there is
 * no strip.
 *
 * `extra` floats just above the readout as another glass pill: the FITS viewer's stretch slider uses it. It takes its
 * surface from where the caller puts the readout, so beside the picture it matches the Fit button.
 * It is absolutely placed so it never makes the thumbnail row taller.
 */
export function LightboxZoomPill({ zoom, extra, onFullscreen }: {
  zoom: ZoomControls;
  extra?: ReactNode;
  /** Fullscreen sits beside the zoom: both change how the picture is looked at. */
  onFullscreen?: () => void;
}) {
  const { t } = useTranslation('library');
  return (
    <div className="relative flex items-center gap-2">
      {extra && <div className="absolute bottom-full left-0 mb-2">{extra}</div>}
      <LightboxMenu
        up
        label={t('lightboxFrame.zoomOptions')}
        trigger={
          <>
            <span className="tabular-nums">{zoom.isFit ? t('lightboxFrame.fitLabel') : `${zoom.zoomPercent}%`}</span>
            <ChevronDown className="h-3.5 w-3.5 text-white/50" />
          </>
        }
        triggerClassName="inline-flex h-9 items-center gap-1.5 rounded-full bg-black/30 pl-3.5 pr-2.5 text-[0.8125rem] font-medium text-white/90
          ring-1 ring-inset ring-white/10 backdrop-blur-sm outline-none transition hover:bg-black/50 hover:text-white
          focus-visible:ring-2 focus-visible:ring-white/60"
        items={[
          { key: 'fit', label: t('lightboxFrame.fitLabel'), icon: <Maximize className="h-4 w-4" />, onSelect: zoom.setFit },
          { key: 'actual', label: '100%', icon: <span className="text-[0.625rem] font-semibold">1:1</span>, onSelect: zoom.setActualSize },
          { key: 'in', label: t('lightboxFrame.zoomInAria'), icon: <ZoomIn className="h-4 w-4" />, onSelect: zoom.zoomIn, disabled: !zoom.canZoomIn },
          { key: 'out', label: t('lightboxFrame.zoomOutAria'), icon: <ZoomOut className="h-4 w-4" />, onSelect: zoom.zoomOut, disabled: !zoom.canZoomOut },
        ]}
      />
      {onFullscreen && (
        <Tip text={t('lightboxFrame.fullscreenTitle')} describe={false} className="inline-flex">
          <button
            type="button"
            onClick={onFullscreen}
            aria-label={t('lightboxFrame.fullscreenAria')}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-black/30 text-white/90
              ring-1 ring-inset ring-white/10 backdrop-blur-sm outline-none transition hover:bg-black/50 hover:text-white
              focus-visible:ring-2 focus-visible:ring-white/60"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
        </Tip>
      )}
    </div>
  );
}
