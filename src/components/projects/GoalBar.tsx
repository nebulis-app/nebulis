import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import type { GoalFigures } from '../../lib/api/projects';
import { formatDuration } from '../../lib/captureMetrics';

/** How far the object's goals are, as one bar. Says so plainly when there is no goal. */
export function GoalBar({ goal }: { goal: GoalFigures | null }) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  if (!goal) return <p className={`text-xs ${quiet}`}>{t('noGoal')}</p>;
  const percent = goal.goalSec > 0 ? Math.min(100, Math.round((goal.doneSec / goal.goalSec) * 100)) : 0;
  return (
    <div className="space-y-1">
      <div
        className={`h-1.5 overflow-hidden rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}
        role="progressbar"
        aria-label={t('goalBar')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <div className="h-full rounded-full bg-accent-500" style={{ width: `${percent}%` }} />
      </div>
      <p className={`text-xs tabular-nums ${quiet}`}>
        {goal.leftSec > 0 ? t('goalLeft', { time: formatDuration(goal.leftSec) }) : t('goalMet')}
      </p>
    </div>
  );
}
