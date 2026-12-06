/**
 * Header and live progress for the backup page.
 *
 * The page used to open on a collapsible banner. It is now the standard plain header (title, one
 * line of figures, the page's action) like Library and Gallery, and the progress readout is a panel
 * that exists only while a sync runs: a bar, the percentage and the figures worth watching. When
 * nothing is running the figures move up into the header line and the panel is gone.
 *
 * Takes theme tokens, so it follows Dark, Light, Space and Night.
 */
import type { ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Download, RefreshCw, X, Clock } from 'lucide-react';
import { PageTitleRow, type HeaderStat } from '../ui/PageTitleRow';
import { Button } from '../ui/Button';
import { formatBytes } from '../../lib/utils';
import { formatDuration, formatEta, formatRelativeShort } from '../../lib/timeFormat';
import { formatNumber } from '../../lib/formatLocale';
import type { ImportStatus } from '../../lib/api/library';

export interface BackupRollup {
  /** Most recent run that finished without an error, from sync history. */
  lastSuccessAt: string | null;
  /** New files and bytes brought in over the recent window. */
  windowFiles: number;
  windowBytes: number;
  /** Runs in the window that ended in a genuine failure (cancellations do not
   *  count: the user asked for those). */
  windowFailures: number;
  /** How many days the window actually spans, so the label can say so. */
  windowDays: number;
}

interface Props {
  status: ImportStatus | undefined;
  isDark: boolean;
  telescopesOnline: number;
  telescopesTotal: number;
  rollup: BackupRollup;
  /** "Sync All" once more than one telescope is configured. */
  syncLabel: string;
  syncDisabled: boolean;
  syncPending: boolean;
  onSync: () => void;
  onCancel: () => void;
  cancelPending: boolean;
  /** The back link above the title. */
  back: { to: string; label: string };
}

/**
 * Progress, elapsed time, throughput and remaining time for the active run.
 *
 * Outside the component on purpose: it reads the clock, which a component body
 * must not do. It recomputes on every render, and the page re-renders once a
 * second from the status poll while a sync is running, so the numbers stay live
 * without a timer of their own.
 */
function deriveRun(status: ImportStatus | undefined): {
  percent: number; elapsed: number; rate: number; eta: number;
} {
  if (!status) return { percent: 0, elapsed: 0, rate: 0, eta: 0 };
  const warming = status.warmingThumbnails;

  // Objects carry wildly different file counts, so object progress alone jumps.
  // Weighting the in-flight object by its own file progress keeps the bar moving
  // during a long object instead of sitting still and then leaping.
  const percent = warming
    ? Math.round((warming.done / Math.max(1, warming.total)) * 100)
    : status.objectsTotal > 0
      ? Math.min(100, Math.round(
          ((status.objectsDone
            + (status.currentObjectFilesTotal > 0
              ? status.currentObjectFilesDone / status.currentObjectFilesTotal
              : 0))
            / status.objectsTotal) * 100,
        ))
      : 0;

  const started = status.startedAt ? new Date(status.startedAt).getTime() : NaN;
  const elapsed = Number.isNaN(started) ? 0 : Date.now() - started;
  // Two seconds of samples before quoting a rate: the first poll of a run has a
  // near-zero denominator and produces numbers like "412 MB/s".
  const rate = status.running && elapsed > 2000 && status.bytesDone > 0
    ? status.bytesDone / (elapsed / 1000)
    : 0;
  const bytesLeft = Math.max(0, status.bytesTotal - status.bytesDone);
  const eta = rate > 0 && bytesLeft > 0 && !warming ? (bytesLeft / rate) * 1000 : 0;

  return { percent, elapsed, rate, eta };
}

