import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, Loader2, Stethoscope } from 'lucide-react';
import {
  analyzeLibrary,
  repairLibrary,
  getRenestStatus,
  startRenest,
  getDamagedCheck,
  startDamagedCheck,
  type LibraryAnalysis,
  type RepairCategory,
  type UnknownFolderAction,
} from '../../lib/api/storage';
import { AffectedPathsModal, DuplicateFilesModal } from './LibraryHealthListModal';
import { UnknownFoldersModal } from './UnknownFoldersModal';
import { ConfirmModal } from '../ConfirmModal';
import { Sec } from './SettingsUI';
import { formatNumber } from '../../lib/formatLocale';
import { formatBytes } from '../../lib/utils';

/** Which finding's list is open, and its numbers and words from the scan on the page. */
type OpenList =
  | { category: 'duplicateFiles' | 'damagedFiles' | 'unknownFolders' }
  | { category: keyof LibraryAnalysis['affected']; title: string; intro: string; total: number };

interface Finding {
  title: string;
  detail: string;
  count: number;
  /** The check behind this row is still going, or could not finish: its count says nothing yet. */
  state?: 'checking' | 'failed';
  view?: OpenList;
  action?: { label: string; run: () => void; disabled?: boolean };
}

const DAMAGED_KEY = ['library-damaged-files'];
const PROBLEM_KEY = { empty: 'empty', 'not-fits': 'notFits', truncated: 'truncated' } as const;

/**
 * Library health: an on-demand scan for records that no longer match the disk.
 * Scanning changes nothing; every finding has its own repair button, so the
 * user chooses what to touch. Deliberately not automatic, since it walks the
 * whole library.
 */
