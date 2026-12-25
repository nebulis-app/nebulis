import { CheckCircle2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ImportStatus } from '../../lib/api/library';

/** What an empty library shows while its first pictures are on their way. "Your library is empty" read as a failure. */
export function FirstImport({ status, isDark }: { status: ImportStatus; isDark: boolean }) {
  const { t } = useTranslation('library');
  const { telescopeName, objectsDone, objectsTotal, filesDone, filesTotal, currentObject } = status;
  // By files, because one object can hold most of them.
  const percent = filesTotal > 0 ? Math.min(100, Math.round((filesDone / filesTotal) * 100))
    : objectsTotal > 0 ? Math.min(100, Math.round((objectsDone / objectsTotal) * 100)) : null;
  const title = telescopeName ? t('gallery.firstImportTitleFrom', { name: telescopeName }) : t('gallery.firstImportTitle');
  return (
    <div className={`mx-auto max-w-sm space-y-4 py-20 text-center ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
      <p className={`text-xl font-semibold ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>{title}</p>
      <div
        role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined}
        className={`h-1.5 overflow-hidden rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`}
      >
        <div className={`h-full rounded-full bg-accent-500 transition-[width] duration-500 ${percent === null ? 'animate-pulse' : ''}`} style={{ width: `${percent ?? 100}%` }} />
      </div>
      <p className="text-sm tabular-nums">
        {objectsTotal > 0
          ? [t('gallery.firstImportObjects', { done: objectsDone, total: objectsTotal }), currentObject].filter(Boolean).join(' · ')
          : t('gallery.firstImportLooking')}
      </p>
      <p className="text-sm">{t('gallery.firstImportHint')}</p>
    </div>
  );
}

export function FirstImportDone({ isDark, onDismiss }: { isDark: boolean; onDismiss: () => void }) {
  const { t } = useTranslation('library');
  return (
    <div role="status" className={`flex items-center gap-3 rounded-xl border px-5 py-3 text-sm font-medium ${
      isDark ? 'border-emerald-500/20 bg-emerald-500/5 text-emerald-300' : 'border-emerald-200 bg-emerald-50 text-emerald-800'
    }`}>
      <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1">{t('gallery.firstImportDone')}</p>
      <button type="button" onClick={onDismiss} aria-label={t('gallery.firstImportDismiss')} className="shrink-0 rounded-lg p-1 hover:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500">
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
