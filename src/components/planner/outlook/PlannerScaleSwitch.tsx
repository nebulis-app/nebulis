/**
 * Night, Week, Month, Year: how far the Planner looks. The night is the planner as it always was; the other three
 * are the outlook (PlannerOutlook). Shown at the top of both, in the same place.
 */
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../hooks/useTheme';
import { OUTLOOK_SCALES, type OutlookScale } from './outlookRange';

interface Props {
  /** Null = the night planner. */
  value: OutlookScale | null;
  onChange: (scale: OutlookScale | null) => void;
}

export function PlannerScaleSwitch({ value, onChange }: Props) {
  const { t } = useTranslation('planner');
  const { isDark } = useTheme();
  const options: (OutlookScale | null)[] = [null, ...OUTLOOK_SCALES];
  return (
    <div
      role="radiogroup"
      aria-label={t('outlook.scaleLabel')}
      className={`inline-flex shrink-0 rounded-xl p-0.5 text-[0.8125rem] font-medium ${isDark ? 'bg-slate-800/80' : 'bg-slate-100'}`}
    >
      {options.map(o => {
        const on = o === value;
        return (
          <button
            key={o ?? 'night'}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => { if (!on) onChange(o); }}
            className={`rounded-lg px-3 py-1 transition-colors ${
              on
                ? isDark ? 'bg-slate-600 text-white shadow-sm' : 'bg-white text-slate-900 shadow-sm'
                : isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            {t(`outlook.scale.${o ?? 'night'}`)}
          </button>
        );
      })}
    </div>
  );
}
