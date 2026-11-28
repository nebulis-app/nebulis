import { useTranslation } from 'react-i18next';
import { Loader2, TriangleAlert } from 'lucide-react';
import { isIndexing, useLibraryIndexStatus } from '../hooks/useLibraryIndexStatus';

/**
 * A one-line notice above a page that lists the library. It shows only when it matters: while the server is still
 * indexing folders, or when the last pass could not read the library folder and the page is showing what was
 * known before. Otherwise it renders nothing.
 */
export function LibraryIndexNotice({ isDark }: { isDark: boolean }) {
  const { t } = useTranslation('observations');
  const { data } = useLibraryIndexStatus();
  if (!data) return null;

  const unreachable = !data.rootReachable;
  if (!unreachable && !isIndexing(data)) return null;

  const tone = unreachable
    ? (isDark ? 'bg-amber-500/10 text-amber-200/90' : 'bg-amber-50 text-amber-900')
    : (isDark ? 'bg-slate-800/60 text-slate-300' : 'bg-slate-100 text-slate-700');
  const Icon = unreachable ? TriangleAlert : Loader2;
  const done = data.progress?.done ?? data.objectsIndexed;
  const total = data.progress?.total ?? data.objectsTotal;

  return (
    <div role="status" className={`flex items-center gap-2 rounded-lg px-3.5 py-2.5 text-[0.8125rem] ${tone}`}>
      <Icon className={`h-4 w-4 shrink-0 ${unreachable ? '' : 'animate-spin'}`} aria-hidden="true" />
      <span>{unreachable ? t('libraryIndexNotice.unreachable') : t('libraryIndexNotice.indexing', { done, total })}</span>
    </div>
  );
}
