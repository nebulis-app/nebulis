import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { Contrast } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { FITS_DEFAULT_STRETCH } from './zoomControls';

/**
 * The FITS viewer's stretch, floating above the zoom readout.
 *
 * Upright from `sm` up, in the column the viewer keeps free beside the frame, so it has twice the travel and covers
 * nothing. A phone keeps it flat: a downward drag there is how the viewer is closed.
 *
 * The input stays a real range input, because arrow keys are its keyboard interface and the viewer's own key handler
 * leaves inputs alone. For the same reason a mouse or touch drag hands focus back to the viewer when it ends:
 * otherwise K, X and the arrows stay dead until something else is clicked. Focus reached by keyboard stays put.
 */
export function StretchSlider({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const { t } = useTranslation('library');
  const upright = useMediaQuery('(min-width: 640px)');

  const releaseFocus = (e: ReactPointerEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const dialog = input.closest<HTMLElement>('[role="dialog"]');
    if (dialog) dialog.focus({ preventScroll: true });
    else input.blur();
  };

  return (
    <div
      data-stretch-control=""
      // A drag that starts here is for the slider, never the viewer's swipe down to close.
      onPointerDown={e => e.stopPropagation()}
      className={`flex items-center gap-2 rounded-full bg-black/30 ring-1 ring-inset ring-white/10 backdrop-blur-sm ${
        upright ? 'w-9 flex-col-reverse py-3' : 'h-9 pl-2.5 pr-3'
      }`}
    >
      <Contrast className="h-3.5 w-3.5 flex-shrink-0 text-white/50" />
      <input
        type="range" min="0" max="1" step="0.01" value={value}
        onChange={e => onChange(parseFloat(e.target.value))}
        onDoubleClick={() => onChange(FITS_DEFAULT_STRETCH)}
        onPointerUp={releaseFocus}
        onPointerCancel={releaseFocus}
        // Bottom to top, so up is more. The height gives way on a short window, below the previous-frame arrow.
        style={{
          '--fill': `${value * 100}%`,
          ...(upright ? { writingMode: 'vertical-lr', direction: 'rtl' } : null),
        } as CSSProperties}
        className={`stretch-range touch-none ${upright ? 'h-[min(10rem,20dvh)] w-9' : 'h-9 w-16'}`}
        aria-orientation={upright ? 'vertical' : 'horizontal'}
        title={t('fitsViewer.stretch')}
        aria-label={t('fitsViewer.stretch')}
      />
    </div>
  );
}