export function BackupHeader({
  status, isDark, telescopesOnline, telescopesTotal, rollup,
  syncLabel, syncDisabled, syncPending, onSync, onCancel, cancelPending, back,
}: Props) {
  const { t } = useTranslation('library');
  const running = status?.running ?? false;
  const warming = status?.warmingThumbnails ?? null;
  const { percent, elapsed, rate, eta } = deriveRun(status);

  const failed = !running && !!status?.error;
  // After a failure the useful number is when the library was last actually
  // brought up to date, not when the failed attempt ran: the attempt has its own
  // panel under the header, with the error text and its timestamp.
  const lastRunIso = failed ? rollup.lastSuccessAt : (rollup.lastSuccessAt ?? status?.lastRun ?? null);

  const stats: HeaderStat[] = [];
  if (lastRunIso) {
    // "Last good sync" once a failure is on screen: the two dates differ then,
    // and this is the one that says how current the library is.
    stats.push({
      value: formatRelativeShort(lastRunIso),
      label: failed ? t('backupHero.lastGoodSync') : t('backupHero.lastSync'),
      labelFirst: true,
    });
  }
  if (telescopesTotal > 0) {
    // Always a ratio, never the words "Online"/"Offline": those belong to the
    // telescope cards below, and repeating one of them up here would leave two
    // places claiming to be the connection state.
    stats.push({ value: `${formatNumber(telescopesOnline)} / ${formatNumber(telescopesTotal)}`, label: t('backupHero.telescopesOnline') });
  }
  if (rollup.windowFiles > 0) {
    stats.push({ value: formatNumber(rollup.windowFiles), label: t('backupHero.filesOverDays', { days: rollup.windowDays }) });
    stats.push({ value: formatBytes(rollup.windowBytes), label: t('backupHero.copiedOverDays', { days: rollup.windowDays }) });
  }
  if (rollup.windowFailures > 0) {
    stats.push({ value: formatNumber(rollup.windowFailures), label: t('backupHero.failedOverDays', { days: rollup.windowDays }) });
  }

  // A sentence only when something is off: a healthy backup needs no explanation next to the figures.
  const note = failed
    ? (status?.canceled ? t('backupHero.stoppedPartway') : t('backupHero.waitingOnTelescope'))
    : undefined;

  const action = running ? (
    // Thumbnail warming is a quick local pass with no cancellation hook
    // of its own, so canceling then would sit and do nothing until it
    // finished anyway. The button is only offered during the transfer.
    !warming && status?.runId ? (
      <Button variant="secondary" onClick={onCancel} disabled={cancelPending}>
        <X className="h-4 w-4" aria-hidden="true" />
        {cancelPending ? t('backupHero.cancelling') : t('backupHero.cancel')}
      </Button>
    ) : null
  ) : (
    <Button
      onClick={onSync}
      disabled={syncDisabled}
      title={syncDisabled ? t('backupHero.noTelescopeReachable') : undefined}
    >
      {syncPending
        ? <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
        : <Download className="h-4 w-4" aria-hidden="true" />}
      {syncLabel}
    </Button>
  );

  return (
    <PageTitleRow
      title={t('backupHero.title')}
      isDark={isDark}
      back={back}
      showStats={stats.length > 0}
      stats={stats}
      note={note}
      emptyHint={!lastRunIso ? t('backupHero.noSyncYet') : undefined}
      actions={action}
    >
      {running && status && (
        <LiveProgress status={status} percent={percent} isDark={isDark} elapsed={elapsed} rate={rate} eta={eta} />
      )}
    </PageTitleRow>
  );
}

/** One line saying what the run is doing right now. */
function runningLine(status: ImportStatus, isDark: boolean): ReactNode {
  const warming = status.warmingThumbnails;
  const em = <span className={`font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`} />;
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
    return status.telescopeName ? (
      <Trans
        i18nKey="backupHero.copyingObjectFrom"
        ns="library"
        values={{ object: status.currentObject, telescope: status.telescopeName }}
        components={{ 1: em, 3: em }}
      />
    ) : (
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

/** The status panel: what is being copied, the bar, and the figures worth watching while files move. */
function LiveProgress({
  status, percent, isDark, elapsed, rate, eta,
}: {
  status: ImportStatus;
  percent: number;
  isDark: boolean;
  elapsed: number;
  rate: number;
  eta: number;
}) {
  const { t } = useTranslation('library');
  const warming = status.warmingThumbnails;

  const chips: { label: string; value: string }[] = warming
    ? [{ label: t('backupHero.chipObjects'), value: `${formatNumber(warming.done)} / ${formatNumber(warming.total)}` }]
    : [
        { label: t('backupHero.chipObjects'), value: `${formatNumber(status.objectsDone)} / ${formatNumber(status.objectsTotal)}` },
        { label: t('backupHero.chipFiles'), value: `${formatNumber(status.filesDone)} / ${formatNumber(status.filesTotal)}` },
        {
          label: t('backupHero.chipData'),
          value: status.bytesTotal > 0
            ? `${formatBytes(status.bytesDone)} / ${formatBytes(status.bytesTotal)}`
            : t('backupHero.measuring'),
        },
      ];

  if (rate > 0) chips.push({ label: t('backupHero.chipSpeed'), value: `${formatBytes(rate)}/s` });
  // The one number people actually wait on, so it goes last where the eye lands
  // after the rate that produced it.
  if (eta > 0) chips.push({ label: t('backupHero.chipTimeLeft'), value: formatEta(eta) });

  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';

  return (
    <section
      aria-label={warming ? t('backupHero.generatingThumbnails') : t('backupHero.syncingInProgress')}
      className={`space-y-4 rounded-2xl border p-5 ${
        isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white shadow-sm'
      }`}
    >
      <div className="flex items-baseline justify-between gap-4">
        <p className={`min-w-0 text-sm ${quiet}`}>
          {runningLine(status, isDark) ?? t('backupHero.lookingForCaptures')}
        </p>
        <span className={`flex shrink-0 items-center gap-3 text-xs ${quiet}`}>
          <span className="inline-flex items-center gap-1.5 tabular-nums">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            {formatDuration(elapsed)}
          </span>
          <span className={`font-display text-xl font-bold leading-none tracking-tight tabular-nums ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
            {percent}%
          </span>
        </span>
      </div>

      <div
        role="progressbar"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={warming ? t('backupHero.thumbnailProgress') : t('backupHero.syncProgress')}
        className={`h-2 overflow-hidden rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`}
      >
        <div
          className="h-full rounded-full bg-action transition-[width] duration-700 ease-out"
          style={{ width: `${percent}%` }}
        />
      </div>

      <dl className="grid grid-cols-2 gap-x-8 gap-y-3 sm:flex sm:flex-wrap">
        {chips.map(({ label, value }) => (
          <div key={label} className="min-w-0">
            <dd className={`font-display text-base font-bold leading-none tracking-tight tabular-nums ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
              {value}
            </dd>
            <dt className={`mt-1.5 text-[0.6875rem] font-medium ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
              {label}
            </dt>
          </div>
        ))}
      </dl>
    </section>
  );
}
