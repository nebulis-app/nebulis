import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trans, useTranslation } from 'react-i18next';
import {
  X, RotateCw, AlertCircle, CheckCircle2, FolderSearch, ArrowRight, FolderInput, Archive,
} from 'lucide-react';
import {
  scanImportFolder,
  commitFolderImport,
  getImportStatus,
  cancelImport,
  discardImportTempSession,
  type ImportScanResult,
  type ImportSkip,
  type ImportCommitPlan,
  type FailedFile,
} from '../../lib/api/library';
import { useTheme } from '../../hooks/useTheme';
import { formatBytes } from '../../lib/utils';
import { Modal } from '../ui/Modal';
import { SkippedNotice } from '../SkippedNotice';
import { FailedFilesList } from '../FailedFilesList';
import { ObjectReviewCard, type ObjectEdit } from './ObjectReviewCard';

type Phase = 'scanning' | 'review' | 'waiting' | 'committing' | 'done';

function buildEdits(result: ImportScanResult): ObjectEdit[] {
  return result.objects.map(o => ({
    folderName: o.folderName,
    fileCount: o.fileCount,
    bytes: o.bytes,
    skip: false,
    targetObjectId: o.targetObjectId ?? o.catalogMatch?.objectId ?? o.folderName,
    targetFolderName: o.folderName,
    catalogName: o.catalogMatch?.name ?? null,
    aliases: o.catalogMatch?.aliases ?? [],
    sessions: o.sessions.map(s => ({
      derivedDate: s.date,
      finalDate: s.date,
      drop: false,
      fileCount: s.fileCount,
      confidence: s.confidence,
      source: s.source,
    })),
    unsortedCount: o.unsortedCount,
    unsortedAssign: '',
  }));
}

/** A fresh scan's objects with the choices already made for them, so trying again does not undo the review. */
function keepChoices(previous: ObjectEdit[], fresh: ObjectEdit[]): ObjectEdit[] {
  return fresh.map(edit => {
    const old = previous.find(p => p.folderName === edit.folderName);
    if (!old) return edit;
    return {
      ...edit,
      skip: old.skip,
      targetObjectId: old.targetObjectId,
      targetFolderName: old.targetFolderName,
      unsortedAssign: old.unsortedAssign,
      sessions: edit.sessions.map(s => {
        const chosen = old.sessions.find(o => o.derivedDate === s.derivedDate);
        return chosen ? { ...s, finalDate: chosen.finalDate, drop: chosen.drop } : s;
      }),
    };
  });
}

function buildPlan(
  rootPath: string,
  edits: ObjectEdit[],
  includeSubframes: boolean,
  includeFits: boolean,
  archiveAll: boolean,
  telescopeId: string | null,
  opticalConfigId: string | null,
): ImportCommitPlan {
  const objects = edits
    .filter(e => !e.skip)
    .map(e => {
      const sessionMap: Record<string, string | null> = {};
      for (const s of e.sessions) sessionMap[s.derivedDate] = s.drop ? null : s.finalDate;
      if (e.unsortedCount > 0) sessionMap['unknown'] = e.unsortedAssign || null;
      return {
        folderName: e.folderName,
        targetObjectId: e.targetObjectId,
        targetFolderName: e.targetFolderName,
        sessionMap,
      };
    });
  return {
    rootPath, objects,
    importSubFrames: includeSubframes,
    importFits: includeFits,
    archiveAllFiles: archiveAll,
    telescopeId,
    opticalConfigId: telescopeId ? opticalConfigId : null,
  };
}

