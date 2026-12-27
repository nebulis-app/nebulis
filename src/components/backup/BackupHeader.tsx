/**
 * Header for the backup page: the standard plain header (title, one line of figures, the page's
 * action) like Library and Gallery.
 *
 * The figures say how current the library is and what the recent window brought in. The window
 * is named once, on its first figure ("668 files in 19 days"), not repeated after every number.
 * Live progress is not here: it sits on the row of the telescope being synced (`RunProgress`).
 *
 * Takes theme tokens, so it follows Dark, Light, Space and Night.
 */
import { useTranslation } from 'react-i18next';
import { Download, RefreshCw, X } from 'lucide-react';
import { PageTitleRow, type HeaderStat } from '../ui/PageTitleRow';
import { Button } from '../ui/Button';
import { formatBytes } from '../../lib/utils';
import { formatRelativeShort } from '../../lib/timeFormat';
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
  /** False until the runs so far have been read: no last run then means "not known", not "never". */
  historyKnown: boolean;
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

export function BackupHeader({
  status, isDark, telescopesOnline, telescopesTotal, rollup, historyKnown,
  syncLabel, syncDisabled, syncPending, onSync, onCancel, cancelPending, back,
}: Props) {
  const { t } = useTranslation('library');
  const running = status?.running ?? false;
  const warming = status?.warmingThumbnails ?? null;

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
    // telescope rows below.
    stats.push({ value: `${formatNumber(telescopesOnline)} / ${formatNumber(telescopesTotal)}`, label: t('backupHero.telescopesOnline') });
  }
  const days = t('backupHero.dayCount', { count: rollup.windowDays });
  if (rollup.windowFiles > 0) {
    stats.push({
      value: formatNumber(rollup.windowFiles),
      label: t('backupHero.filesInDays', { count: rollup.windowFiles, days }),
    });
    stats.push({ value: formatBytes(rollup.windowBytes), label: t('backupHero.copied') });
  }
  if (rollup.windowFailures > 0) {
    stats.push({
      value: formatNumber(rollup.windowFailures),
      label: rollup.windowFiles > 0
        ? t('backupHero.failed')
        : t('backupHero.failedInDays', { days }),
      tone: 'danger',
    });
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
      emptyHint={historyKnown && !lastRunIso ? t('backupHero.noSyncYet') : undefined}
      actions={action}
    />
  );
}
