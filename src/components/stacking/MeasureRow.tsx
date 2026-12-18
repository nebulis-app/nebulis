import { useTranslation } from 'react-i18next';
import { Activity, Loader2 } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import type { useNightsFrameAnalysis } from '../../hooks/useNightsFrameAnalysis';
import { useTheme } from '../../hooks/useTheme';
import { nightLabel } from '../../lib/stackLabels';

/** Offers to measure nights whose frames have no grade yet, since those all count as kept. Nothing to show once they are measured. */
export function MeasureRow({ quality }: { quality: ReturnType<typeof useNightsFrameAnalysis> }) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const { isAdmin } = useAuth();
  if (!quality.measuring && quality.unmeasuredNights.length === 0) return null;
  return (
    <div
      className={`rounded-xl border px-3 py-2.5 text-xs ${
        isDark ? 'border-amber-500/30 bg-amber-500/10 text-amber-200' : 'border-amber-300 bg-amber-50 text-amber-800'
      }`}
      role="status"
    >
      {quality.measuring ? (
        <div className="flex items-center gap-3">
          <Loader2 className="h-3.5 w-3.5 flex-shrink-0 animate-spin" aria-hidden="true" />
          <span className="flex-shrink-0">{t('stackingExport.measuring', { done: quality.done, total: quality.total })}</span>
          <div className={`h-1.5 flex-1 overflow-hidden rounded-full ${isDark ? 'bg-amber-500/20' : 'bg-amber-200'}`}>
            <div
              className="h-full rounded-full bg-amber-500 transition-all"
              style={{ width: `${quality.total ? (quality.done / quality.total) * 100 : 0}%` }}
            />
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Activity className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            {t('stackingExport.notMeasured', {
              count: quality.unmeasuredNights.length,
              nights: quality.unmeasuredNights.map(nightLabel).join(', '),
            })}
            {!isAdmin && ` ${t('stackingExport.notMeasuredViewer')}`}
          </span>
          {isAdmin && (
            <button
              type="button"
              disabled={quality.starting}
              onClick={() => void quality.measure()}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium transition disabled:opacity-50 ${
                isDark ? 'bg-amber-500/20 text-amber-100 hover:bg-amber-500/30' : 'bg-amber-200 text-amber-900 hover:bg-amber-300'
              }`}
            >
              {quality.starting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Activity className="h-3.5 w-3.5" />}
              {t('stackingExport.measure', { count: quality.unmeasuredFrames })}
            </button>
          )}
        </div>
      )}
      {quality.error && <p className={`mt-1 ${isDark ? 'text-red-300' : 'text-red-700'}`}>{quality.error}</p>}
    </div>
  );
}
