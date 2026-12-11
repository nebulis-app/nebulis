/**
 * What a night's calibration looks like, read from the stacking export's plan: for darks, flats and what calibrates
 * the flats (bias or flat darks), whether every group of lights that night has a usable set. Pure, so the nights
 * list and its tests read the same rules.
 */
import type { StackingIssue, StackingPlanGroup } from './api/library';

export type CalibrationKind = 'dark' | 'flat' | 'bias';

/** `ok`: a set for every group. `warn`: a set, with something to check (an older dark, flats of another night or
 *  angle). `missing`: a group has none. `none`: nothing is needed (no flats to calibrate, or lights already
 *  calibrated). */
export type CalibrationStatus = 'ok' | 'warn' | 'missing' | 'none';

const RANK: Record<CalibrationStatus, number> = { none: 0, ok: 1, warn: 2, missing: 3 };

/** Which kind an issue is about; null for one about the group as a whole. Bias and flat darks both calibrate the
 *  flats, so they share one kind. */
export const ISSUE_KIND: Record<StackingIssue['code'], CalibrationKind | null> = {
  no_dark: 'dark',
  dark_temp_far: 'dark',
  dark_expired: 'dark',
  dark_unknown_settings: 'dark',
  no_flat: 'flat',
  flat_other_night: 'flat',
  flat_other_angle: 'flat',
  no_flat_calibration: 'bias',
  bias_expired: 'bias',
  unknown_settings: null,
};

export const CALIBRATION_KINDS: CalibrationKind[] = ['dark', 'flat', 'bias'];

/** One group's status for one kind. */
export function groupStatus(g: StackingPlanGroup, kind: CalibrationKind): CalibrationStatus {
  if (g.precalibrated) return 'none';
  const issues = g.issues.filter(i => ISSUE_KIND[i.code] === kind);
  if (issues.some(i => i.severity === 'error')) return 'missing';
  const has = kind === 'dark' ? !!g.dark : kind === 'flat' ? !!g.flat : !!(g.bias || g.flatDark);
  // Without flats there is nothing for bias or flat darks to calibrate.
  if (kind === 'bias' && !g.flat) return 'none';
  if (!has) return 'missing';
  return issues.length > 0 ? 'warn' : 'ok';
}

/** A night's status for one kind: its worst group's. */
export function nightStatus(groups: StackingPlanGroup[], kind: CalibrationKind): CalibrationStatus {
  return groups.reduce<CalibrationStatus>((worst, g) => {
    const s = groupStatus(g, kind);
    return RANK[s] > RANK[worst] ? s : worst;
  }, 'none');
}

/** A bundle's row on the Calibrations page, which its `?bundle=` parameter names to open it on. */
export function calibrationRowKey(scope: string | null, folderName: string, key: string): string {
  return `${scope ?? 'unscoped'}:${folderName}:${key}`;
}

/** Where a night's chip leads on the Calibrations page: the set its lights get, or, with none, the section of that
 *  type. Bias stands for bias and flat darks: the flat darks' section when those are what is used. */
export function calibrationHref(groups: StackingPlanGroup[], kind: CalibrationKind): string {
  const picks = groups.flatMap(g => {
    const pick = kind === 'dark' ? g.dark : kind === 'flat' ? g.flat : (g.flatDark ?? g.bias);
    return pick ? [pick] : [];
  });
  const pick = picks[0];
  const params = new URLSearchParams();
  params.set('type', pick?.type ?? kind);
  if (pick) params.set('bundle', calibrationRowKey(pick.scope, pick.folderName, pick.key));
  return `/calibrations?${params.toString()}`;
}
