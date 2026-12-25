import { useTranslation } from 'react-i18next';
import { AlertCircle, RotateCw } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../hooks/useTheme';
import { failedQueries, type QueryLike } from '../../lib/failedQuery';
import { LoadFailure } from '../library/LoadFailure';
import { Button } from './Button';

interface Props {
  /** Every query the screen needs. The failed ones are asked again on Try again. */
  queries: QueryLike[];
  /** One line inside a panel, instead of the card that stands in for a page. */
  compact?: boolean;
}

/**
 * What a screen shows when a request it depends on failed. Its empty state would claim there is nothing, which is a
 * different fact. Shows nothing when no query failed.
 */
export function QueryFailure({ queries, compact = false }: Props) {
  const { t } = useTranslation(['common', 'library']);
  const { isDark } = useTheme();
  const { isAdmin } = useAuth();
  const failed = failedQueries(queries);
  if (failed.length === 0) return null;

  const isFetching = failed.some(q => q.isFetching);
  const retry = () => failed.forEach(q => void q.refetch());
  const { error } = failed[0];

  if (compact) {
    return (
      <div role="alert" className={`flex flex-wrap items-center gap-3 text-sm ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
        <AlertCircle className="h-4 w-4 shrink-0 text-accent-500" aria-hidden="true" />
        <span>{t('common:loadFailure.title')}</span>
        <Button variant="secondary" size="sm" onClick={retry} disabled={isFetching}>
          <RotateCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} aria-hidden="true" />
          {isFetching ? t('library:gallery.retrying') : t('library:gallery.retry')}
        </Button>
      </div>
    );
  }
  return (
    <LoadFailure
      isDark={isDark}
      isFetching={isFetching}
      title={t('common:loadFailure.title')}
      message={error instanceof Error ? error.message : String(error ?? '')}
      onRetry={retry}
      showLog={isAdmin}
    />
  );
}
