import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckSquare, Square } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import type { useStackableNights } from '../../hooks/useStackableNights';
import { nightLabel } from '../../lib/stackLabels';

/** Which nights go in: one tick box per night with sub-frames. */
export function NightPicker({ nights }: { nights: ReturnType<typeof useStackableNights> }) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const { loaded, nights: list, dates, allPicked, toggle, toggleAll } = nights;
  const picked = useMemo(() => new Set(dates), [dates]);
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const strong = isDark ? 'text-slate-100' : 'text-slate-800';
  return (
    <fieldset>
      <legend className={`mb-1.5 flex w-full items-center justify-between text-xs font-medium ${strong}`}>
        {t('stackingExport.nights')}
        {list.length > 1 && (
          <button
            type="button"
            onClick={toggleAll}
            className={`text-[0.6875rem] font-normal underline ${muted}`}
          >
            {allPicked ? t('stackingExport.selectNone') : t('stackingExport.selectAll')}
          </button>
        )}
      </legend>
      {loaded && list.length === 0 && <p className={`text-xs ${muted}`}>{t('stackingExport.noNights')}</p>}
      <div className="flex flex-wrap gap-1.5">
        {list.map(s => {
          const on = picked.has(s.date);
          return (
            <button
              key={s.date}
              type="button"
              role="checkbox"
              aria-checked={on}
              onClick={() => toggle(s.date)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition ${
                on
                  ? isDark ? 'border-accent-500/40 bg-accent-500/10 text-slate-100' : 'border-accent-300 bg-accent-50 text-accent-800'
                  : isDark ? 'border-slate-700 text-slate-400 hover:bg-slate-800' : 'border-slate-200 text-slate-500 hover:bg-slate-50'
              }`}
            >
              {on ? <CheckSquare className="h-3.5 w-3.5 text-accent-500" /> : <Square className="h-3.5 w-3.5" />}
              {nightLabel(s.date)}
              <span className={`tabular-nums ${muted}`}>{s.subFrameCount}</span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
