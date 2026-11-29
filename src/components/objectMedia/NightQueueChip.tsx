/**
 * How one night of sub-frames stands: what is left to decide, or that nothing is.
 *
 * One chip, used by the object page's night index and by the Nights tab, so a night reads the same
 * sentence wherever it is listed. It never says "all decided" about a night that was not measured:
 * an unmeasured night is a different state, and saying so is the point.
 */
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CheckCircle2, Hourglass, Loader2 } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import type { NightQueue } from '../../lib/frameReview/logic';

export function NightQueueChip({ queue, failed, always = false }: {
  queue: NightQueue | undefined;
  failed?: boolean;
  /** Shown on a phone too, where a list row otherwise hides it. */
  always?: boolean;
}) {
  const shown = always ? 'inline-flex' : 'hidden sm:inline-flex';
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  // A night of the Sun, Moon or a planet has no review to report on.
  if (queue && !queue.graded) return null;
  if (failed) {
    return (
      <>
        <span className={`${shown} shrink-0 items-center gap-1 text-xs ${isDark ? 'text-red-300' : 'text-red-600'}`} aria-hidden="true">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          {t('objectMedia.nightIndex.checkFailed')}
        </span>
        <span className="sr-only">{t('objectMedia.nightIndex.checkFailed')}</span>
      </>
    );
  }
  if (!queue) {
    // Hidden with the chip it stands in for, so a phone sees the row rather than a pulsing bar.
    return <span className={`hidden h-4 w-24 animate-pulse rounded-lg sm:inline-block ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`} aria-hidden="true" />;
  }

  let text: string;
  let Icon: typeof Hourglass | null = Hourglass;
  let tone = isDark ? 'text-slate-500' : 'text-slate-400';

  if (queue.measuring) {
    text = t('objectMedia.nightIndex.measuring', { done: queue.measured, total: queue.total });
    Icon = Loader2;
    tone = isDark ? 'text-accent-300' : 'text-accent-700';
  } else if (queue.partlyMeasured) {
    text = t('objectMedia.nightIndex.partlyMeasured', { done: queue.measured, total: queue.total });
  } else if (queue.total > 0 && queue.measured === 0) {
    text = t('objectMedia.nightIndex.notMeasured');
  } else if (queue.toDecide > 0) {
    // Plain ink, no icon and no amber: on a cloudy object every night has a queue, and a warning on
    // every row stops meaning anything. The count is the information; amber is kept for the actions.
    text = queue.badToDecide.length > 0
      ? t('objectMedia.nightIndex.toDecideWithBad', { count: queue.toDecide, bad: queue.badToDecide.length })
      : t('objectMedia.nightIndex.toDecide', { count: queue.toDecide });
    Icon = null;
    tone = isDark ? 'text-slate-200' : 'text-slate-700';
  } else {
    text = t('objectMedia.nightIndex.allDecided');
    Icon = CheckCircle2;
    tone = isDark ? 'text-emerald-400' : 'text-emerald-600';
  }

  return (
    <>
      <span className={`${shown} shrink-0 items-center gap-1 text-xs ${tone}`} title={text} aria-hidden="true">
        {Icon && <Icon className={`h-3.5 w-3.5 shrink-0 ${queue.measuring ? 'animate-spin' : ''}`} />}
        {text}
      </span>
      {/* The count is the payload of the row, so it stays in the accessibility tree at phone widths
          even though the visual chip is hidden there until the mobile pass. */}
      <span className="sr-only">{text}</span>
    </>
  );
}
