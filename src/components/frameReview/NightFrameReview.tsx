/**
 * One night's sub-frames with every control the night needs: the review list (FrameReview), and in its "⋯" menu the
 * zip download (all frames, or only the ones that go in a stack), sync from the telescope, copy again and Delete all.
 *
 * The object page and the observation page both mount this, so a night has one set of tools wherever it is
 * opened. On the object page the night can span the object's variants (mosaic, a filter variant), so the
 * night-wide actions act on every object the frame report says holds frames that night, not just the base.
 */
import { Tip } from '../ui/Tip';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, CloudDownload, Download, RotateCw, Trash2, FolderKanban } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { getTelescopeStatus } from '../../lib/api/telescopes';
import { getFrameAnalysis, type FrameAnalysisReport } from '../../lib/api/frameAnalysis';
import {
  cancelSubframesArchive, deleteSessionSubFrames, getSubframesArchiveStatus, getSubframesArchiveTmpUrl,
  startSubframesArchive,
} from '../../lib/api/library';
import { useSyncSubframes } from '../../contexts/SyncSubframesContext';
import { ConfirmModal } from '../ConfirmModal';
import { FrameReview } from './FrameReview';
import type { FrameMoreItem } from './FrameMoreMenu';
import { AddToProjectModal } from '../projects/AddToProjectModal';
import { isDiscTarget } from '../../lib/solarObject';

const PANEL = 'observationDetail.subframesPanel';
const PAGE = 'observationDetail.page';

type ArchiveState = { done: number; total: number } | 'idle' | 'error';

interface Props {
  objectId: string;
  objectName: string;
  date: string;
  /** Fold in the object's variants (the object page). */
  includeVariants?: boolean;
  isAdmin: boolean;
  /** Called after frames were removed by any path here, so the page behind refreshes its own lists. */
  onFramesDeleted?: () => void;
  variant?: 'panel' | 'embedded';
  /** Opens stacking export for this night once every frame is decided. */
  onExportForStacking?: () => void;
  /** Opens the Stack dialog on this night, in the same place. */
  onStack?: () => void;
  /** Shown under the list's header row. */
  status?: ReactNode;
  /** The page's own heading for this night, when it has one: the review draws its status and actions into it. */
  headerSlot?: HTMLElement | null;
  /** Passed to FrameReview: open the viewer on this night's queue. */
  autoReview?: boolean;
  onAutoReviewStarted?: () => void;
  /** Passed to FrameReview: the night to go on to once this one is decided. */
  nextNight?: { date: string; toDecide: number; onGo: () => void };
  /** Already drawn inside a project, so "Add to project" is left out of its menu. */
  inProject?: boolean;
  /** Items the page adds to the "⋯" menu, last: the page's own row menu folds into it while the frames are open. */
  extraMenuItems?: FrameMoreItem[];
}