export function LibraryHealthSection({ isDark }: { isDark: boolean }) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [result, setResult] = useState<LibraryAnalysis | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openList, setOpenList] = useState<OpenList | null>(null);

  const fail = (err: unknown) => setError(err instanceof Error ? err.message : t('libraryHealth.failed'));

  const scan = useMutation({
    mutationFn: analyzeLibrary,
    onMutate: () => { setError(null); setNotice(null); },
    onSuccess: setResult,
    onError: fail,
  });

  // Opens files, so it takes about a minute on a network share: it runs on the server while the rest already shows.
  const startDamaged = useMutation({
    mutationFn: startDamagedCheck,
    onSuccess: started => queryClient.setQueryData(DAMAGED_KEY, started),
    onError: fail,
  });
  const { data: damaged } = useQuery({
    queryKey: DAMAGED_KEY,
    queryFn: getDamagedCheck,
    enabled: startDamaged.isSuccess,
    refetchInterval: q => (q.state.data?.running ? 1000 : false),
  });
  const analyze = () => { scan.mutate(); startDamaged.mutate(); };

  const [confirmDuplicates, setConfirmDuplicates] = useState(false);
  const [confirmDamaged, setConfirmDamaged] = useState(false);

  const folderChanged = (folder: string, action: UnknownFolderAction) => {
    if (action === 'add') {
      for (const key of ['library-objects', 'storage', 'all-library-images']) queryClient.invalidateQueries({ queryKey: [key] });
    }
    // Listing it again needs its size, which only a scan reads.
    if (action === 'unignore') { setOpenList(null); scan.mutate(); return; }
    setResult(prev => prev && {
      ...prev,
      unknownFolders: {
        folders: prev.unknownFolders.folders.filter(f => f.name !== folder),
        ignored: action === 'ignore' ? [...prev.unknownFolders.ignored, folder] : prev.unknownFolders.ignored,
      },
    });
  };

  const repair = useMutation({
    mutationFn: (c: RepairCategory) => repairLibrary(c),
    onMutate: () => { setError(null); setNotice(null); },
    onSuccess: async res => {
      const n = res.removed ?? res.retired ?? res.fixed ?? 0;
      setNotice(res.category === 'damagedFiles'
        ? t('libraryHealth.damaged.deleted', { count: n })
        : t('libraryHealth.repaired', { count: n }));
      for (const key of ['library-cleanup', 'library-objects', 'storage', 'all-library-images']) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
      if (res.category === 'damagedFiles') queryClient.invalidateQueries({ queryKey: DAMAGED_KEY });
      scan.mutate();
    },
    onError: fail,
  });

  // Same status the upgrade prompt polls, so a run started from either place shows here.
  const { data: renest, refetch: refetchRenest } = useQuery({
    queryKey: ['library-renest'],
    queryFn: getRenestStatus,
    enabled: result !== null,
    refetchInterval: q => (q.state.data?.renest.running ? 1000 : false),
  });
  const renestRunning = renest?.renest.running ?? false;
  const startReorg = useMutation({
    mutationFn: () => startRenest(),
    onMutate: () => setError(null),
    onSuccess: () => { void refetchRenest(); },
    onError: fail,
  });

  const subtle = isDark ? 'text-slate-400' : 'text-slate-600';
  const busy = scan.isPending || repair.isPending;
  const btn = `px-3 py-1.5 rounded-lg text-[0.8125rem] font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
    isDark ? 'bg-slate-800 hover:bg-slate-700 text-slate-200' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
  }`;

  const row = ({ title, detail, count, state, view, action }: Finding) => (
    <li key={title} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-3 sm:flex-nowrap">
      {state === 'checking'
        ? <Loader2 className={`w-4 h-4 shrink-0 animate-spin ${subtle}`} aria-hidden="true" />
        : count === 0 && !state
          ? <CheckCircle2 className={`w-4 h-4 shrink-0 ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`} />
          : <span className={`w-4 h-4 shrink-0 rounded-full text-[0.625rem] font-bold flex items-center justify-center ${isDark ? 'bg-amber-500/20 text-amber-300' : 'bg-amber-100 text-amber-800'}`}>!</span>}
      <div className="min-w-0 flex-1">
        <div className={`text-[0.8125rem] font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
          {title} {!state && <span className={`tabular-nums ${subtle}`}>· {formatNumber(count)}</span>}
        </div>
        <div className={`text-[0.75rem] ${subtle}`}>{detail}</div>
      </div>
      {(view || action) && (
        <div className="flex w-full shrink-0 flex-wrap gap-2 pl-7 sm:w-auto sm:pl-0">
          {view && <button onClick={() => setOpenList(view)} disabled={busy} aria-label={`${t('libraryHealth.view')}: ${title}`} className={btn}>{t('libraryHealth.view')}</button>}
          {action && <button onClick={action.run} disabled={busy || action.disabled} className={btn}>{action.label}</button>}
        </div>
      )}
    </li>
  );

  /** A finding whose paths came with the scan. */
  const pathsRow = (
    category: keyof LibraryAnalysis['affected'], title: string, detail: string, count: number,
    action: NonNullable<Finding['action']>, intro = detail,
  ) => row({ title, detail, count, ...(count > 0 && { view: { category, title, intro, total: count }, action }) });

  return (
    <Sec
      title={t('libraryHealth.title')}
      description={t('libraryHealth.description')}
      isDark={isDark}
      actions={
        <button onClick={analyze} disabled={busy} className={`${btn} inline-flex items-center gap-2`}>
          <Stethoscope className="w-4 h-4" />
          {scan.isPending ? t('libraryHealth.scanning') : result ? t('libraryHealth.rescan') : t('libraryHealth.scan')}
        </button>
      }
    >
      <div className="px-5 py-5 space-y-4">
        {notice && (
          <div className={`rounded-lg px-3.5 py-3 text-[0.75rem] ${isDark ? 'bg-emerald-500/10 text-emerald-200/90' : 'bg-emerald-50 text-emerald-900'}`}>{notice}</div>
        )}
        {error && (
          <div className={`rounded-lg px-3.5 py-3 text-[0.75rem] ${isDark ? 'bg-red-500/10 text-red-200/90' : 'bg-red-50 text-red-900'}`}>{error}</div>
        )}
        {!result ? (
          <p className={`text-[0.8125rem] ${subtle}`}>{t('libraryHealth.intro')}</p>
        ) : (
          <>
            <ul className={`rounded-lg border divide-y ${isDark ? 'border-slate-800 divide-slate-800' : 'border-slate-200 divide-slate-100'}`}>
              {pathsRow('staleRecords', t('libraryHealth.stale.title'),
                t('libraryHealth.stale.detail', { objects: result.staleRecords.objects }), result.staleRecords.count,
                { label: t('libraryHealth.stale.fix'), run: () => repair.mutate('staleRecords'), disabled: result.unreadable > 0 })}
              {row({
                title: t('libraryHealth.damaged.title'),
                detail: startDamaged.isError || damaged?.error ? t('libraryHealth.damaged.failed')
                  : damaged && !damaged.running ? t('libraryHealth.damaged.detail')
                  : damaged?.total ? t('libraryHealth.damaged.progress', { done: damaged.done, total: damaged.total })
                  : t('libraryHealth.scanning'),
                count: damaged?.count ?? 0,
                state: startDamaged.isError || damaged?.error ? 'failed' : damaged && !damaged.running ? undefined : 'checking',
                view: damaged && !damaged.running && damaged.count > 0 ? { category: 'damagedFiles' } : undefined,
                action: damaged && !damaged.running && !damaged.error && damaged.count > 0
                  ? { label: t('libraryHealth.damaged.fix'), run: () => setConfirmDamaged(true) }
                  : undefined,
              })}
              {pathsRow('missingProcessed', t('libraryHealth.processed.title'),
                t('libraryHealth.processed.detail', { objects: result.missingProcessed.objects }), result.missingProcessed.count,
                { label: t('libraryHealth.processed.fix'), run: () => repair.mutate('missingProcessed'), disabled: result.unreadable > 0 })}
              {pathsRow('missingObjects', t('libraryHealth.missing.title'), t('libraryHealth.missing.detail'), result.missingObjectCount,
                { label: t('libraryHealth.missing.fix'), run: () => repair.mutate('missingObjects'), disabled: result.unreadable > 0 })}
              {row({
                title: t('libraryHealth.unknown.title'),
                detail: t('libraryHealth.unknown.detail'),
                count: result.unknownFolders.folders.length,
                view: result.unknownFolders.folders.length + result.unknownFolders.ignored.length > 0 ? { category: 'unknownFolders' } : undefined,
              })}
              {pathsRow('layoutDrift', t('libraryHealth.drift.title'), t('libraryHealth.drift.detail'), result.layoutDrift,
                { label: t('libraryHealth.drift.fix'), run: () => repair.mutate('layoutDrift') })}
              {row({
                title: t('libraryHealth.duplicates.title'),
                detail: t('libraryHealth.duplicates.detail', { objects: result.duplicateFiles.objects }),
                count: result.duplicateFiles.count,
                ...(result.duplicateFiles.count > 0 && {
                  view: { category: 'duplicateFiles' },
                  action: { label: t('libraryHealth.duplicates.fix'), run: () => setConfirmDuplicates(true) },
                }),
              })}
              {pathsRow('flatObjects', t('libraryHealth.flat.title'),
                renestRunning && renest
                  ? t('libraryHealth.flat.progress', { done: renest.renest.objectsDone, total: renest.renest.objectsTotal })
                  : t('libraryHealth.flat.detail'),
                result.flatObjects,
                { label: t('libraryHealth.flat.fix'), run: () => startReorg.mutate(), disabled: renestRunning }, t('libraryHealth.flat.detail'))}
              {row({
                title: t('libraryHealth.database.title'),
                detail: result.databaseFaults > 0 ? t('libraryHealth.database.damaged') : t('libraryHealth.database.sound'),
                count: result.databaseFaults,
                action: result.databaseFaults > 0
                  ? { label: t('libraryHealth.database.fix'), run: () => navigate('/settings?tab=storage&section=backups') }
                  : undefined,
              })}
            </ul>
            {result.unreadable > 0 && (
              <div className={`rounded-lg px-3.5 py-3 text-[0.75rem] ${isDark ? 'bg-amber-500/10 text-amber-200/90' : 'bg-amber-50 text-amber-900'}`}>
                {t('libraryHealth.unreadable', { count: result.unreadable })}
              </div>
            )}
            <p className={`text-[0.75rem] ${subtle}`}>{t('libraryHealth.note')}</p>
          </>
        )}
      </div>
      {openList?.category === 'duplicateFiles' && <DuplicateFilesModal isDark={isDark} onClose={() => setOpenList(null)} />}
      {openList?.category === 'damagedFiles' && damaged && (
        <AffectedPathsModal
          title={t('libraryHealth.damaged.title')}
          intro={t('libraryHealth.damaged.listIntro')}
          kind="files"
          rows={damaged.files.map(f => ({ ...f, note: t(`libraryHealth.damaged.${PROBLEM_KEY[f.problem]}`) }))}
          total={damaged.count}
          isDark={isDark}
          onClose={() => setOpenList(null)}
        />
      )}
      {result && openList?.category === 'unknownFolders' && (
        <UnknownFoldersModal {...result.unknownFolders} isDark={isDark} onClose={() => setOpenList(null)} onChanged={folderChanged} />
      )}
      {result && openList && 'total' in openList && (
        <AffectedPathsModal
          title={openList.title}
          intro={openList.intro}
          kind={openList.category === 'staleRecords' || openList.category === 'missingProcessed' ? 'files' : 'folders'}
          rows={result.affected[openList.category]}
          total={openList.total}
          isDark={isDark}
          onClose={() => setOpenList(null)}
        />
      )}
      {result && confirmDuplicates && (
        <ConfirmModal
          title={t('libraryHealth.duplicates.confirmTitle')}
          message={t('libraryHealth.duplicates.confirmBody', { count: result.duplicateFiles.count, size: formatBytes(result.duplicateFiles.bytes) })}
          confirmLabel={t('libraryHealth.duplicates.fix')}
          onConfirm={() => { setConfirmDuplicates(false); repair.mutate('duplicateFiles'); }}
          onCancel={() => setConfirmDuplicates(false)}
        />
      )}
      {damaged && confirmDamaged && (
        <ConfirmModal
          title={t('libraryHealth.damaged.confirmTitle')}
          message={t('libraryHealth.damaged.confirmBody', { count: damaged.count })}
          confirmLabel={t('libraryHealth.damaged.fix')}
          onConfirm={() => { setConfirmDamaged(false); repair.mutate('damagedFiles'); }}
          onCancel={() => setConfirmDamaged(false)}
        />
      )}
    </Sec>
  );
}
