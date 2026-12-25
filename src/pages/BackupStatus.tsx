/**
 * Backup Status.
 *
 * The page answers three questions, in this order: is my library current, is
 * each telescope covered, and what has happened lately. That is why it is a
 * header, one panel of telescope rows, and a history list grouped by day. The
 * standard page header carries the figures and the sync action. A running sync
 * shows its progress on the row of the telescope being synced; a run with no
 * telescope row (a folder import, thumbnails) gets a panel of its own.
 */
import { Link } from 'react-router-dom';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Ban, Telescope, Plus } from 'lucide-react';
import {
  getImportStatus, triggerImport, cancelImport, getImportHistory,
  type ImportHistoryEntry, type ImportSkip,
} from '../lib/api/library';
import { getAllTelescopeStatus, listTelescopes, type TelescopeProfile } from '../lib/api/telescopes';
import { useTheme } from '../hooks/useTheme';
import { SkippedNotice } from '../components/SkippedNotice';
import { DriveMismatchAction } from '../components/DriveMismatchAction';
import { QueryFailure } from '../components/ui/QueryFailure';
import { failedQueries } from '../lib/failedQuery';
import { BackupHeader, type BackupRollup } from '../components/backup/BackupHeader';
import { TelescopeCard, type TelescopeCardModel } from '../components/backup/TelescopeCard';
import { AddTelescopeModal } from '../components/settings/AddTelescopeModal';
import { SyncHistoryPanel } from '../components/backup/SyncHistoryPanel';
import { RunProgress } from '../components/backup/RunProgress';
import { deriveRun } from '../lib/backupRun';
import { SkippedFilesModal } from '../components/backup/SkippedFilesModal';
import { DeletedSessionsModal } from '../components/backup/DeletedSessionsModal';
import { formatRelativeTime } from '../lib/timeFormat';

/** How far back the header's "recent" figures look, when history reaches that far. */
const WINDOW_DAYS = 30;
/** Server caps the history page at 50 rows; the rollup asks for all of them. */
const ROLLUP_ROWS = 50;

