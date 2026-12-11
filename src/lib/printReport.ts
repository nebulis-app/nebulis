/**
 * What the printed reports say, computed from the same answers the pages read. Pure, so a report and its tests agree.
 */
import type { IntegrationBreakdown, StackingPlanGroup } from './api/library';
import { formatClock } from './formatLocale';
import type { NightQueueReport } from './api/frameAnalysis';

/** A night's frames as a report counts them: kept (the person's call, else not graded bad), rejected, and still to look at. */
export interface NightQualityCounts {
  total: number;
  measured: number;
  kept: number;
  rejected: number;
  bad: number;
}

export function nightQuality(report: Pick<NightQueueReport, 'total' | 'measured' | 'frames'>): NightQualityCounts {
  let kept = 0;
  let bad = 0;
  for (const f of report.frames) {
    const isBad = f.verdict?.grade === 'bad';
    if (isBad) bad++;
    if (f.review === 'keep' || (f.review === null && !isBad)) kept++;
  }
  // Frames the report holds no row for (not listed yet) are kept until judged, like everywhere else.
  kept += Math.max(0, report.total - report.frames.length);
  return { total: report.total, measured: report.measured, kept, rejected: report.total - kept, bad };
}

/** One night's integration per filter, from the object's breakdown. */
export function nightIntegration(breakdown: IntegrationBreakdown | undefined, date: string): { filter: string | null; frames: number; exposureSec: number }[] {
  if (!breakdown) return [];
  return breakdown.filters.flatMap(f => {
    const n = f.nights.find(x => x.date === date);
    return n && n.frames > 0 ? [{ filter: f.filter, frames: n.frames, exposureSec: n.exposureSec }] : [];
  });
}

export type CalibrationState = 'ok' | 'warn' | 'missing' | 'none';
export type CalibrationRow = 'dark' | 'flat' | 'bias';

const ISSUE_ROW: Record<string, CalibrationRow | null> = {
  no_dark: 'dark', dark_temp_far: 'dark', dark_expired: 'dark', dark_unknown_settings: 'dark',
  no_flat: 'flat', flat_other_night: 'flat', flat_other_angle: 'flat',
  no_flat_calibration: 'bias', bias_expired: 'bias',
  unknown_settings: null,
};

/** One group's state for darks, flats, and what calibrates the flats (bias or flat darks), as the stacking export sees it. */
export function calibrationState(g: StackingPlanGroup, row: CalibrationRow): CalibrationState {
  if (g.precalibrated) return 'none';
  const issues = g.issues.filter(i => ISSUE_ROW[i.code] === row);
  if (issues.some(i => i.severity === 'error')) return 'missing';
  if (row === 'bias' && !g.flat) return 'none';
  const has = row === 'dark' ? !!g.dark : row === 'flat' ? !!g.flat : !!(g.bias || g.flatDark);
  if (!has) return 'missing';
  return issues.length > 0 ? 'warn' : 'ok';
}

const RANK: Record<CalibrationState, number> = { none: 0, ok: 1, warn: 2, missing: 3 };

/** A night's state for one row: its worst group's. */
export function worstCalibration(groups: StackingPlanGroup[], row: CalibrationRow): CalibrationState {
  return groups.reduce<CalibrationState>((w, g) => {
    const s = calibrationState(g, row);
    return RANK[s] > RANK[w] ? s : w;
  }, 'none');
}

/** The issues of a group that concern one row, or the group as a whole (row null). */
export function issuesOf(g: StackingPlanGroup, row: CalibrationRow | null) {
  return g.issues.filter(i => (ISSUE_ROW[i.code] ?? null) === row);
}

/** A session's start or end as a time of day: the telescope's own `YYYYMMDD-HHMMSS` wall clock, shown as written, or an
 *  ISO timestamp. Null when there is none, or it cannot be read. */
export function sessionClock(stamp: string | null): string | null {
  if (!stamp) return null;
  const m = stamp.match(/^\d{8}-(\d{2})(\d{2})/);
  const d = m ? new Date(2000, 0, 1, Number(m[1]), Number(m[2])) : new Date(stamp);
  return Number.isNaN(d.getTime()) ? null : formatClock(d);
}
