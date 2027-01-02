import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ChevronRight, RefreshCw } from 'lucide-react';
import { startLibraryRescan } from '../../lib/api/library';
import { isIndexing, useLibraryIndexStatus } from '../../hooks/useLibraryIndexStatus';
import { formatDate, formatNumber } from '../../lib/formatLocale';
import { Sec } from './SettingsUI';
import { MissingFilesModal } from './MissingFilesModal';
import { Tip } from '../ui/Tip';

function formatWhen(iso: string | null): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? null : formatDate(at, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/**
 * What the library index knows, next to where the library lives: how many folders and files it has, how many it
 * believes are gone, when it last checked, and a button to check everything now. This is where to look when the
 * library seems out of step with the disk.
 */
export function LibraryIndexSection({ isDark }: { isDark: boolean }) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const { data } = useLibraryIndexStatus();
  const [notice, setNotice] = useState<string | null>(null);
  const [showMissing, setShowMissing] = useState(false);

  const rescan = useMutation({
    mutationFn: startLibraryRescan,
    onMutate: () => setNotice(null),
    onSuccess: () => {
      setNotice(t('libraryIndex.started'));
      queryClient.invalidateQueries({ queryKey: ['library-index-status'] });
    },
  });

  const subtle = isDark ? 'text-slate-400' : 'text-slate-600';
  const strong = isDark ? 'text-slate-100' : 'text-slate-900';
  const tile = `rounded-xl px-4 py-3 ${isDark ? 'bg-slate-800/60' : 'bg-slate-50'}`;
  const stat = (label: string, value: string, onOpen?: () => void) => {
    const body = (
      <>
        <div className={`text-[0.6875rem] ${subtle}`}>{label}</div>
        <div className={`mt-0.5 text-xl font-semibold tabular-nums ${strong}`}>{value}</div>
      </>
    );
    if (!onOpen) return <div className={tile}>{body}</div>;
    // What a missing file means is a tooltip on the tile, not a line under the figures.
    return (
      <Tip text={t('libraryIndex.missingNote')} className="flex">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`${label}: ${value}. ${t('libraryIndex.missing.view')}`}
        className={`${tile} relative w-full text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 ${
          isDark ? 'hover:bg-slate-700/70' : 'hover:bg-slate-100'
        }`}
      >
        {body}
        <ChevronRight className={`absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 ${subtle}`} aria-hidden="true" />
      </button>
      </Tip>
    );
  };
  const busy = rescan.isPending || (data?.running ?? false);
  const lastCheck = formatWhen(data?.lastQuickAt ?? null);
  const lastFull = formatWhen(data?.lastFullAt ?? null);

  return (
    <Sec title={t('libraryIndex.title')} description={t('libraryIndex.description')} isDark={isDark}>
      <div className="px-5 py-5 space-y-4">
        {data && !data.rootReachable && (
          <div role="alert" className={`rounded-lg px-3.5 py-3 text-[0.75rem] ${isDark ? 'bg-amber-500/10 text-amber-200/90' : 'bg-amber-50 text-amber-900'}`}>
            {t('libraryIndex.unreachable')}
          </div>
        )}
        {rescan.isError && (
          <div role="alert" className={`rounded-lg px-3.5 py-3 text-[0.75rem] ${isDark ? 'bg-red-500/10 text-red-200/90' : 'bg-red-50 text-red-900'}`}>
            {rescan.error instanceof Error ? rescan.error.message : t('libraryIndex.failed')}
          </div>
        )}
        {notice && !rescan.isError && (
          <div role="status" className={`rounded-lg px-3.5 py-3 text-[0.75rem] ${isDark ? 'bg-emerald-500/10 text-emerald-200/90' : 'bg-emerald-50 text-emerald-900'}`}>
            {notice}
          </div>
        )}

        {data && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {stat(t('libraryIndex.foldersIndexed'), t('libraryIndex.foldersValue', { done: data.objectsIndexed, total: data.objectsTotal }))}
            {stat(t('libraryIndex.filesIndexed'), formatNumber(data.filesIndexed))}
            {stat(t('libraryIndex.filesMissing'), formatNumber(data.filesMissing), data.filesMissing > 0 ? () => setShowMissing(true) : undefined)}
          </div>
        )}

        {data && isIndexing(data) && data.progress && (
          <p className={`text-[0.8125rem] ${subtle}`}>
            {t('libraryIndex.indexing', { done: data.progress.done, total: data.progress.total })}
          </p>
        )}
        <p className={`text-[0.75rem] leading-relaxed ${subtle}`}>
          {lastCheck ? t('libraryIndex.lastCheck', { time: lastCheck }) : t('libraryIndex.neverChecked')}
          {lastFull ? ` · ${t('libraryIndex.lastFull', { time: lastFull })}` : ''}
        </p>

        <button
          type="button"
          onClick={() => rescan.mutate()}
          disabled={busy}
          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-[0.8125rem] font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
            isDark ? 'bg-slate-800 hover:bg-slate-700 text-slate-100' : 'bg-slate-100 hover:bg-slate-200 text-slate-800'
          }`}
        >
          <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
          {busy ? t('libraryIndex.rescanning') : t('libraryIndex.rescan')}
        </button>
      </div>
      {showMissing && <MissingFilesModal isDark={isDark} onClose={() => setShowMissing(false)} />}
    </Sec>
  );
}