export function BackupStatus() {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();

  const [inspectSkip, setInspectSkip] = useState<ImportSkip | null>(null);
  const [showDeletedSessions, setShowDeletedSessions] = useState(false);
  const [editing, setEditing] = useState<TelescopeProfile | null>(null);

  const statusQuery = useQuery({
    queryKey: ['import-status'],
    queryFn: getImportStatus,
    refetchInterval: (query) => query.state.data?.running ? 1000 : 10_000,
  });

  const { data: status } = statusQuery;

  const telescopesQuery = useQuery({
    // Shared with Layout / ConnectionSection / SettingsHeader. Must match the key
    // those use (and that AddTelescopeModal / ConnectionSection invalidate)
    // so adding or removing a telescope updates this page's cards immediately
    // instead of after this query's own 30s tick.
    queryKey: ['telescope-status-all'],
    queryFn: getAllTelescopeStatus,
    refetchInterval: 30_000,
    staleTime: 25_000,
  });

  const { data: allTelescopeStatus, isLoading: telescopesLoading } = telescopesQuery;

  // Profiles, purely for the auto-sync cadence: the status endpoint reports
  // reachability but not whether the scheduler will pick this telescope up on
  // its own, which is the difference between "I must click Sync" and "it is
  // already handled".
  const { data: profiles } = useQuery({
    queryKey: ['telescopes'],
    queryFn: listTelescopes,
    staleTime: 60_000,
  });

  // Recent runs, for the header figures and each card's "last synced". Shares the
  // ['import-history', ...] prefix with the history list so one invalidation
  // refreshes both.
  const historyQuery = useQuery({
    queryKey: ['import-history', 'recent'],
    queryFn: () => getImportHistory(ROLLUP_ROWS, 0),
    staleTime: 30_000,
  });

  const { data: recentHistory } = historyQuery;

  const isRunning = status?.running ?? false;
  const anyOnline = allTelescopeStatus?.some(scope => scope.online) ?? false;
  const multiple = (allTelescopeStatus?.length ?? 0) > 1;

  const importMutation = useMutation({
    mutationFn: () => triggerImport(multiple ? { all: true } : {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['import-status'] });
    },
  });

  /** Sync one telescope. Separate from the sync-all mutation above so the card
   *  that was clicked can show its own pending state, and so a failure on one
   *  telescope is reported against that card rather than the page header. */
  const singleImportMutation = useMutation({
    mutationFn: (telescopeId: string) => triggerImport({ telescopeId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['import-status'] });
    },
  });

  // Scoped to the runId of the sync currently shown on this page, so a stray
  // click can't cancel a different run that raced in between this page's last
  // poll and the click (e.g. the auto-import scheduler firing).
  const cancelMutation = useMutation({
    mutationFn: (runId: string) => cancelImport(runId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['import-status'] });
    },
  });

  // The finished run's history row is written server-side right as `running`
  // flips back to false, so catching that transition (already visible here via
  // the 1s status poll while a sync is active) is enough to refresh the history
  // and the header figures the moment a run ends. No manual reload, and no
  // polling of the history endpoint itself.
  const wasRunningRef = useRef(isRunning);
  useEffect(() => {
    if (wasRunningRef.current && !isRunning) {
      queryClient.invalidateQueries({ queryKey: ['import-history'] });
    }
    wasRunningRef.current = isRunning;
  }, [isRunning, queryClient]);

  const rollup = useMemo(() => summarize(recentHistory?.entries ?? [], recentHistory?.total ?? 0), [recentHistory]);

  const cards: TelescopeCardModel[] = useMemo(() => {
    const entries = recentHistory?.entries ?? [];
    return (allTelescopeStatus ?? []).map(scope => {
      const profile = profiles?.find(p => p.id === scope.id);
      return {
        ...scope,
        lastSyncAt: lastSuccessFor(entries, scope.id),
        // Until the history is here, and if it cannot be read, "never synced" is not known.
        lastSyncPending: !recentHistory,
        autoSync: profile
          ? { enabled: profile.autoImportEnabled ?? false, intervalMinutes: profile.autoImportInterval ?? 60 }
          : undefined,
      };
    });
  }, [allTelescopeStatus, profiles, recentHistory]);

  const lastFailure = !isRunning && status?.error ? status : null;

  // Read once per render; the 1s status poll re-renders the page while a run goes.
  const run = deriveRun(status);
  const runningRow = isRunning && !status?.warmingThumbnails
    ? cards.find(scope => scope.id === status?.telescopeId)
    : undefined;
  const progress = isRunning && status ? <RunProgress status={status} run={run} isDark={isDark} /> : null;

  return (
    <div className="space-y-6">
      <BackupHeader
        status={status}
        isDark={isDark}
        back={{ to: '/library', label: t('backupStatus.backToLibrary') }}
        telescopesOnline={allTelescopeStatus?.filter(scope => scope.online).length ?? 0}
        telescopesTotal={allTelescopeStatus?.length ?? 0}
        rollup={rollup}
        historyKnown={!!status && !!recentHistory}
        syncLabel={multiple ? t('backupStatus.syncAll') : t('backupStatus.syncNow')}
        syncDisabled={importMutation.isPending || !anyOnline}
        syncPending={importMutation.isPending}
        onSync={() => importMutation.mutate()}
        onCancel={() => status?.runId && cancelMutation.mutate(status.runId)}
        cancelPending={cancelMutation.isPending}
      />

      <QueryFailure queries={[statusQuery, historyQuery]} />

      {isRunning && status && !runningRow && (
        <RunProgress status={status} run={run} isDark={isDark} panel />
      )}

      {/* The full text of a failed or canceled run. The header only flags that it
          happened: an SMB error runs long, and it reads far better on a panel
          than reversed out over artwork. */}
      {lastFailure && (
        <div className={`flex items-start gap-3 rounded-2xl border p-4 ${
          lastFailure.canceled
            ? (isDark ? 'bg-amber-500/10 border-amber-500/25' : 'bg-amber-50 border-amber-200')
            : (isDark ? 'bg-red-500/10 border-red-500/25' : 'bg-red-50 border-red-200')
        }`}>
          {lastFailure.canceled
            ? <Ban className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
            : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />}
          <div className="min-w-0 space-y-1">
            <p className={`text-sm font-semibold ${
              lastFailure.canceled
                ? (isDark ? 'text-amber-300' : 'text-amber-800')
                : (isDark ? 'text-red-300' : 'text-red-800')
            }`}>
              {lastFailure.canceled ? t('backupStatus.lastSyncCancelled') : t('backupStatus.lastSyncFailed')}
            </p>
            <p className={`select-text break-words text-sm ${
              lastFailure.canceled
                ? (isDark ? 'text-amber-200/85' : 'text-amber-700')
                : (isDark ? 'text-red-200/85' : 'text-red-700')
            }`}>
              {lastFailure.error}
            </p>
            <DriveMismatchAction mismatch={lastFailure.driveMismatch} />
            {(lastFailure.startedAt ?? lastFailure.lastRun) && (
              <p className={`text-xs ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
                {t('backupStatus.attempted', { time: formatRelativeTime((lastFailure.startedAt ?? lastFailure.lastRun) as string) })}
              </p>
            )}
          </div>
        </div>
      )}

      {/* One panel with its heading on top, the same as Sync History below it. */}
      <section className={`overflow-hidden rounded-2xl border ${
        isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'
      }`}>
        <header className={`flex items-center gap-3 border-b px-5 py-3.5 ${
          isDark ? 'border-slate-800' : 'border-slate-100'
        }`}>
          <h2 className={`font-display flex items-center gap-2 font-semibold ${
            isDark ? 'text-white' : 'text-slate-900'
          }`}>
            <Telescope className="h-4 w-4 text-accent-500" aria-hidden="true" />
            {t('backupStatus.telescopes')}
          </h2>
        </header>

        {/* Until the list arrives `cards` is empty, which must not read as "you have no telescope". */}
        {telescopesLoading ? (
          <div aria-hidden="true" className={`m-5 h-24 animate-pulse rounded-xl ${isDark ? 'bg-slate-800/50' : 'bg-slate-100'}`} />
        ) : failedQueries([telescopesQuery]).length > 0 ? (
          <div className="p-5"><QueryFailure queries={[telescopesQuery]} compact /></div>
        ) : cards.length === 0 ? (
          <div className="p-6 text-center">
            <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              {t('backupStatus.noTelescope')}
            </p>
            <Link
              to="/settings?tab=hardware"
              className={`mt-3 inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition-colors ${
                isDark ? 'bg-slate-800 text-slate-200 hover:bg-slate-700' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Plus className="h-3.5 w-3.5" />
              {t('backupStatus.addTelescope')}
            </Link>
          </div>
        ) : (
          <ul className={`divide-y ${isDark ? 'divide-slate-800' : 'divide-slate-100'}`}>
            {cards.map(scope => (
              <TelescopeCard
                key={scope.id}
                telescope={scope}
                isDark={isDark}
                importRunning={isRunning}
                runningTelescopeId={status?.telescopeId ?? null}
                pending={singleImportMutation.isPending && singleImportMutation.variables === scope.id}
                onSync={() => singleImportMutation.mutate(scope.id)}
                onEdit={profiles?.some(p => p.id === scope.id) ? () => setEditing(profiles.find(p => p.id === scope.id) ?? null) : undefined}
                progress={progress}
              />
            ))}
          </ul>
        )}
      </section>

      {/* Why the run brought fewer files than the telescope holds. A footnote to
          the figures above, so it sits after the sources rather than wedged
          between the header and them. Shown in both states: it grows as a run
          walks each object, and the question is asked just as often once the
          run is over. Renders nothing when there is nothing to explain. */}
      <SkippedNotice
        skipped={status?.skipped}
        isDark={isDark}
        heading={total => isRunning
          ? t('backupStatus.beingLeftOut', { count: total })
          : t('syncHistoryPanel.leftOnTelescope', { count: total })}
        onInspect={setInspectSkip}
        onReviewDeletedSessions={() => setShowDeletedSessions(true)}
        layout="panel"
      />

      <SyncHistoryPanel isDark={isDark} />

      <SkippedFilesModal skip={inspectSkip} isDark={isDark} onClose={() => setInspectSkip(null)} />
      <DeletedSessionsModal
        isOpen={showDeletedSessions}
        isDark={isDark}
        onClose={() => setShowDeletedSessions(false)}
      />
      {editing && <AddTelescopeModal isDark={isDark} existing={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

/** Finish time of the most recent successful run for one telescope. */
function lastSuccessFor(entries: ImportHistoryEntry[], telescopeId: string): string | null {
  let best: string | null = null;
  let bestMs = -Infinity;
  for (const e of entries) {
    if (e.error || e.telescopeId !== telescopeId) continue;
    const ms = Date.parse(e.finishedAt);
    if (!Number.isNaN(ms) && ms > bestMs) { bestMs = ms; best = e.finishedAt; }
  }
  return best;
}

/**
 * Roll the recent runs up into the figures the header shows.
 *
 * `total` is the server's full history count. When it exceeds the rows we
 * fetched, the window may not actually reach back 30 days, so the label is
 * narrowed to the span we really have rather than claiming a month and
 * undercounting it.
 */
function summarize(entries: ImportHistoryEntry[], total: number): BackupRollup {
  const now = Date.now();
  const cutoff = now - WINDOW_DAYS * 86_400_000;

  let lastSuccessAt: string | null = null;
  let lastSuccessMs = -Infinity;
  let oldestMs = now;
  let windowFiles = 0;
  let windowBytes = 0;
  let windowFailures = 0;

  for (const e of entries) {
    const ms = Date.parse(e.finishedAt);
    if (Number.isNaN(ms)) continue;
    if (ms < oldestMs) oldestMs = ms;
    if (!e.error && ms > lastSuccessMs) { lastSuccessMs = ms; lastSuccessAt = e.finishedAt; }
    if (ms < cutoff) continue;
    windowFiles += e.newFiles;
    windowBytes += e.bytesNew;
    // A cancellation is a choice the user made, not a fault to report back.
    if (e.error && !e.canceled) windowFailures += 1;
  }

  const spanDays = Math.max(1, Math.ceil((now - oldestMs) / 86_400_000));
  const truncated = total > entries.length;

  return {
    lastSuccessAt,
    windowFiles,
    windowBytes,
    windowFailures,
    windowDays: truncated ? Math.min(WINDOW_DAYS, spanDays) : WINDOW_DAYS,
  };
}
