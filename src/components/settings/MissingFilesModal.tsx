import { useState } from 'react';
import { Tip } from '../ui/Tip';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Check, Copy, Loader2, X } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { getLibraryMissingFiles, type LibraryMissingFile } from '../../lib/api/library';
import { formatDate } from '../../lib/formatLocale';
import { formatBytes } from '../../lib/utils';

function groupByObject(files: LibraryMissingFile[]): Array<[string, LibraryMissingFile[]]> {
  const groups = new Map<string, LibraryMissingFile[]>();
  for (const f of files) groups.set(f.objectId, [...(groups.get(f.objectId) ?? []), f]);
  return [...groups];
}

function CopyPath({ path, isDark }: { path: string; isDark: boolean }) {
  const { t } = useTranslation('settings');
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(path);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked; the path is still selectable in the list */
    }
  };
  return (
    <Tip text={t('libraryIndex.missing.copyPath')} describe={false} className="inline-flex shrink-0">
      <button
        type="button"
        onClick={copy}
        className={`shrink-0 rounded-lg p-1.5 transition ${
          copied ? 'text-emerald-500' : isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-400 hover:bg-slate-100'
        }`}
      >
        {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
        <span className="sr-only">{t('libraryIndex.missing.copyPath')}</span>
      </button>
    </Tip>
  );
}

/**
 * Which files the library index counts as missing, grouped by object, each with its full path so it can be checked
 * on the disk. Opened from the Missing files figure on the Library index card.
 */
export function MissingFilesModal({ isDark, onClose }: { isDark: boolean; onClose: () => void }) {
  const { t } = useTranslation('settings');
  const { data, isLoading, isError } = useQuery({
    queryKey: ['library-missing-files'],
    queryFn: getLibraryMissingFiles,
    staleTime: 0,
  });

  const subtle = isDark ? 'text-slate-400' : 'text-slate-600';
  const strong = isDark ? 'text-slate-100' : 'text-slate-900';
  const rule = isDark ? 'border-slate-800' : 'border-slate-200';

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t('libraryIndex.missing.modalTitle')}
      className={`mx-4 flex max-h-[85vh] w-full max-w-2xl flex-col rounded-3xl border shadow-2xl ${
        isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'
      }`}
    >
      <div className={`flex items-center justify-between border-b px-5 py-3.5 ${rule}`}>
        <h3 className={`text-sm font-semibold ${strong}`}>{t('libraryIndex.missing.modalTitle')}</h3>
        <button
          type="button"
          onClick={onClose}
          className={`rounded-lg p-1.5 transition ${isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-400 hover:bg-slate-100'}`}
        >
          <X className="h-4 w-4" aria-hidden="true" />
          <span className="sr-only">{t('libraryIndex.missing.close')}</span>
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-4">
        <p className={`text-[0.75rem] leading-relaxed ${subtle}`}>{t('libraryIndex.missing.modalIntro')}</p>

        {isLoading && (
          <div className={`flex items-center gap-2 py-4 text-sm ${subtle}`}>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {t('libraryIndex.missing.loading')}
          </div>
        )}
        {isError && <p role="alert" className={`py-4 text-sm ${subtle}`}>{t('libraryIndex.missing.loadFailed')}</p>}
        {data && data.total === 0 && <p className={`py-4 text-sm ${subtle}`}>{t('libraryIndex.missing.empty')}</p>}

        {data && groupByObject(data.files).map(([objectId, files]) => (
          <section key={objectId} aria-label={objectId}>
            <div className="flex items-baseline justify-between gap-3">
              <h4 className={`text-[0.8125rem] font-semibold ${strong}`}>{objectId}</h4>
              <span className={`text-[0.6875rem] ${subtle}`}>{t('libraryIndex.missing.files', { count: files.length })}</span>
            </div>
            <ul className={`mt-1.5 divide-y rounded-xl border ${rule} ${isDark ? 'divide-slate-800' : 'divide-slate-200'}`}>
              {files.map(f => (
                <li key={f.relPath} className="flex items-center gap-2 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <div title={f.relPath} className={`truncate font-mono text-xs ${strong}`}>{f.relPath}</div>
                    <div className={`text-[0.6875rem] ${subtle}`}>
                      {formatBytes(f.bytes)}
                      {' · '}
                      {t('libraryIndex.missing.since', {
                        time: formatDate(new Date(f.missingSince), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
                      })}
                    </div>
                  </div>
                  <CopyPath path={f.relPath} isDark={isDark} />
                </li>
              ))}
            </ul>
          </section>
        ))}

        {data && data.total > data.files.length && (
          <p className={`text-[0.6875rem] ${subtle}`}>
            {t('libraryIndex.missing.showing', { shown: data.files.length, total: data.total })}
          </p>
        )}
      </div>
    </Modal>
  );
}
