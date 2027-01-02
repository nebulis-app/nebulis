import { useTranslation } from 'react-i18next';
import { useBuiltInTools } from '../../hooks/useBuiltInTools';
import { useTheme } from '../../hooks/useTheme';
import type { ProjectStatus } from '../../lib/api/projects';

/** A project's worked-out status. Amber for the one you can act on now, emerald for done. */
/** `toReview`: frames still wait for a decision, so "ready to stack" would be a step too early. */
export function StatusChip({ status, toReview = false }: { status: ProjectStatus; toReview?: boolean }) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const { stacking } = useBuiltInTools();
  const shown = (status === 'ready' || status === 'pictureReady') && toReview ? 'review'
    : !stacking && status === 'ready' ? 'readyToExport'
    : !stacking && status === 'stacked' ? 'pictured'
    : status;
  const tone = status === 'ready'
    ? isDark ? 'bg-accent-500/15 text-accent-400' : 'bg-accent-500/15 text-accent-700'
    : status === 'stacked' || status === 'pictureReady' || status === 'finished'
      ? isDark ? 'bg-emerald-500/10 text-emerald-400' : 'bg-emerald-500/10 text-emerald-700'
      : isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600';
  return <span className={`inline-flex shrink-0 items-center rounded-lg px-2 py-0.5 text-xs font-medium ${tone}`}>{t(`status.${shown}`)}</span>;
}
