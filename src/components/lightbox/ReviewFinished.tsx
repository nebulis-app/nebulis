/**
 * What the viewer says when the last frame of the queue is decided: it is finished, here is what the night came to, and
 * one click goes back. Without it the viewer sat on the last frame with a line of small green text, and leaving meant
 * finding the close button.
 *
 * It covers the picture but never closes anything on its own, and "Keep looking" puts it away for a last look at the
 * frames. The viewer's night-side stage is dark in every theme, so the colors here do not follow the page's theme.
 */
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Layers } from 'lucide-react';

export interface ReviewFinishedProps {
  total: number;
  kept: number;
  rejected: number;
  /** Kept frames the analyzer graded bad: they will go into a stack, so the card says so. */
  keptBad: number;
  /** Back to the list the viewer was opened from. */
  onBack: () => void;
  /** Stacking export for this night, when the page offers one. Closes the viewer first. */
  onExport?: () => void;
  /** Put the card away and stay on the frame. */
  onStay: () => void;
}

export function ReviewFinished({ total, kept, rejected, keptBad, onBack, onExport, onStay }: ReviewFinishedProps) {
  const { t } = useTranslation('library');
  const back = useRef<HTMLButtonElement>(null);
  // Focus lands on the way back, so Enter is all it takes to leave.
  useEffect(() => { back.current?.focus(); }, []);

  const focusRing = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-400';
  return (
    <div
      className="absolute inset-0 z-20 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      role="group"
      aria-label={t('galleryModal.finished.title', { count: total })}
    >
      <div className="w-full max-w-sm rounded-2xl border border-white/15 bg-slate-950/95 p-6 text-center shadow-2xl">
        <CheckCircle2 className="mx-auto h-9 w-9 text-emerald-300" aria-hidden="true" />
        <h3 className="mt-3 text-base font-semibold text-white">{t('galleryModal.finished.title', { count: total })}</h3>
        <p className="mt-1 text-sm text-white/65">{t('galleryModal.finished.counts', { kept, rejected })}</p>
        {keptBad > 0 && (
          <p className="mt-2 text-xs text-amber-300">{t('galleryModal.finished.keptBad', { count: keptBad })}</p>
        )}
        <div className="mt-5 flex flex-col gap-2">
          <button
            ref={back}
            type="button"
            onClick={onBack}
            className={`rounded-xl bg-accent-500 px-4 py-2.5 text-sm font-semibold text-slate-900 transition hover:bg-accent-400 ${focusRing}`}
          >
            {t('galleryModal.finished.back')}
          </button>
          {onExport && (
            <button
              type="button"
              onClick={onExport}
              className={`inline-flex items-center justify-center gap-2 rounded-xl bg-white/[0.07] px-4 py-2.5 text-sm font-medium text-white/90 ring-1 ring-inset ring-white/15 transition hover:bg-white/15 hover:text-white ${focusRing}`}
            >
              <Layers className="h-4 w-4" aria-hidden="true" />
              {t('galleryModal.finished.export')}
            </button>
          )}
          <button
            type="button"
            onClick={onStay}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium text-white/55 transition hover:text-white/85 ${focusRing}`}
          >
            {t('galleryModal.finished.stay')}
          </button>
        </div>
      </div>
    </div>
  );
}
