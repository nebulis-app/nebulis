import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import type { BestResult } from '../../lib/api/planner';

/**
 * The one thing a list says about a ranked target: how much is left on something already started, or that it is done.
 * The reasons are in the target window (ObjectBest) and in the Planner's opened row.
 */
export function BestTag({ best }: { best: BestResult | undefined }) {
  const { t, i18n } = useTranslation('planner');
  const { isDark } = useTheme();
  const left = best?.reasons.find(r => r.key === 'leftToDo' || r.key === 'goalLeft')?.hours;
  if (!best || (!best.finished && left === undefined)) return null;
  const hours = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 }).format(left ?? 0);
  return (
    <span className={`inline-block shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[0.6875rem] font-medium ${isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-700'}`}>
      {best.finished ? t('best.done') : t('best.toGo', { hours })}
    </span>
  );
}
