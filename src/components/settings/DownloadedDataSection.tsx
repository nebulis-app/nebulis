import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Trash2 } from 'lucide-react';
import { clearDownloadedData, getDownloadedData, type DownloadedSourceId } from '../../lib/api/storage';
import { formatBytes, formatBytesCompact } from '../../lib/utils';
import { Sec } from './SettingsUI';
import { ConfirmModal } from '../ConfirmModal';

/** A fixed order keeps a row from jumping after a clear. */
const ORDER: DownloadedSourceId[] = ['skyTiles', 'surveyTiles', 'resizedPictures', 'thumbnails'];

/**
 * What the app has downloaded or built for itself and can fetch or build again, with a Clear button for each. Data that
 * is not a cache (catalog pack pictures, satellite data, plate-solver data) is not listed, and a source with nothing in
 * it is left out, so every row here is something that can be cleared.
 */
export function DownloadedDataSection({ isDark }: { isDark: boolean }) {
  const { t, i18n } = useTranslation('settings');
  const queryClient = useQueryClient();
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ['downloaded-data'], queryFn: getDownloadedData, staleTime: 15_000 });
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingClear, setPendingClear] = useState<{ id: DownloadedSourceId; bytes: number } | null>(null);

  // The name a source carries in the rows, the confirm and the notice. A source this build has no copy for is named
  // by its id, and the "what comes back" sentence is left out rather than shown as a missing key.
  const sourceText = (id: DownloadedSourceId, key: 'name' | 'detail' | 'rebuild'): string =>
    ORDER.includes(id) ? t(`downloadedData.sources.${id}.${key}`) : (key === 'name' ? id : '');

  const clear = useMutation({
    mutationFn: clearDownloadedData,
    onMutate: () => { setNotice(null); setError(null); },
    onSuccess: (res, id) => {
      setNotice(t('downloadedData.done', { name: sourceText(id, 'name'), size: formatBytes(res.freedBytes) }));
      queryClient.invalidateQueries({ queryKey: ['downloaded-data'] });
      queryClient.invalidateQueries({ queryKey: ['storage'] });
    },
    onError: err => setError(err instanceof Error ? err.message : t('downloadedData.failed')),
  });

  const onClear = (id: DownloadedSourceId, bytes: number) => {
    setPendingClear({ id, bytes });
  };

  const subtle = isDark ? 'text-slate-400' : 'text-slate-600';
  const strong = isDark ? 'text-slate-100' : 'text-slate-900';
  // Known sources keep a fixed order so a row does not jump after a clear. A source this build does not know about is
  // still listed (at the end) rather than silently dropped from the rows and the total.
  const rank = (id: string) => {
    const at = ORDER.indexOf(id as DownloadedSourceId);
    return at === -1 ? ORDER.length : at;
  };
  const sources = data
    ? [...data.sources].filter(s => s.files > 0).sort((a, b) => rank(a.id) - rank(b.id))
    : [];
  const total = sources.reduce((n, s) => n + s.bytes, 0);

  return (
    <Sec title={t('downloadedData.title')} description={t('downloadedData.description')} isDark={isDark}>
      <div className="px-5 py-5 space-y-4">
        {notice && (
          <div className={`rounded-lg px-3.5 py-3 text-[0.75rem] ${isDark ? 'bg-emerald-500/10 text-emerald-200/90' : 'bg-emerald-50 text-emerald-900'}`}>{notice}</div>
        )}
        {error && (
          <div className={`rounded-lg px-3.5 py-3 text-[0.75rem] ${isDark ? 'bg-red-500/10 text-red-200/90' : 'bg-red-50 text-red-900'}`}>{error}</div>
        )}
        {isLoading ? (
          <p className={`text-[0.8125rem] ${subtle}`}>{t('libraryCleanup.loading')}</p>
        ) : isError || !data ? (
          <div className="space-y-3">
            <div className={`rounded-lg px-3.5 py-3 text-[0.75rem] ${isDark ? 'bg-red-500/10 text-red-200/90' : 'bg-red-50 text-red-900'}`}>
              {t('downloadedData.loadFailed')}
            </div>
            <button
              type="button"
              onClick={() => refetch()}
              className={`inline-flex items-center rounded-lg px-3 py-1.5 text-[0.75rem] font-medium ring-1 ring-inset transition-colors ${
                isDark ? 'text-slate-200 ring-slate-700 hover:bg-slate-800' : 'text-slate-700 ring-slate-300 hover:bg-slate-100'
              }`}
            >
              {t('downloadedData.retry')}
            </button>
          </div>
        ) : sources.length === 0 ? (
          <p className={`text-[0.8125rem] ${subtle}`}>{t('downloadedData.none')}</p>
        ) : (
          <>
            <p className={`text-[0.8125rem] ${subtle}`}>{t('downloadedData.total', { size: formatBytes(total) })}</p>
            <ul className={`rounded-lg border divide-y ${isDark ? 'border-slate-800 divide-slate-800' : 'border-slate-200 divide-slate-100'}`}>
              {sources.map(s => {
                const updated = s.newestMs === null ? null : new Date(s.newestMs).toLocaleDateString(i18n.language);
                // A source this build has no copy for (the server was updated first) still gets a row, named by its id.
                const known = ORDER.includes(s.id);
                const name = sourceText(s.id, 'name');
                return (
                  <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3.5 py-3">
                    <div className="min-w-0 flex-1 basis-64">
                      <div className={`text-[0.8125rem] font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                        {name}
                      </div>
                      {known && (
                        <div className={`text-[0.75rem] leading-relaxed ${subtle}`}>
                          {t(`downloadedData.sources.${s.id}.detail`)}
                          {s.limitBytes !== null && ` ${t('downloadedData.limit', { size: formatBytesCompact(s.limitBytes) })}`}
                        </div>
                      )}
                      {updated && (
                        <div className={`text-[0.6875rem] ${subtle}`}>
                          {t('libraryCleanup.fileCount', { count: s.files })} · {t('downloadedData.updated', { date: updated })}
                        </div>
                      )}
                    </div>
                    <span className={`w-24 text-right text-[0.8125rem] tabular-nums ${strong}`}>{formatBytes(s.bytes)}</span>
                    <button
                      type="button"
                      onClick={() => onClear(s.id, s.bytes)}
                      disabled={clear.isPending}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[0.75rem] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                        isDark ? 'bg-red-500/10 text-red-300 hover:bg-red-500/20' : 'bg-red-50 text-red-700 hover:bg-red-100'
                      }`}
                      aria-label={t('downloadedData.clearNamed', { name })}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {clear.isPending && clear.variables === s.id ? t('downloadedData.clearing') : t('downloadedData.clear')}
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
      {pendingClear && (
        <ConfirmModal
          title={t('downloadedData.title')}
          message={t('downloadedData.confirm', {
            name: sourceText(pendingClear.id, 'name'),
            size: formatBytes(pendingClear.bytes),
            rebuild: sourceText(pendingClear.id, 'rebuild'),
          })}
          confirmLabel={t('downloadedData.clear')}
          onConfirm={() => {
            const id = pendingClear.id;
            setPendingClear(null);
            clear.mutate(id);
          }}
          onCancel={() => setPendingClear(null)}
        />
      )}
    </Sec>
  );
}