export function FolderImportWizard({
  rootPath,
  includeSubframes = false,
  includeFits = true,
  archiveAll = false,
  telescopeId = null,
  opticalConfigId = null,
  tmpId = null,
  onClose,
  onDone,
}: {
  rootPath: string;
  includeSubframes?: boolean;
  includeFits?: boolean;
  archiveAll?: boolean;
  telescopeId?: string | null;
  /** Optical configuration of that telescope; null = detect from the FITS. */
  opticalConfigId?: string | null;
  // Set only when rootPath is a staged upload (ImportModal's upload flow), so
  // this wizard can drop the staging dir if the user cancels before commit.
  // A commit that starts and finishes (even via cancelImport) already deletes
  // it server-side; this only fills the scanning/review/waiting gap. Also
  // safe to call redundantly (running import refuses the delete; an already
  // cleaned-up dir is just a no-op), so it's fired on every close path.
  tmpId?: string | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const { isDark } = useTheme();
  const { t } = useTranslation('library');
  const queryClient = useQueryClient();
  const [phase, setPhase] = useState<Phase>('scanning');
  const [edits, setEdits] = useState<ObjectEdit[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [skipped, setSkipped] = useState<ImportSkip[]>([]);
  const [excludedFolders, setExcludedFolders] = useState<string[]>([]);
  const [basePathDetected, setBasePathDetected] = useState<string | null>(null);
  // Set on unmount so the commit-wait loop below never calls commitFolderImport
  // after the user has closed this wizard. Without this, closing during the
  // 'waiting' phase (another import holds the lock) let the loop keep polling
  // invisibly, then commit a plan the user already discarded — against a
  // staging dir handleClose had already deleted via discardImportTempSession.
  // Same pattern as SyncSubframesModal's cancelledRef.
  const canceledRef = useRef(false);
  useEffect(() => {
    canceledRef.current = false;
    return () => { canceledRef.current = true; };
  }, []);

  const card = isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200';
  const subText = isDark ? 'text-slate-400' : 'text-slate-500';
  const mutedText = isDark ? 'text-slate-500' : 'text-slate-400';
  const border = isDark ? 'border-slate-800' : 'border-slate-200';

  // ── Phase 1: scan ────────────────────────────────────────────────────────
  const scanMutation = useMutation({
    mutationFn: () => scanImportFolder(rootPath, includeSubframes, includeFits, archiveAll, telescopeId),
    onSuccess: (result) => {
      setEdits(previous => keepChoices(previous, buildEdits(result)));
      setTruncated(result.truncated);
      setSkipped(result.skipped ?? []);
      setExcludedFolders(result.excludedFolders ?? []);
      setBasePathDetected(result.basePathDetected ?? null);
      setPhase('review');
    },
  });
  // Kick off the scan once on mount.
  const { mutate: startScan } = scanMutation;
  useEffect(() => {
    startScan();
  }, [startScan]);

  // ── Phase 2: commit ──────────────────────────────────────────────────────
  // Retries on a lock conflict (409) instead of failing outright, mirroring
  // SyncSubframesModal: the auto-import scheduler can fire at any moment, and
  // a review session the user spent minutes on shouldn't be thrown away just
  // because it lost a race to claim the lock.
  const commitMutation = useMutation({
    mutationFn: async (plan: ImportCommitPlan) => {
      let attempt = 0;
      while (true) {
        if (canceledRef.current) throw new Error(t('folderImportWizard.importCancelledError'));
        try {
          return await commitFolderImport(plan);
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          const isLocked = msg.toLowerCase().includes('already in progress');
          if (!isLocked || attempt >= 20) throw err;
          attempt++;
          setPhase('waiting');
          // Self-rescheduling poll (not setInterval) so a slow status call
          // doesn't stack requests, with a bail after 5 straight failures so
          // an unreachable server throws instead of hanging in 'waiting'.
          const finished = await new Promise<boolean>(resolve => {
            let waitErrors = 0;
            const tick = async () => {
              if (canceledRef.current) { resolve(false); return; }
              try {
                const s = await getImportStatus();
                waitErrors = 0;
                if (!s.running) { resolve(true); return; }
              } catch {
                if (++waitErrors >= 5) { resolve(false); return; }
              }
              if (!canceledRef.current) setTimeout(tick, 2000);
            };
            setTimeout(tick, 2000);
          });
          if (canceledRef.current) throw new Error(t('folderImportWizard.importCancelledError'));
          if (!finished) throw new Error(t('folderImportWizard.lostConnectionWaiting'));
        }
      }
    },
    onSuccess: () => {
      // Remove any stale import-status cache (e.g. from a previous telescope
      // import) so the polling loop always starts with a fresh server response.
      queryClient.removeQueries({ queryKey: ['import-status'] });
      setPhase('committing');
    },
    onError: () => {
      setPhase('review');
    },
  });

  const statusQuery = useQuery({
    queryKey: ['import-status'],
    queryFn: getImportStatus,
    enabled: phase === 'committing',
    refetchInterval: (query) => {
      if (query.state.status === 'error') return false;
      return query.state.data?.running ? 1000 : false;
    },
  });

  // Transition to done once the background commit stops running.
  useEffect(() => {
    if (phase !== 'committing') return;
    const status = statusQuery.data;
    if (status && !status.running) {
      setPhase('done');
      queryClient.invalidateQueries({ queryKey: ['library-objects'] });
      if (!status.error) onDone();
    }
  }, [phase, statusQuery.data, queryClient, onDone]);

  // The commit only reaches 'committing' after this wizard's own commit call
  // has claimed the import lock (waiting out any conflicting run first), so
  // no other import can be active for the lifetime of this phase — a plain
  // cancelImport() with no runId is unambiguous here.
  const [cancelRequested, setCancelRequested] = useState(false);
  const handleCancelCommit = () => {
    setCancelRequested(true);
    cancelImport().catch(() => {});
  };

  // Back through scan and review rather than resending the plan: the scan shows what is there now (an upload keeps
  // only the files that failed), and the server leaves alone whatever is already in the library.
  const handleRetry = () => {
    queryClient.removeQueries({ queryKey: ['import-status'] });
    commitMutation.reset();
    setCancelRequested(false);
    setPhase('scanning');
    scanMutation.mutate();
  };
  const hasFailures = (statusQuery.data?.filesErrored ?? 0) > 0;

  const skippedTotal = useMemo(() => skipped.reduce((n, s) => n + s.count, 0), [skipped]);

  // ── Derived totals for the footer ──────────────────────────────────────────
  const selected = useMemo(() => edits.filter(e => !e.skip), [edits]);
  const totals = useMemo(() => {
    let files = 0;
    let sessions = 0;
    // The object's full size, so this is an upper bound when the user drops a
    // session. Better to overstate the copy than to understate it.
    let bytes = 0;
    for (const e of selected) {
      bytes += e.bytes;
      const finalDates = new Set<string>();
      for (const s of e.sessions) {
        if (s.drop) continue;
        files += s.fileCount;
        finalDates.add(s.finalDate);
      }
      if (e.unsortedAssign) {
        files += e.unsortedCount;
        finalDates.add(e.unsortedAssign);
      }
      sessions += finalDates.size;
    }
    return { objects: selected.length, files, sessions, bytes };
  }, [selected]);

  const updateEdit = (i: number, next: ObjectEdit) =>
    setEdits(prev => prev.map((e, idx) => (idx === i ? next : e)));

  const handleCommit = () => {
    if (totals.objects === 0 || totals.files === 0) return;
    commitMutation.mutate(buildPlan(rootPath, edits, includeSubframes, includeFits, archiveAll, telescopeId, opticalConfigId));
  };

  const handleClose = () => {
    if (tmpId) discardImportTempSession(tmpId);
    onClose();
  };

  return (
    <Modal
      isOpen
      onClose={handleClose}
      title={t('folderImportWizard.modalTitle')}
      className={`relative w-full max-w-3xl max-h-[88vh] flex flex-col rounded-3xl border shadow-2xl ${card}`}
    >
      {/* Header */}
      <div className={`flex items-center justify-between px-6 py-4 border-b ${border}`}>
        <div className="min-w-0">
          <h2 className={`font-display font-semibold text-lg ${isDark ? 'text-white' : 'text-slate-900'}`}>
            {t('folderImportWizard.heading')}
          </h2>
          <p className={`text-xs mt-0.5 font-mono truncate ${mutedText}`}>{rootPath}</p>
        </div>
        <button
          type="button"
          onClick={handleClose}
          aria-label={t('folderImportWizard.close')}
          className={`p-1.5 rounded-lg transition ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-6 py-5">
        {/* Scanning */}
        {phase === 'scanning' && (
          <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
            {scanMutation.isError ? (
              <>
                <AlertCircle className="w-8 h-8 text-red-500" />
                <p className={`text-sm ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                  {scanMutation.error instanceof Error ? scanMutation.error.message : t('folderImportWizard.scanFailed')}
                </p>
                <div className="flex gap-2 mt-1">
                  <button onClick={() => scanMutation.mutate()} className={`px-3 py-1.5 rounded-lg text-sm border ${border} ${subText}`}>
                    {t('folderImportWizard.tryAgain')}
                  </button>
                  <button type="button" onClick={handleClose} className="inline-flex h-8 items-center rounded-xl bg-action px-3 text-xs font-semibold text-action-ink transition hover:bg-action-hover">{t('folderImportWizard.close')}</button>
                </div>
              </>
            ) : (
              <>
                <FolderSearch className={`w-8 h-8 ${isDark ? 'text-accent-400' : 'text-accent-500'} animate-pulse`} />
                <p className={`text-sm ${subText}`}>{t('folderImportWizard.scanning')}</p>
              </>
            )}
          </div>
        )}

        {/* Review */}
        {phase === 'review' && (
          <div className="space-y-3">
            {edits.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-12 text-center">
                <FolderInput className={`w-8 h-8 ${mutedText}`} />
                <p className={`text-sm ${subText}`}>
                  {skippedTotal > 0
                    ? t('folderImportWizard.nothingImportable', { count: skippedTotal })
                    : t('folderImportWizard.noImportableFiles')}
                </p>
                <SkippedNotice skipped={skipped} isDark={isDark} excludedFolders={excludedFolders} />
              </div>
            ) : (
              <>
                <div className={`flex items-center gap-2 text-sm ${subText}`}>
                  <span>{t('folderImportWizard.objectsFound', { count: edits.length })}</span>
                  <span className={mutedText}>{t('folderImportWizard.confirmHint')}</span>
                </div>
                {basePathDetected && (
                  <div className={`flex items-start gap-2 p-3 rounded-xl text-sm ${isDark ? 'bg-sky-500/10 text-sky-300' : 'bg-sky-50 text-sky-700'}`}>
                    <FolderSearch className="w-4 h-4 shrink-0 mt-0.5" />
                    <Trans
                      i18nKey="folderImportWizard.detectedDeviceRoot"
                      ns="library"
                      values={{ path: basePathDetected }}
                      components={{ 1: <span className="font-mono" /> }}
                    />
                  </div>
                )}
                {truncated && (
                  <div className={`flex items-start gap-2 p-3 rounded-xl text-sm ${isDark ? 'bg-amber-500/10 text-amber-300' : 'bg-amber-50 text-amber-700'}`}>
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    {t('folderImportWizard.truncatedWarning')}
                  </div>
                )}
                <SkippedNotice skipped={skipped} isDark={isDark} excludedFolders={excludedFolders} />
                {/* Under archive mode these folders are kept rather than
                    dropped, so the scan does not report them as skipped and
                    this says what will happen to them instead. */}
                {archiveAll && excludedFolders.length > 0 && (
                  <div className={`flex items-start gap-2 p-3 rounded-xl text-sm ${isDark ? 'bg-slate-800/60 text-slate-300' : 'bg-slate-50 text-slate-600'}`}>
                    <Archive className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      <Trans
                        i18nKey="folderImportWizard.archivedFolders"
                        ns="library"
                        count={excludedFolders.length}
                        values={{ names: excludedFolders.join(', ') }}
                        components={{ 1: <span className="font-mono" /> }}
                      />
                    </span>
                  </div>
                )}
                {edits.map((edit, i) => (
                  <ObjectReviewCard key={edit.folderName} edit={edit} onChange={next => updateEdit(i, next)} />
                ))}
              </>
            )}
          </div>
        )}

        {/* Waiting for a lock conflict (e.g. the auto-import scheduler) to clear */}
        {phase === 'waiting' && (
          <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
            <RotateCw className={`w-8 h-8 ${isDark ? 'text-slate-500' : 'text-slate-400'} animate-spin`} />
            <p className={`text-sm font-medium ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
              {t('folderImportWizard.waitingTitle')}
            </p>
            <p className={`text-xs max-w-xs ${mutedText}`}>
              {t('folderImportWizard.waitingHint')}
            </p>
          </div>
        )}

        {/* Committing / Done */}
        {(phase === 'committing' || phase === 'done') && (
          <CommitProgress
            phase={phase}
            filesTotal={statusQuery.data?.filesTotal ?? totals.files}
            filesDone={statusQuery.data?.filesDone ?? 0}
            objectsDone={statusQuery.data?.objectsDone ?? 0}
            objectsTotal={statusQuery.data?.objectsTotal ?? totals.objects}
            error={statusQuery.data?.error ?? null}
            canceled={statusQuery.data?.cancelled ?? false}
            filesImported={statusQuery.data?.filesImported ?? 0}
            alreadyThere={statusQuery.data?.skippedFiles ?? 0}
            filesErrored={statusQuery.data?.filesErrored ?? 0}
            failedFiles={statusQuery.data?.failedFiles ?? []}
            canceling={cancelRequested}
            archivedFiles={statusQuery.data?.archivedFiles ?? 0}
            archivePath={statusQuery.data?.archivePath ?? null}
            restackArchivedFiles={statusQuery.data?.restackArchivedFiles ?? 0}
            restackArchivePath={statusQuery.data?.restackArchivePath ?? null}
          />
        )}
      </div>

      {/* Footer */}
      {phase === 'review' && edits.length > 0 && (
        <div className={`flex items-center justify-between gap-3 px-6 py-4 border-t ${border}`}>
          <div className="min-w-0">
            <p className={`text-sm ${subText}`}>
              <Trans
                i18nKey="folderImportWizard.importSummary"
                ns="library"
                values={{
                  files: t('folderImportWizard.filesCount', { count: totals.files }),
                  sessions: t('folderImportWizard.sessionsCount', { count: totals.sessions }),
                  objects: t('folderImportWizard.objectsCount', { count: totals.objects }),
                }}
                components={{
                  1: <span className={isDark ? 'text-slate-200' : 'text-slate-800'} />,
                  3: <span className={isDark ? 'text-slate-200' : 'text-slate-800'} />,
                }}
              />
            </p>
            {totals.bytes > 0 && (
              <p className={`text-xs mt-0.5 ${mutedText}`}>
                {t('folderImportWizard.copyNotice', { size: formatBytes(totals.bytes) })}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {commitMutation.isError && (
              <span className="text-xs text-red-500">
                {commitMutation.error instanceof Error ? commitMutation.error.message : t('folderImportWizard.startFailed')}
              </span>
            )}
            <button onClick={handleClose} className={`px-4 py-2 rounded-xl text-sm font-medium border transition ${border} ${subText} ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-50'}`}>
              {t('folderImportWizard.cancel')}
            </button>
            <button
              onClick={handleCommit}
              disabled={totals.files === 0 || commitMutation.isPending}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium bg-action text-action-ink hover:bg-action-hover transition disabled:opacity-50"
            >
              {commitMutation.isPending
                ? <><RotateCw className="w-4 h-4 animate-spin" /> {t('folderImportWizard.starting')}</>
                : <>{t('folderImportWizard.import')} <ArrowRight className="w-4 h-4" /></>}
            </button>
          </div>
        </div>
      )}

      {phase === 'committing' && (
        <div className={`flex items-center justify-end px-6 py-4 border-t ${border}`}>
          <button
            onClick={handleCancelCommit}
            disabled={cancelRequested}
            className={`px-4 py-2 rounded-xl text-sm font-medium border transition disabled:opacity-50 ${border} ${subText} ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-50'}`}
          >
            {cancelRequested ? t('folderImportWizard.cancelling') : t('folderImportWizard.cancelImport')}
          </button>
        </div>
      )}

      {phase === 'done' && (
        <div className={`flex items-center justify-end gap-2 px-6 py-4 border-t ${border}`}>
          {hasFailures && (
            <button type="button" onClick={handleRetry} className={`px-4 py-2 rounded-xl text-sm font-medium border transition ${border} ${subText} ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-50'}`}>
              {t('folderImportWizard.tryAgain')}
            </button>
          )}
          <button onClick={handleClose} className="px-5 py-2 rounded-xl text-sm font-medium bg-action text-action-ink hover:bg-action-hover transition">
            {t('folderImportWizard.done')}
          </button>
        </div>
      )}
    </Modal>
  );
}

