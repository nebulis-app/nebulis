/**
 * Moving between nights without going back through the index.
 *
 * The object page's Subframes tab is one night at a time, and the person working through an object
 * goes night, night, night. This is the control for that: where they are, the one before, the one
 * after, and the way out to the index.
 */
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { useSunWording } from './solarObjectContext';

export function NightStepper({ nights, current, onGo }: {
  /** Every night that has frames, newest first, as the index lists them. */
  nights: string[];
  current: string;
  onGo: (date: string | null) => void;
}) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const { context } = useSunWording();
  // The way back to the index is not a function of the night being found: a filtered-away or
  // deleted night would otherwise strand the page. Only the arrows need a known position.
  const at = nights.indexOf(current);
  if (nights.length < 2) return null;
  const known = at >= 0;

  const btn = `inline-flex h-6 w-6 items-center justify-center rounded-lg transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 disabled:opacity-30 disabled:cursor-not-allowed ${
    isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'
  }`;

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => onGo(null)}
        className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
          isDark ? 'text-accent-400 hover:bg-slate-800' : 'text-accent-600 hover:bg-slate-100'
        }`}
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        {t(context ? 'objectMedia.subNights.backDays' : 'objectMedia.subNights.back')}
      </button>
      {known && (
        <span className={`flex items-center gap-1 text-xs tabular-nums ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
          <button type="button" className={btn} disabled={at <= 0} onClick={() => onGo(nights[at - 1])} aria-label={t('objectMedia.nightIndex.previous')}>
            <ChevronLeft className="h-4 w-4" />
          </button>
          {/* Stepping keeps focus on the arrow, so the new position has to announce itself. */}
          <span aria-live="polite">{t('objectMedia.nightIndex.stepper', { index: at + 1, total: nights.length })}</span>
          <button type="button" className={btn} disabled={at >= nights.length - 1} onClick={() => onGo(nights[at + 1])} aria-label={t('objectMedia.nightIndex.after')}>
            <ChevronRight className="h-4 w-4" />
          </button>
        </span>
      )}
    </div>
  );
}
