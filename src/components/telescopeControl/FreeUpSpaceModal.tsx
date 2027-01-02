/**
 * Frees room on a Seestar by deleting its `_sub` folders, the raw sub-frames it keeps beside each target's stacked pictures. The
 * scope's share is scanned live; the person can sync first, then delete one folder or several. Folders with files that have no copy in
 * the library are flagged and start unticked, but are never blocked: people may not want every sub-frame synced. Every delete asks
 * again with the exact amount that will go, because it cannot be undone.
 */
import { useEffect, useRef, useState } from 'react';
import { Checkbox } from '../ui/Checkbox';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { HardDrive, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { ConfirmModal } from '../ConfirmModal';
import { buttonClasses } from './styles';
import { useTheme } from '../../hooks/useTheme';
import { formatBytes } from '../../lib/utils';
import { getImportStatus, triggerImport } from '../../lib/api/library';
import { updateTelescope } from '../../lib/api/telescopes';
import { deleteScopeSubFolders, getScopeSubFolders, type ScopeSubFolder } from '../../lib/api/seestarScope';

interface Pending {
  names: string[];
  label: string;
  frames: number;
  bytes: number;
  /** Files in the chosen folders that exist only on the telescope, how many of them are sub-frames, and their size. */
  uncopied: number;
  uncopiedFrames: number;
}

export function FreeUpSpaceModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { isDark } = useTheme();
  const { t } = useTranslation('settings');
  const c = (key: string, options?: Record<string, unknown>) => t(`telescopeControl.ops.cleanup.${key}`, options);
  const queryClient = useQueryClient();
  const scanKey = ['seestar-subs', id] as const;
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';

  const scan = useQuery({ queryKey: scanKey, queryFn: () => getScopeSubFolders(id), retry: false, staleTime: 0, refetchOnWindowFocus: false });
  // Any running import blocks the delete on the server too, so the buttons wait with it. Polled only while this window is open.
  const importStatus = useQuery({ queryKey: ['seestar-subs-import', id], queryFn: getImportStatus, refetchInterval: 2000 });
  const importRunning = importStatus.data?.running === true;

  // Folders the person ticked or unticked by hand. Anything not listed follows the default: ticked only when no file is missing from the library.
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [syncAsked, setSyncAsked] = useState(false);
  const [syncDone, setSyncDone] = useState(false);
  const sawRunning = useRef(false);
  const sync = useMutation({ mutationFn: () => triggerImport({ telescopeId: id }), onSuccess: () => { setSyncAsked(true); setSyncDone(false); sawRunning.current = false; } });
  useEffect(() => {
    if (!syncAsked) return;
    if (importRunning) { sawRunning.current = true; return; }
    if (sawRunning.current) {
      sawRunning.current = false;
      setSyncAsked(false);
      setSyncDone(true);
      setTicks({});
      void scan.refetch();
    }
    // A sync that finished before the first look at the status still leaves the list stale, so rescan after a short wait too.
    const timer = setTimeout(() => { setSyncAsked(false); setSyncDone(true); setTicks({}); void scan.refetch(); }, 8000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncAsked, importRunning]);
  const syncing = sync.isPending || syncAsked || importRunning;

  // Turns on the telescope's own Import sub-frames setting, so Sync first copies them. Never done without a click: it changes every later sync.
  const [enabledNow, setEnabledNow] = useState(false);
  const enableSubs = useMutation({
    mutationFn: () => updateTelescope(id, { importSubFrames: true }),
    onSuccess: () => {
      setEnabledNow(true);
      void queryClient.invalidateQueries({ queryKey: ['telescopes'] });
      void scan.refetch();
    },
  });

  const [pending, setPending] = useState<Pending | null>(null);
  const [outcome, setOutcome] = useState<{ freed: number; problems: string[] } | null>(null);
  const remove = useMutation({
    mutationFn: (names: string[]) => deleteScopeSubFolders(id, names),
    onSuccess: ({ results, bytesFreed }) => {
      setPending(null);
      setOutcome({
        freed: bytesFreed,
        problems: results.filter(r => r.error).map(r => c('failedFolder', { name: r.name, error: r.error === 'not-found' ? c('notFound') : r.error === 'has-folders' ? c('hasFolders') : r.error })),
      });
      void scan.refetch();
      void queryClient.invalidateQueries({ queryKey: ['seestar-telemetry', id] });
    },
    onError: () => setPending(null),
  });

  const folders = scan.data?.folders ?? [];
  const deletable = folders.filter(f => !f.hasFolders);
  const canDelete = !syncing && !remove.isPending && scan.isSuccess;
  const isTicked = (f: ScopeSubFolder) => !f.hasFolders && (ticks[f.name] ?? f.notCopied === 0);
  const selected = deletable.filter(isTicked);
  const anyUnsafe = folders.some(f => !f.hasFolders && f.notCopied > 0);
  const sumOf = (list: ScopeSubFolder[]) => ({
    frames: list.reduce((n, f) => n + f.frames, 0),
    bytes: list.reduce((n, f) => n + f.bytes, 0),
    uncopied: list.reduce((n, f) => n + f.notCopied, 0),
    uncopiedFrames: list.reduce((n, f) => n + f.framesNotCopied, 0),
  });

  const ask = (list: ScopeSubFolder[], label: string) => {
    setOutcome(null);
    remove.reset();
    setPending({ names: list.map(f => f.name), label, ...sumOf(list) });
  };

  return (
    <>
      <Modal isOpen onClose={onClose} title={c('title')}>
        <div className={`mx-4 flex max-h-[85vh] w-full max-w-2xl flex-col rounded-3xl border shadow-2xl ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`}>
          <div className="border-b border-slate-500/10 px-5 py-4">
            <h3 className={`flex items-center gap-2 font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
              <HardDrive className="h-5 w-5 text-slate-400" aria-hidden="true" />
              {c('title')}
            </h3>
            <p className={`mt-1 text-sm ${muted}`}>{c('intro')}</p>
            <p className="mt-2 text-sm font-medium">{c('permanent')}</p>
          </div>

          <div className="space-y-4 overflow-y-auto px-5 py-4">
            {scan.data && !scan.data.syncsSubFrames && (
              <div role="note" className={`space-y-2 rounded-xl border p-3 text-sm ${isDark ? 'border-amber-500/40 bg-amber-500/10' : 'border-amber-500/50 bg-amber-50'}`}>
                <p>{c('notSyncing')}</p>
                <p className={`text-xs ${muted}`}>{c('enableCost', { size: formatBytes(scan.data.totalBytes) })}</p>
                <div className="flex flex-wrap items-center gap-3">
                  <button type="button" className={buttonClasses(isDark)} disabled={enableSubs.isPending} onClick={() => enableSubs.mutate()}>
                    {enableSubs.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                    {enableSubs.isPending ? c('enablingSubs') : c('enableSubs')}
                  </button>
                  <Link to="/settings?tab=hardware" onClick={onClose} className="text-xs font-medium text-accent-500 hover:underline">{c('openSettings')}</Link>
                </div>
                {enableSubs.isError && <p role="alert" className="text-xs text-red-500">{enableSubs.error.message}</p>}
              </div>
            )}
            {scan.data?.syncsSubFrames && enabledNow && <p role="status" className={`text-sm ${muted}`}>{c('enabledNote')}</p>}

            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className={buttonClasses(isDark, 'accent')} disabled={syncing} onClick={() => sync.mutate()}>
                {syncing ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}
                {syncing ? c('syncing') : c('syncFirst')}
              </button>
              <span className={`text-xs ${muted}`}>{syncing ? c('busyImport') : c('syncFirstHint')}</span>
            </div>
            {syncDone && !syncing && <p role="status" className="text-sm text-emerald-500">{c('syncDone')}</p>}

            {scan.isFetching && !scan.data && (
              <p className={`flex items-center gap-2 text-sm ${muted}`}><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{c('scanning')}</p>
            )}
            {scan.isError && <p role="alert" className="text-sm text-red-500">{c('scanFailed', { message: scan.error.message })}</p>}
            {remove.isError && <p role="alert" className="text-sm text-red-500">{remove.error.message}</p>}
            {outcome && (
              <div role="status" className="space-y-1 text-sm">
                <p className="font-medium text-emerald-500">{c('freed', { size: formatBytes(outcome.freed) })}</p>
                {outcome.problems.map(p => <p key={p} className="text-red-500">{p}</p>)}
              </div>
            )}

            {scan.isSuccess && folders.length === 0 && <p className={`text-sm ${muted}`}>{c('none')}</p>}

            {folders.length > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium">{c('total', { count: folders.length, size: formatBytes(scan.data?.totalBytes ?? 0) })}</p>
                  <div className="flex items-center gap-2">
                    <button type="button" className={buttonClasses(isDark)} disabled={scan.isFetching} onClick={() => void scan.refetch()}>
                      <RefreshCw className={`h-4 w-4 ${scan.isFetching ? 'animate-spin' : ''}`} aria-hidden="true" />
                      {c('rescan')}
                    </button>
                    <button type="button" className={buttonClasses(isDark, 'danger')} disabled={!canDelete || selected.length === 0} onClick={() => ask(selected, selected[0].name)}>
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                      {c('deleteSelected', { count: selected.length })}
                    </button>
                  </div>
                </div>
                {anyUnsafe && <p className={`text-xs ${muted}`}>{c('untickedHint')}</p>}
                <ul className="space-y-2">
                  {folders.map(f => (
                    <li key={f.name} className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 ${isDark ? 'border-slate-800 bg-slate-950/40' : 'border-slate-200 bg-slate-50'}`}>
                      <div className="flex min-w-0 items-start gap-3">
                        <Checkbox
                          ariaLabel={c('select', { name: f.name })}
                          checked={isTicked(f)}
                          disabled={f.hasFolders}
                          onChange={on => setTicks(prev => ({ ...prev, [f.name]: on }))}
                          className="!m-0 !mt-1 !min-h-0 shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{f.name}</p>
                          <p className={`text-xs ${muted}`}>{`${c('frames', { count: f.frames })} · ${formatBytes(f.bytes)}`}</p>
                          {f.hasFolders && <p className="text-xs text-amber-500">{c('hasFolders')}</p>}
                          {!f.hasFolders && (f.notCopied > 0
                            ? <p className="text-xs text-amber-500">{f.framesNotCopied > 0 ? c('someNotCopied', { count: f.framesNotCopied }) : c('otherNotCopied', { count: f.notCopied })}</p>
                            : f.copied > 0 && <p className="text-xs text-emerald-500">{c('subsCopied')}</p>)}
                        </div>
                      </div>
                      <button type="button" className={buttonClasses(isDark, 'dangerOutline')} disabled={!canDelete || f.hasFolders} onClick={() => ask([f], f.name)}>
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                        {c('delete')}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <div className="flex justify-end border-t border-slate-500/10 px-5 py-3">
            <button type="button" className={buttonClasses(isDark)} onClick={onClose}>{c('close')}</button>
          </div>
        </div>
      </Modal>

      {pending && (
        <ConfirmModal
          title={c('confirmTitle')}
          message={[
            pending.names.length === 1
              ? c('confirmOne', { name: pending.label, size: formatBytes(pending.bytes), frames: pending.frames })
              : c('confirmAll', { count: pending.names.length, size: formatBytes(pending.bytes), frames: pending.frames }),
            pending.uncopiedFrames > 0 ? c('confirmUncopied', { count: pending.uncopiedFrames })
              : pending.uncopied > 0 ? c('otherNotCopied', { count: pending.uncopied }) : '',
          ].filter(Boolean).join('\n\n')}
          confirmLabel={pending.uncopied > 0 ? c('confirmAnyway', { size: formatBytes(pending.bytes) }) : c('confirmButton', { size: formatBytes(pending.bytes) })}
          onConfirm={() => remove.mutate(pending.names)}
          onCancel={() => setPending(null)}
          pending={remove.isPending}
        />
      )}
    </>
  );
}
