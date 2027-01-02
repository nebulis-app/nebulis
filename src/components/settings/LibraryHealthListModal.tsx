import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import { getDuplicateFiles, type AffectedPath } from '../../lib/api/storage';
import { groupByObject } from '../../lib/groupByObject';
import { CopyPath, PathListModal } from './PathListModal';

function tones(isDark: boolean) {
  return {
    subtle: isDark ? 'text-slate-400' : 'text-slate-600',
    strong: isDark ? 'text-slate-100' : 'text-slate-900',
    list: `divide-y rounded-xl border ${isDark ? 'border-slate-800 divide-slate-800' : 'border-slate-200 divide-slate-200'}`,
  };
}

/** A path wraps instead of being cut off: its end, the file name, is the part that tells rows apart. */
function PathRow({ path, label, isDark }: { path: string; label?: React.ReactNode; isDark: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1">
        {label}
        <div className={`break-all font-mono text-xs ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{path}</div>
      </div>
      <CopyPath path={path} isDark={isDark} />
    </div>
  );
}

/**
 * What one Library health finding refers to, from the scan already on the page. `files` groups files under their
 * object; `folders` has one row per object, with its folder.
 */
export function AffectedPathsModal({ title, intro, kind, rows, total, isDark, onClose }: {
  title: string;
  intro: string;
  kind: 'files' | 'folders';
  /** `note` is a short line above the path, such as what is wrong with the file. */
  rows: Array<AffectedPath & { note?: string }>;
  /** Exact total; `rows` may be capped. */
  total: number;
  isDark: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation('settings');
  const { subtle, strong, list } = tones(isDark);
  return (
    <PathListModal isDark={isDark} title={title} onClose={onClose}>
      <p className={`text-[0.75rem] leading-relaxed ${subtle}`}>{intro}</p>
      {kind === 'folders' ? (
        <ul className={list}>
          {rows.map(r => (
            <li key={r.objectId} className="px-3 py-2">
              <PathRow path={r.path} isDark={isDark} label={<div className={`text-[0.8125rem] font-semibold ${strong}`}>{r.objectId}</div>} />
            </li>
          ))}
        </ul>
      ) : groupByObject(rows).map(([objectId, files]) => (
        <section key={objectId} aria-label={objectId}>
          <div className="flex items-baseline justify-between gap-3">
            <h4 className={`text-[0.8125rem] font-semibold ${strong}`}>{objectId}</h4>
            <span className={`text-[0.6875rem] ${subtle}`}>{t('libraryIndex.missing.files', { count: files.length })}</span>
          </div>
          <ul className={`mt-1.5 ${list}`}>
            {files.map(f => <li key={f.path} className="px-3 py-2"><PathRow path={f.path} isDark={isDark} label={f.note && <div className={`text-[0.6875rem] font-medium ${isDark ? 'text-amber-300' : 'text-amber-800'}`}>{f.note}</div>} /></li>)}
          </ul>
        </section>
      ))}
      {total > rows.length && (
        <p className={`text-[0.6875rem] ${subtle}`}>{t('libraryIndex.missing.showing', { shown: rows.length, total })}</p>
      )}
    </PathListModal>
  );
}

/** The files "Remove duplicates" would delete, each with the copy it keeps. */
export function DuplicateFilesModal({ isDark, onClose }: { isDark: boolean; onClose: () => void }) {
  const { t } = useTranslation('settings');
  const { subtle, strong, list } = tones(isDark);
  // Fetching the list also writes it to the server log, so it can be sent along with a bug report.
  const { data, isFetching, isError } = useQuery({
    queryKey: ['library-duplicate-files'],
    queryFn: getDuplicateFiles,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  return (
    <PathListModal isDark={isDark} title={t('libraryHealth.duplicates.title')} onClose={onClose}>
      {!data && isFetching && (
        <div className={`flex items-center gap-2 py-4 text-sm ${subtle}`}>
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {t('libraryIndex.missing.loading')}
        </div>
      )}
      {isError && <p role="alert" className={`py-4 text-sm ${subtle}`}>{t('libraryIndex.missing.loadFailed')}</p>}
      {data && (
        <>
          <p className={`text-[0.75rem] leading-relaxed ${subtle}`}>
            {t('libraryHealth.duplicates.listIntro', { count: data.count })}
            {data.truncated && ` ${t('libraryHealth.duplicates.truncated', { shown: data.pairs.length })}`}
          </p>
          {groupByObject(data.pairs).map(([objectId, pairs]) => (
            <section key={objectId} aria-label={objectId}>
              <h4 className={`text-[0.8125rem] font-semibold ${strong}`}>{objectId}</h4>
              <ul className={`mt-1.5 ${list}`}>
                {pairs.map(p => (
                  <li key={p.remove} className="space-y-1.5 px-3 py-2">
                    <PathRow path={p.remove} isDark={isDark} label={
                      <div className={`text-[0.6875rem] font-medium ${isDark ? 'text-red-400' : 'text-red-700'}`}>{t('libraryHealth.duplicates.remove')}</div>
                    } />
                    <PathRow path={p.keep} isDark={isDark} label={
                      <div className={`text-[0.6875rem] font-medium ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}>{t('libraryHealth.duplicates.keep')}</div>
                    } />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </PathListModal>
  );
}
