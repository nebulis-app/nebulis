import { useTranslation } from 'react-i18next';
import { useReturnsText } from '../../hooks/useReturnsText';

/**
 * A night with nothing to rate, so a dash stands where the score dial would: the Sun never sets, or twilight never
 * fades enough for deep sky.
 */
export function NoScoreNight({ isDark, level, nextDarkDate }: { isDark: boolean; level: 'sun_up' | 'too_bright'; nextDarkDate?: string | null }) {
  const { t } = useTranslation('common');
  const returns = useReturnsText(nextDarkDate);
  const line = [level === 'too_bright' ? t('nightLevel.moonAndPlanets') : null, returns].filter(Boolean).join(' ');
  return (
    <section className={`flex items-center gap-5 rounded-2xl border p-6 ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'}`}>
      <span aria-hidden="true" className={`flex h-20 w-20 shrink-0 items-center justify-center rounded-full border-4 text-2xl ${isDark ? 'border-slate-700 text-slate-400' : 'border-slate-200 text-slate-500'}`}>—</span>
      <div>
        <h2 className={`font-display text-2xl font-bold ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>{t(level === 'sun_up' ? 'nightVerdict.sunUp' : 'nightVerdict.noDarkness')}</h2>
        {line && <p className={`mt-1 text-sm ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>{line}</p>}
      </div>
    </section>
  );
}
