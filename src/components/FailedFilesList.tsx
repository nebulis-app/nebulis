import { useTranslation } from 'react-i18next';
import type { FailedFile } from '../lib/api/library';

/** The files a run could not copy, each with the reason the server gave. */
export function FailedFilesList({ files, total, isDark }: { files: FailedFile[]; total: number; isDark: boolean }) {
  const { t } = useTranslation('library');
  const muted = isDark ? 'text-slate-500' : 'text-slate-400';
  return (
    <ul className={`w-full max-h-48 space-y-1 overflow-y-auto rounded-xl p-3 text-left text-xs ${isDark ? 'bg-slate-800/60' : 'bg-slate-50'}`}>
      {files.map(f => (
        <li key={f.name} className="break-all">
          <span className={`font-mono select-text ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>{f.name}</span>
          <span className={`block ${muted}`}>{f.code ? t(`failedFiles.reason.${f.code}`) : f.reason}</span>
        </li>
      ))}
      {total > files.length && <li className={muted}>{t('failedFiles.andMore', { count: total - files.length })}</li>}
    </ul>
  );
}