export function NightFrameReview({
  objectId, objectName, date, includeVariants = false, isAdmin, onFramesDeleted, variant = 'embedded', onExportForStacking, onStack, status, headerSlot,
  autoReview, onAutoReviewStarted, nextNight, inProject = false, extraMenuItems = [],
}: Props) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const { openSync } = useSyncSubframes();

  // The same query FrameReview runs (same key and fetcher), so this reads its cache rather than asking twice.
  const reportKey = useMemo(() => ['frame-analysis', objectId, date, includeVariants], [objectId, date, includeVariants]);
  const { data: report } = useQuery<FrameAnalysisReport>({
    queryKey: reportKey,
    queryFn: ({ signal }) => getFrameAnalysis(objectId, date, { includeVariants, signal }),
    staleTime: 5_000,
  });
  const { data: telescopeStatus } = useQuery({
    queryKey: ['telescope-status'],
    queryFn: getTelescopeStatus,
    refetchInterval: 30_000,
    staleTime: 25_000,
  });
  const telescopeOnline = telescopeStatus?.online ?? false;

  const frames = useMemo(() => report?.frames ?? [], [report]);
  const keptCount = useMemo(() => frames.filter(r => r.kept).length, [frames]);
  // An older server has no list: fall back to the object that was asked for.
  const holders = useMemo(
    () => (report?.objectIds && report.objectIds.length > 0 ? report.objectIds : [objectId]),
    [report, objectId],
  );
  // The telescope keeps one folder per target; a sync reaches the first object holding frames this night.
  const syncTarget = holders[0];

  const [confirmForceSync, setConfirmForceSync] = useState(false);
  const [addingToProject, setAddingToProject] = useState(false);
  const { t: tProjects } = useTranslation('projects');
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const changed = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: reportKey });
    void queryClient.invalidateQueries({ queryKey: ['frame-analysis', objectId, 'nights'] });
    onFramesDeleted?.();
  }, [queryClient, reportKey, objectId, onFramesDeleted]);

  // ── Zip to the computer ───────────────────────────────────────────────────
  const [archive, setArchive] = useState<ArchiveState>('idle');
  const aborted = useRef(false);
  const jobId = useRef<string | null>(null);
  /** Which zip ran last, so a retry after a failure asks for the same one. */
  const lastKeptOnly = useRef(false);
  useEffect(() => {
    aborted.current = false;
    return () => {
      aborted.current = true;
      if (jobId.current) void cancelSubframesArchive(jobId.current).catch(() => {});
      jobId.current = null;
    };
  }, []);

  const failArchive = useCallback(() => {
    setArchive('error');
    setTimeout(() => { if (!aborted.current) setArchive('idle'); }, 4000);
  }, []);

  const downloadZip = useCallback(async (keptOnly: boolean) => {
    if (archive !== 'idle' && archive !== 'error') return;
    lastKeptOnly.current = keptOnly;
    try {
      const started = await startSubframesArchive(objectId, [date], undefined, includeVariants, undefined, keptOnly);
      if (aborted.current) { void cancelSubframesArchive(started.jobId).catch(() => {}); return; }
      jobId.current = started.jobId;
      setArchive({ done: 0, total: started.filesTotal });
      // ~500 ms matches the server's polling contract.
      while (true) {
        await new Promise(r => setTimeout(r, 500));
        if (aborted.current) return;
        const s = await getSubframesArchiveStatus(started.jobId);
        if (aborted.current) return;
        if (s.status === 'running') { setArchive({ done: s.filesDone, total: s.filesTotal }); continue; }
        jobId.current = null;
        if (s.status === 'cancelled') { setArchive('idle'); return; }
        if (s.status === 'error' || !s.token) { failArchive(); return; }
        const a = document.createElement('a');
        a.href = getSubframesArchiveTmpUrl(s.token);
        a.download = s.filename ?? `${objectId}-${date}.zip`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setArchive('idle');
        return;
      }
    } catch {
      if (!aborted.current) failArchive();
    }
  }, [archive, objectId, date, includeVariants, failArchive]);

  // ── Header row ────────────────────────────────────────────────────────────
  // The zip runs on after its menu item closes, so its progress (or a failure with a retry) shows in the row.
  const archiveStatus = archive !== 'idle' && (
    <Tip
      text={archive === 'error' ? t(`${PANEL}.retryTitle`) : undefined}
      describe={false}
      className="inline-flex"
    >
      <button
        type="button"
        onClick={() => void downloadZip(lastKeptOnly.current)}
        disabled={archive !== 'error'}
        className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition disabled:cursor-wait ${
          archive === 'error'
            ? isDark ? 'border-red-500/30 text-red-400' : 'border-red-300 text-red-600'
            : isDark ? 'border-slate-700 text-slate-400' : 'border-slate-200 text-slate-500'
        }`}
        aria-live="polite"
      >
        <Download className="h-3.5 w-3.5" />
        {archive === 'error'
          ? t(`${PANEL}.downloadFailed`)
          : t(`${PANEL}.zipping`, { done: archive.done, total: archive.total })}
      </button>
    </Tip>
  );

  const moreItems: FrameMoreItem[] = [
    {
      id: 'zip',
      label: t(`${PANEL}.downloadAll`, { count: frames.length }),
      title: t(`${PANEL}.zipToComputerTitle`),
      icon: Download,
      disabled: archive !== 'idle' || frames.length === 0,
      onSelect: () => void downloadZip(false),
    },
    {
      id: 'zip-kept',
      label: t(`${PANEL}.downloadKept`, { count: keptCount }),
      title: t(`${PANEL}.downloadKeptTitle`),
      icon: CheckCircle2,
      disabled: archive !== 'idle' || keptCount === 0,
      onSelect: () => void downloadZip(true),
    },
    // Fetching frames is rare once a night is in, so it lives here rather than as a button in the header.
    ...(isAdmin ? [{
      id: 'sync',
      label: t(`${PANEL}.syncFromTelescope`),
      title: telescopeOnline ? t(`${PANEL}.downloadFromTelescopeTitle`) : t(`${PANEL}.telescopeOfflineTitle`),
      icon: CloudDownload,
      disabled: !telescopeOnline,
      onSelect: () => openSync(syncTarget, date),
    }] : []),
    ...(isAdmin ? [{
      id: 'force-sync',
      label: t(`${PANEL}.forceSync`),
      title: telescopeOnline ? t(`${PANEL}.forceSyncTitle`) : t(`${PANEL}.telescopeOfflineTitle`),
      icon: RotateCw,
      disabled: !telescopeOnline,
      onSelect: () => setConfirmForceSync(true),
    }] : []),
    ...(isAdmin && !inProject && !isDiscTarget(objectId) ? [{
      id: 'add-to-project',
      label: tProjects('loose.add'),
      icon: FolderKanban,
      onSelect: () => setAddingToProject(true),
    }] : []),
    ...(isAdmin && frames.length > 0 ? [{
      id: 'delete-all',
      label: t(`${PANEL}.deleteAll`),
      title: t(`${PANEL}.deleteAllTitle`),
      icon: Trash2,
      danger: true,
      onSelect: () => { setDeleteError(null); setConfirmDeleteAll(true); },
    }] : []),
    ...extraMenuItems,
  ];

  const deleteAll = useCallback(async () => {
    setConfirmDeleteAll(false);
    // One request per object holding frames; carry on past a failure so one bad folder does not keep the rest.
    const results = await Promise.allSettled(holders.map(id => deleteSessionSubFrames(id, date)));
    const failed = results.filter(r => r.status === 'rejected').length;
    setDeleteError(failed > 0 ? t(`${PANEL}.deleteAllFailed`, { count: failed }) : null);
    changed();
  }, [holders, date, t, changed]);

  return (
    <>
      {deleteError && (
        <p role="alert" className={`mb-2 text-xs ${isDark ? 'text-red-400' : 'text-red-600'}`}>{deleteError}</p>
      )}
      <FrameReview
        key={date}
        objectId={objectId}
        objectName={objectName}
        date={date}
        includeVariants={includeVariants}
        isAdmin={isAdmin}
        onFramesDeleted={onFramesDeleted}
        variant={variant}
        extraActions={archiveStatus}
        onExportForStacking={onExportForStacking}
        onStack={onStack}
        status={status}
        headerSlot={headerSlot}
        autoReview={autoReview}
        onAutoReviewStarted={onAutoReviewStarted}
        nextNight={nextNight}
        moreItems={moreItems}
      />

      {addingToProject && (
        <AddToProjectModal objectId={objectId} objectName={objectName} dates={[date]} onClose={() => setAddingToProject(false)} />
      )}

      {confirmForceSync && (
        <ConfirmModal
          title={t(`${PAGE}.forceSyncTitle`)}
          message={t(`${PAGE}.forceSyncMessage`, { count: frames.length })}
          confirmLabel={t(`${PAGE}.forceSyncConfirm`)}
          onCancel={() => setConfirmForceSync(false)}
          onConfirm={() => { setConfirmForceSync(false); openSync(syncTarget, date, { force: true }); }}
        />
      )}

      {confirmDeleteAll && (
        <ConfirmModal
          title={t(`${PAGE}.deleteAllSubframesTitle`)}
          message={t(`${PAGE}.deleteAllSubframesMessage`, { count: frames.length })}
          confirmLabel={t(`${PAGE}.deleteSubframes`)}
          onCancel={() => setConfirmDeleteAll(false)}
          onConfirm={() => void deleteAll()}
        />
      )}
    </>
  );
}
