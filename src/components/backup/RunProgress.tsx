/**
 * What a running sync is doing: one line saying what is being copied, the bar, and one line of
 * figures. It sits on the row of the telescope being synced, so the page shows progress where the
 * telescope is rather than in a panel of its own that repeats the bar's numbers four times. A run
 * with no telescope row to sit on (a folder import, thumbnails being built) gets the `panel` form.
 *
 * Takes theme tokens, so it follows Dark, Light, Space and Night.
 */
import type { ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { formatBytes } from '../../lib/utils';
import { formatDuration, formatEta } from '../../lib/timeFormat';
import { formatNumber } from '../../lib/formatLocale';
import type { ImportStatus } from '../../lib/api/library';
import type { RunFigures } from '../../lib/backupRun';

interface Props {
  status: ImportStatus;
  run: RunFigures;
  isDark: boolean;
  /** Draw its own card. Off when it sits inside a telescope row. */
  panel?: boolean;
}

export function RunProgress({ status, run, isDark, panel = false }: Props) {
  const { t } = useTranslation('library');
  const warming = status.warmingThumbnails;
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  const strong = isDark ? 'text-slate-200' : 'text-slate-800';

  const facts: string[] = warming
    ? [t('backupHero.factObjects', { done: formatNumber(warming.done), total: formatNumber(warming.total) })]
    : [
        t('backupHero.factFiles', { done: formatNumber(status.filesDone), total: formatNumber(status.filesTotal) }),
        status.bytesTotal > 0
          ? t('backupHero.factData', { done: formatBytes(status.bytesDone), total: formatBytes(status.bytesTotal) })
          : t('backupHero.measuring'),
      ];
  if (run.rate > 0 && !run.finishing) facts.push(`${formatBytes(run.rate)}/s`);
  if (run.eta > 0 && !run.finishing) facts.push(t('backupHero.timeLeft', { time: formatEta(run.eta) }));

  return (
    <section
      aria-label={warming ? t('backupHero.generatingThumbnails') : t('backupHero.syncingInProgress')}
      className={panel
        ? `space-y-3 rounded-2xl border p-5 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white shadow-sm'}`
        : 'space-y-2.5'}
    >
      <div className="flex items-baseline justify-between gap-4 text-sm">
        <p className={`min-w-0 truncate ${quiet}`}>
          {run.finishing
            ? t('backupHero.finishingUp')
            : runningLine(status, strong) ?? t('backupHero.lookingForCaptures')}
        </p>
        <span className={`flex shrink-0 items-baseline gap-3 text-xs tabular-nums ${quiet}`}>
          {formatDuration(run.elapsed)}
          <span className={`font-display text-base font-bold leading-none tracking-tight ${strong}`}>
            {run.percent}%
          </span>
        </span>
      </div>

      <div
        role="progressbar"
        aria-valuenow={run.percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={warming ? t('backupHero.thumbnailProgress') : t('backupHero.syncProgress')}
        className={`h-1.5 overflow-hidden rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`}
      >
        <div
          className={`h-full rounded-full bg-action transition-[width] duration-700 ease-out ${run.finishing ? 'animate-pulse' : ''}`}
          style={{ width: `${run.percent}%` }}
        />
      </div>

      <p className={`flex flex-wrap gap-x-2 text-xs tabular-nums ${quiet}`}>
        {facts.map((fact, i) => (
          <span key={fact} className="whitespace-nowrap">
            {fact}
            {i < facts.length - 1 && <span aria-hidden="true" className="ml-2">·</span>}
          </span>
        ))}
      </p>
    </section>
  );
}

/** One line saying what the run is doing right now. */
function runningLine(status: ImportStatus, strongClass: string): ReactNode {
  const warming = status.warmingThumbnails;
  const em = <span className={`font-medium ${strongClass}`} />;
  if (warming) {
    return (
      <Trans
        i18nKey="backupHero.buildingThumbnails"
        ns="library"
        count={warming.total}
        values={{ count: warming.total }}
        components={{ 1: em }}
      />
    );
  }
  if (status.currentObject) {
    return (
      <Trans
        i18nKey="backupHero.copyingObject"
        ns="library"
        values={{ object: status.currentObject }}
        components={{ 1: em }}
      />
    );
  }
  return null;
}
