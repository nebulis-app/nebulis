import { useMemo } from 'react';
import { useQueries, type UseQueryResult } from '@tanstack/react-query';
import { getFrameAnalysis, type FrameAnalysisReport } from '../api/frameAnalysis';

/** One night's report, under the key every reader of that night shares. */
export const frameReportKey = (objectId: string, date: string, includeVariants: boolean) =>
  ['frame-analysis', objectId, date, includeVariants] as const;

/**
 * Several nights as one report: their frames in the order given, and their counts summed. The reference and the sky are
 * a night's own, so a report over several nights has neither. One night is handed back as it came.
 */
export function mergeReports(reports: FrameAnalysisReport[]): FrameAnalysisReport | undefined {
  if (reports.length < 2) return reports[0];
  const sum = (of: (r: FrameAnalysisReport) => number) => reports.reduce((total, r) => total + of(r), 0);
  return {
    objectId: reports[0].objectId,
    date: '',
    frames: reports.flatMap(r => r.frames),
    reference: null,
    measured: sum(r => r.measured),
    total: sum(r => r.total),
    graded: reports.some(r => r.graded !== false),
    pending: sum(r => r.pending),
    failures: Object.assign({}, ...reports.map(r => r.failures)),
  };
}

// Outside the hook, so its result is only worked out again when an answer changes.
const combine = (results: UseQueryResult<FrameAnalysisReport>[]) => ({
  reports: results.map(r => r.data),
  isLoading: results.some(r => r.isLoading),
  failed: results.filter(r => r.isError && !r.data).length,
});

/** The full frame reports of some nights of an object. Each night is its own query, so a decision reloads one night, not all. */
export function useFrameReports(objectId: string, dates: string[], includeVariants: boolean) {
  const { reports, isLoading, failed } = useQueries({
    queries: dates.map(date => ({
      queryKey: frameReportKey(objectId, date, includeVariants),
      queryFn: ({ signal }: { signal: AbortSignal }) => getFrameAnalysis(objectId, date, { includeVariants, signal }),
      // While the server is still measuring, ask again; stop as soon as it is idle.
      refetchInterval: (q: { state: { data?: FrameAnalysisReport } }) => ((q.state.data?.pending ?? 0) > 0 ? 1500 : false),
      staleTime: 5_000,
    })),
    combine,
  });
  const nights = useMemo(
    () => reports.flatMap((report, i) => (report && dates[i] ? [{ date: dates[i], report }] : [])),
    [reports, dates],
  );
  const data = useMemo(() => mergeReports(nights.map(n => n.report)), [nights]);
  return { nights, data, isLoading, failed };
}