function CommitProgress({
  phase, filesTotal, filesDone, objectsDone, objectsTotal, error, canceling,
  archivedFiles, archivePath, restackArchivedFiles, restackArchivePath,
  canceled, filesImported, alreadyThere, filesErrored, failedFiles,
}: {
  canceled: boolean;
  filesImported: number;
  alreadyThere: number;
  filesErrored: number;
  failedFiles: FailedFile[];
  phase: Phase;
  filesTotal: number;
  filesDone: number;
  objectsDone: number;
  objectsTotal: number;
  error: string | null;
  canceling: boolean;
  /** Files kept from the calibration/daytime folders, which are copied as
   *  files rather than imported as objects. Zero unless archive mode is on. */
  archivedFiles: number;
  archivePath: string | null;
  /** Same idea, for RESTACKED files that never matched a library object —
   *  a separate location (the shared RESTACKED/ folder, not the telescope
   *  archive), so it gets its own line rather than being folded into the
   *  message above. Can be non-zero even with archive mode off. */
  restackArchivedFiles: number;
  restackArchivePath: string | null;
}) {
  const { isDark } = useTheme();
  const { t } = useTranslation('library');
  const subText = isDark ? 'text-slate-400' : 'text-slate-500';
  const pct = filesTotal > 0 ? Math.min(100, Math.round((filesDone / filesTotal) * 100)) : 0;
  // Every file is accounted for but the server has not reported done: it is
  // saving objects, looking up catalog details and warming thumbnails. Say so
  // rather than leaving a full bar and a frozen count that looks hung.
  const finishing = !canceling && filesTotal > 0 && filesDone >= filesTotal;

  const keptNotes = (
    <>
      {archivedFiles > 0 && (
        <p className={`text-sm max-w-md ${subText}`}>
          {t('folderImportWizard.keptAsFiles', { count: archivedFiles, tail: archivePath ? t('folderImportWizard.onDiskAt') : t('folderImportWizard.periodEnd') })}
          {archivePath && <span className="font-mono break-all"> {archivePath}</span>}
        </p>
      )}
      {restackArchivedFiles > 0 && (
        <p className={`text-sm max-w-md ${subText}`}>
          {t('folderImportWizard.restackKept', { count: restackArchivedFiles, tail: restackArchivePath ? t('folderImportWizard.onDiskAt') : t('folderImportWizard.periodEnd') })}
          {restackArchivePath && <span className="font-mono break-all"> {restackArchivePath}</span>}
        </p>
      )}
    </>
  );

  if (phase === 'done' && filesErrored > 0) {
    return (
      <div role="alert" className="flex flex-col items-center gap-3 py-10 text-center">
        <AlertCircle className="w-9 h-9 text-red-500" />
        <p className={`font-medium ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{t('folderImportWizard.someFailedTitle')}</p>
        <p className={`text-sm ${subText}`}>
          {t('folderImportWizard.resultSummary', {
            imported: t('folderImportWizard.resultImported', { count: filesImported }),
            failed: t('folderImportWizard.resultFailed', { count: filesErrored }),
          })}
        </p>
        {alreadyThere > 0 && <p className={`text-sm ${subText}`}>{t('folderImportWizard.alreadyThere', { count: alreadyThere })}</p>}
        {canceled && error && <p className={`text-sm max-w-md break-words ${subText}`}>{error}</p>}
        <FailedFilesList files={failedFiles} total={filesErrored} isDark={isDark} />
        <p className={`text-xs max-w-md ${subText}`}>{t('folderImportWizard.retryHint')}</p>
        {keptNotes}
      </div>
    );
  }

  if (phase === 'done' && error) {
    return (
      <div className="flex flex-col items-center gap-3 py-14 text-center">
        <AlertCircle className="w-9 h-9 text-red-500" />
        <p className={`text-sm ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{error}</p>
      </div>
    );
  }

  if (phase === 'done') {
    return (
      <div className="flex flex-col items-center gap-3 py-14 text-center">
        <CheckCircle2 className="w-10 h-10 text-emerald-500" />
        <p className={`font-medium ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{t('folderImportWizard.importComplete')}</p>
        <p className={`text-sm ${subText}`}>
          {t('folderImportWizard.filesImported', {
            files: t('folderImportWizard.filesCount', { count: filesDone }),
            objects: t('folderImportWizard.objectsCount', { count: objectsTotal }),
          })}
        </p>
        {keptNotes}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-4 py-14 text-center">
      <RotateCw className={`w-8 h-8 ${isDark ? 'text-accent-400' : 'text-accent-500'} animate-spin`} />
      <div className="w-full max-w-sm">
        <div className={`h-2 rounded-full overflow-hidden ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`}>
          <div className="h-full bg-accent-500 transition-all" style={{ width: `${pct}%` }} />
        </div>
        <p className={`text-sm mt-3 ${subText}`}>
          {finishing
            ? t('folderImportWizard.finishingProgress')
            : <>
                {canceling ? t('folderImportWizard.cancellingProgress') : t('folderImportWizard.importingProgress')}{' '}
                {t('folderImportWizard.progressOf', { done: filesDone, total: t('folderImportWizard.filesCount', { count: filesTotal }) })}
                {objectsTotal > 0 ? t('folderImportWizard.progressObject', { current: Math.min(objectsDone + 1, objectsTotal), total: objectsTotal }) : ''}
              </>}
        </p>
      </div>
    </div>
  );
}
