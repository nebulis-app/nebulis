import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import { CopyPath, PathListModal } from './PathListModal';
import { getLibraryMissingFiles } from '../../lib/api/library';
import { formatDate } from '../../lib/formatLocale';
import { formatBytes } from '../../lib/utils';
import { groupByObject } from '../../lib/groupByObject';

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
    <PathListModal isDark={isDark} title={t('libraryIndex.missing.modalTitle')} onClose={onClose}>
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
    </PathListModal>
  );
}
