import { useEffect, useRef, useState } from 'react';
import { Tip } from '../ui/Tip';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CheckCircle2, SquareStack, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { stacksKey, useStacks } from '../../hooks/useStacks';
import { useTheme } from '../../hooks/useTheme';
import { PROJECTS_QUERY_KEY } from '../../lib/api/projects';
import { cancelStack, type StackRun } from '../../lib/api/stacks';
import { formatDuration } from '../../lib/captureMetrics';
import { dismissStack, isStackDismissed } from '../../lib/stackNotices';
import { stackLabel } from '../../lib/stackLabels';
import { StackReportView } from './StackReport';

/** How long a finished or failed stack is still news on the page. The picture itself stays in Processed. */
const NEWS_MS = 24 * 3600_000;

/** Everything that shows an object's processed pictures. */
const PICTURE_QUERIES = ['processed-images-all', 'all-processed-images', 'object-media', 'object-media-night-groups', 'processedImages'];

/**
 * An object's stacks under its banner: how far the running ones are, how the latest ones ended, and why one was not made.
 * Nothing at all when there is no news. Everyone sees it; only an admin can cancel or stack again.
 */
export function StackProgress({ objectId, objectName, night, inCard = false, onStackAgain }: {
  objectId: string;
  objectName: string;
  /** Only stacks this night went into. */
  night?: string;
  /** Sits inside another card, so it has tighter corners and a little room below. */
  inCard?: boolean;
  onStackAgain: (run: StackRun) => void;
}) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const { isAdmin } = useAuth();
  const queryClient = useQueryClient();
  const { runs, active } = useStacks(objectId);
  const [now] = useState(() => Date.now());
  const [, redraw] = useState(0);
  const [report, setReport] = useState<StackRun | null>(null);

  // A stack that was running and is now done has put a new picture in the library.
  const running = useRef(new Set<string>());
  useEffect(() => {
    if (runs.some(r => r.state === 'done' && running.current.has(r.id))) {
      for (const key of PICTURE_QUERIES) void queryClient.invalidateQueries({ queryKey: [key, objectId] });
      void queryClient.invalidateQueries({ queryKey: ['all-library-images'] });
      // A project counts a night as stacked from these pictures.
      void queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
    }
    running.current = new Set(active.map(r => r.id));
  }, [runs, active, objectId, queryClient]);

  const cancel = useMutation({
    mutationFn: (run: StackRun) => cancelStack(run.id),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: stacksKey(objectId) }),
  });

  const mine = runs.filter(r => !night || r.nights.includes(night));
  // Runs come newest first: a stack made again replaces what was said about the earlier try.
  const latest = mine.filter((r, i) => mine.findIndex(o => o.specId === r.specId) === i);
  const shown = [
    // The one at work first, then the line behind it in the order it will run.
    ...mine.filter(r => active.includes(r)).reverse().sort((a, b) => Number(b.state === 'running') - Number(a.state === 'running')),
    ...latest.filter(r => (r.state === 'done' || r.state === 'failed' || r.state === 'interrupted')
      && !isStackDismissed(r.id) && now - Date.parse(r.finishedAt ?? r.createdAt) < NEWS_MS),
  ];
  if (shown.length === 0) return null;

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const strong = isDark ? 'text-slate-200' : 'text-slate-800';
  const quiet = `inline-flex min-h-8 shrink-0 items-center rounded-xl px-3 text-xs font-medium ring-1 ring-inset transition ${
    isDark ? 'text-slate-200 ring-slate-700 hover:bg-slate-800' : 'text-slate-700 ring-slate-200 hover:bg-slate-100'
  }`;
  // With one stack there is nothing to tell apart, so the line keeps to what it is doing.
  const named = new Set(shown.map(r => r.specId)).size > 1;

  const line = (run: StackRun): string => {
    if (run.state === 'queued') return t('stacking.waiting');
    if (run.state === 'done') {
      return t('stacking.finished', { object: objectName, used: run.report?.framesUsed ?? 0, total: run.report?.framesTotal ?? 0, time: formatDuration(run.report?.exposureSec ?? 0) });
    }
    if (run.state === 'interrupted') return t('stacking.interrupted');
    if (run.state === 'failed') return t('stacking.failed', { reason: t(`stacking.error.${run.error?.code ?? 'internal'}`) });
    const stage = t(`stacking.stage.${run.stage ?? 'preparing'}`);
    // Combining is counted in picture tiles, which would read as frames. It is shown as a share of the whole instead.
    if (run.stage === 'stacking' && run.total > 0) return t('stacking.progressPercent', { object: objectName, stage, percent: Math.floor((run.done / run.total) * 100) });
    return run.total > 0
      ? t('stacking.progress', { object: objectName, stage, done: run.done, total: run.total })
      : t('stacking.progressStage', { object: objectName, stage });
  };

  return (
    <section
      aria-label={t('stacking.stacks')}
      className={`divide-y border ${inCard ? 'mt-3 mb-1 rounded-xl' : 'mb-4 rounded-2xl'} ${
        isDark ? `divide-slate-800 bg-slate-900 ${inCard ? 'border-slate-700' : 'border-slate-800'}` : 'divide-slate-100 border-slate-200 bg-white'
      }`}
    >
      {shown.map(run => {
        const busy = run.state === 'running' || run.state === 'queued';
        const failed = run.state === 'failed' || run.state === 'interrupted';
        const Icon = failed ? AlertTriangle : run.state === 'done' ? CheckCircle2 : SquareStack;
        const tone = failed ? (isDark ? 'text-amber-400' : 'text-amber-600') : run.state === 'done' ? (isDark ? 'text-emerald-400' : 'text-emerald-600') : 'text-accent-500';
        const pct = run.total > 0 ? Math.round((run.done / run.total) * 100) : 0;
        return (
          <div key={run.id} className="flex items-start gap-3 px-4 py-3 sm:items-center">
            <Icon className={`mt-0.5 h-4 w-4 shrink-0 sm:mt-0 ${tone}`} aria-hidden="true" />
            {/* On a phone the button goes under the words; the close mark keeps its corner. */}
            <div className="flex min-w-0 flex-1 flex-col items-start gap-2.5 sm:flex-row sm:items-center sm:gap-3">
              <div className="w-full min-w-0 space-y-1.5 sm:flex-1">
                {named && <p className={`text-xs ${muted}`}>{stackLabel(run, t)}</p>}
                <p className={`break-words text-sm tabular-nums ${strong}`}>{line(run)}</p>
                {run.state === 'running' && (
                  <div
                    className={`h-1.5 overflow-hidden rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}
                    role="progressbar"
                    aria-label={t('stacking.progressBar', { object: objectName })}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={pct}
                  >
                    <div className="h-full rounded-full bg-accent-500 transition-all" style={{ width: `${pct}%` }} />
                  </div>
                )}
              </div>
              {busy && isAdmin && (
                <button type="button" className={`${quiet} disabled:opacity-50`} disabled={cancel.isPending && cancel.variables?.id === run.id} onClick={() => cancel.mutate(run)}>
                  {t('stackingExport.cancel')}
                </button>
              )}
              {run.state === 'done' && run.report && <button type="button" className={quiet} onClick={() => setReport(run)}>{t('stacking.report.title')}</button>}
              {failed && isAdmin && <button type="button" className={quiet} onClick={() => onStackAgain(run)}>{t('stacking.again')}</button>}
            </div>
            {!busy && (
              <Tip text={t('stacking.dismiss')} describe={false} className="inline-flex">
                <button
                  type="button"
                  aria-label={t('stacking.dismiss')}
                  onClick={() => { dismissStack(run.id); redraw(n => n + 1); }}
                  className={`shrink-0 rounded-lg p-1.5 transition ${isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'}`}
                >
                  <X className="h-4 w-4" />
                </button>
              </Tip>
            )}
          </div>
        );
      })}
      {cancel.isError && <p role="alert" className={`px-4 py-3 text-xs ${isDark ? 'text-red-400' : 'text-red-700'}`}>{cancel.error.message}</p>}
      {report && <StackReportView run={report} onClose={() => setReport(null)} />}
    </section>
  );
}
