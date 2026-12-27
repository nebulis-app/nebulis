/**
 * The rules one night's frame review runs on: what needs a decision, the filters that select a
 * subset, the counts the header shows, and the order rows are listed in.
 *
 * Pure functions only. Every screen that lists frames (the night page and the object page) reads
 * its counts and its ordering from here, so "flagged", "to decide" and "kept" mean one thing in
 * both places. Before this module they were defined twice, once per list implementation, and the
 * two definitions disagreed: see 2026-11-21-subframe-review-plan.md §1.5 D1.
 */
import type { FrameAnalysisRow, FrameFlag, NightQueueFrame } from '../api/frameAnalysis';

/** What the queue rules read of a frame: its grade and flags, and the person's decision. A full row and the night
 *  list's slim frame both have it. */
type Judged = Pick<NightQueueFrame, 'verdict' | 'review' | 'telescopeRejected'>;

/** Which rows the list shows. `flagged` and `bad` are properties of a frame; `toDecide` is work. */
export type FrameFilter = 'toDecide' | 'bad' | 'flagged' | 'kept' | 'notRejected' | 'rejected' | 'all';

export const FRAME_FILTERS: FrameFilter[] = ['toDecide', 'bad', 'flagged', 'kept', 'notRejected', 'rejected', 'all'];

export type SortKey =
  | 'time' | 'angle' | 'score' | 'flags' | 'stars' | 'fwhm' | 'round' | 'noise' | 'snr' | 'target' | 'sky' | 'file';

export const SORT_KEYS: SortKey[] = ['time', 'score', 'stars', 'fwhm', 'round', 'noise', 'snr', 'target', 'sky', 'flags', 'file'];

/** A frame carries a finding: the analyzer flagged it, or it graded bad. */
export const isFlagged = (r: Judged): boolean =>
  r.verdict !== null && (r.verdict.grade === 'bad' || r.verdict.flags.length > 0);

/**
 * A frame that is out of the stack without its grade being asked: the person rejected it, or the telescope would not
 * stack it and the person has not kept it.
 */
export const isRejected = (r: Judged): boolean =>
  r.review === 'reject' || (r.review === null && r.telescopeRejected === true);

/**
 * The queue: a frame that carries a finding and has no decision yet. The telescope's own refusal is a decision. Unmeasured frames are not in
 * it, because nothing has been found in them yet; the header says "checking" until the night is
 * measured rather than calling them decided.
 */
export const needsDecision = (r: Judged): boolean => isFlagged(r) && r.review === null && !isRejected(r);

const byFilter: Record<FrameFilter, (r: FrameAnalysisRow) => boolean> = {
  toDecide: needsDecision,
  bad: r => r.verdict?.grade === 'bad',
  flagged: isFlagged,
  kept: r => r.review === 'keep',
  // Everything but a Reject: the kept frames and those nobody decided on (nebulis-app/nebulis#156).
  notRejected: r => !isRejected(r),
  rejected: isRejected,
  all: () => true,
};

export function filterRows(rows: FrameAnalysisRow[], filter: FrameFilter): FrameAnalysisRow[] {
  return rows.filter(byFilter[filter]);
}

/** The count shown beside each filter, so the menu is also the summary. */
export function countByFilter(rows: FrameAnalysisRow[]): Record<FrameFilter, number> {
  const counts = { toDecide: 0, bad: 0, flagged: 0, kept: 0, notRejected: 0, rejected: 0, all: rows.length };
  for (const r of rows) {
    if (needsDecision(r)) counts.toDecide++;
    if (r.verdict?.grade === 'bad') counts.bad++;
    if (isFlagged(r)) counts.flagged++;
    if (r.review === 'keep') counts.kept++;
    if (isRejected(r)) counts.rejected++;
    else counts.notRejected++;
  }
  return counts;
}

export interface FrameReviewSummary {
  total: number;
  /** Frames carrying a stored measurement. */
  measured: number;
  bad: number;
  flagged: number;
  toDecide: number;
  kept: number;
  rejected: number;
  /** Kept plus rejected: a decision exists, whatever it is. */
  decided: number;
  /** Frames carrying a bad grade or any flag, as paths, for the bulk selection shortcuts. */
  flaggedPaths: string[];
  badPaths: string[];
  flagPaths: Record<FrameFlag, string[]>;
}

const EMPTY_FLAG_PATHS = (): Record<FrameFlag, string[]> => ({
  clouds: [], faint: [], trails: [], soft: [], streak: [], spots: [], noStars: [], noisy: [], blocked: [],
});

export function summaryOf(rows: FrameAnalysisRow[]): FrameReviewSummary {
  const flaggedPaths: string[] = [];
  const badPaths: string[] = [];
  const flagPaths = EMPTY_FLAG_PATHS();
  let measured = 0;
  let bad = 0;
  let toDecide = 0;
  let kept = 0;
  let rejected = 0;

  for (const r of rows) {
    // A decision counts whether or not the frame was measured: the person can mark an unreadable
    // frame from the viewer, and the Kept and Rejected filters already select it that way.
    if (r.review === 'keep') kept++;
    else if (isRejected(r)) rejected++;
    if (r.metrics !== null) measured++;
    if (r.verdict === null) continue;
    if (r.verdict.grade === 'bad') {
      bad++;
      badPaths.push(r.path);
    }
    if (isFlagged(r)) {
      flaggedPaths.push(r.path);
      if (needsDecision(r)) toDecide++;
    }
    for (const flag of r.verdict.flags) flagPaths[flag].push(r.path);
  }

  return {
    total: rows.length,
    measured,
    bad,
    flagged: flaggedPaths.length,
    toDecide,
    kept,
    rejected,
    decided: kept + rejected,
    flaggedPaths,
    badPaths,
    flagPaths,
  };
}

/** The telescope's `yyyymmdd-hhmmss` stamp as a wall-clock time, or null when the name carries none. */
export function captureTime(stamp: string | null): Date | null {
  if (!stamp) return null;
  const m = /(\d{4})(\d{2})(\d{2})[-_T]?(\d{2})(\d{2})(\d{2})/.exec(stamp);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
  return Number.isNaN(d.getTime()) ? null : d;
}

const GRADE_RANK = { bad: 0, fair: 1, good: 2 } as const;

/**
 * Frames not measured yet sort last, whichever way the column runs. "Flags" ranks by how much is
 * wrong: worse grade first, then more flags.
 */
export function orderRows(
  rows: FrameAnalysisRow[],
  opts: { sortKey: SortKey; ascending: boolean },
): FrameAnalysisRow[] {
  const { sortKey, ascending } = opts;

  const value = (r: FrameAnalysisRow): number | null => {
    switch (sortKey) {
      case 'time': return captureTime(r.timestamp)?.getTime() ?? null;
      case 'angle': return r.cameraAngleDeg ?? null;
      case 'score': return r.verdict?.score ?? null;
      case 'flags': return r.verdict ? GRADE_RANK[r.verdict.grade] * 10 - r.verdict.flags.length : null;
      case 'stars': return r.metrics?.starCount ?? null;
      case 'fwhm': return r.metrics?.fwhm ?? null;
      case 'round': return r.metrics?.elongation ?? null;
      case 'noise': return r.metrics?.noise ?? null;
      case 'snr': return r.metrics?.peakSNR ?? null;
      case 'target': return r.metrics?.target?.snr ?? null;
      case 'sky': return r.metrics?.background ?? null;
      case 'file': return null;
    }
  };

  return [...rows].sort((a, b) => {
    if (sortKey === 'file') {
      const order = a.name.localeCompare(b.name, undefined, { numeric: true });
      return ascending ? order : -order;
    }
    const x = value(a), y = value(b);
    if (x !== null && y !== null) {
      if (x === y) return a.name.localeCompare(b.name, undefined, { numeric: true });
      return ascending ? x - y : y - x;
    }
    if (x !== null) return -1;
    if (y !== null) return 1;
    return a.name.localeCompare(b.name, undefined, { numeric: true });
  });
}

/**
 * The biggest pause between two frames, only when it is plainly longer than the usual spacing and
 * at least five minutes: a few seconds between frames is not a finding.
 */
export function longestGap(rows: FrameAnalysisRow[]): { seconds: number; at: Date } | null {
  const times = rows.flatMap(r => { const d = captureTime(r.timestamp); return d ? [d.getTime()] : []; }).sort((a, b) => a - b);
  if (times.length <= 3) return null;
  const gaps = times.slice(1).map((t, i) => ({ seconds: (t - times[i]) / 1000, at: times[i] }));
  const biggest = gaps.reduce((a, b) => (b.seconds > a.seconds ? b : a));
  const sorted = gaps.map(g => g.seconds).sort((a, b) => a - b);
  const typical = sorted.length % 2 === 1
    ? sorted[(sorted.length - 1) / 2]
    : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  return biggest.seconds >= 300 && biggest.seconds > typical * 3 ? { seconds: biggest.seconds, at: new Date(biggest.at) } : null;
}

/**
 * How many leading characters every file name shares, backed up to a separator so a number is never
 * cut in half. A night's frames all start `Light_mosaic_NGC…_30s_…`; only the tail tells them apart.
 */
export function sharedPrefixLength(names: string[]): number {
  if (names.length < 2) return 0;
  let prefix = names[0];
  for (const name of names.slice(1)) {
    let i = 0;
    while (i < prefix.length && i < name.length && prefix[i] === name[i]) i++;
    prefix = prefix.slice(0, i);
    if (prefix === '') return 0;
  }
  while (prefix.length > 0 && !'_- '.includes(prefix[prefix.length - 1])) prefix = prefix.slice(0, -1);
  const shortest = Math.min(...names.map(n => n.length));
  return shortest - prefix.length >= 4 ? prefix.length : 0;
}

const MINUTE_MS = 60_000;
/** Spacings a time axis can use, so its labels fall on round clock times. */
const TICK_STEPS_MS = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360].map(m => m * MINUTE_MS);
/** Labels this close to either end would run into the first and last time, so they are left out. */
const TICK_END_MARGIN = 0.07;

/**
 * Round clock times between two instants, for labeling a timeline: about six of them, on the whole
 * minute or hour (in the viewer's own time zone), and none too near the ends.
 */
export function timelineTicks(first: number, last: number): Array<{ at: number; fraction: number }> {
  const span = last - first;
  if (!(span >= 3 * MINUTE_MS)) return [];
  const step = TICK_STEPS_MS.find(s => s >= span / 7) ?? TICK_STEPS_MS[TICK_STEPS_MS.length - 1];
  // Aligned to local midnight, so a half-hour time zone still lands on :00 and :30.
  const offset = -new Date(first).getTimezoneOffset() * MINUTE_MS;
  const ticks: Array<{ at: number; fraction: number }> = [];
  for (let at = Math.ceil((first + offset) / step) * step - offset; at < last; at += step) {
    const fraction = (at - first) / span;
    if (fraction > TICK_END_MARGIN && fraction < 1 - TICK_END_MARGIN) ticks.push({ at, fraction });
  }
  return ticks;
}

/** Where one night stands, as the object page's index says it. */
export interface NightQueue {
  /** False for the Sun, Moon and planets, which have nothing to measure or decide. */
  graded: boolean;
  total: number;
  measured: number;
  /** Frames carrying a finding with no decision yet. */
  toDecide: number;
  /** Of those, the ones graded Bad: the part of the queue that is rarely a judgment call. */
  badToDecide: string[];
  /** Every frame measured, or known unreadable: the counts can be stated. */
  complete: boolean;
  /** The server's worker still has frames of this night to measure. */
  measuring: boolean;
  /** Some frames were measured but not all. */
  partlyMeasured: boolean;
}

/**
 * The queue for one night from its report. The index shows one of these per row, and sums them for
 * the object, so the row, the header and the review list cannot disagree.
 */
export function queueOf(report: {
  total: number;
  measured: number;
  pending: number;
  failures?: Record<string, string>;
  graded?: boolean;
  frames: Array<Judged & { path: string }>;
}): NightQueue {
  // A report from an older server carries no failures map; treat it as none rather than throw.
  const unreadable = Object.keys(report.failures ?? {}).length;
  const toDecide = report.frames.filter(needsDecision).length;
  const graded = report.graded !== false;
  return {
    graded,
    total: report.total,
    measured: report.measured,
    toDecide,
    badToDecide: report.frames.filter(r => needsDecision(r) && r.verdict?.grade === 'bad').map(r => r.path),
    complete: !graded || report.measured + unreadable >= report.total,
    measuring: report.pending > 0,
    partlyMeasured: report.measured > 0 && report.measured + unreadable < report.total,
  };
}

/**
 * A click on a frame's box, as the selection after it. A plain click (or Ctrl / Cmd + click) adds or removes that
 * frame alone. Shift + click sets every frame from the last one clicked (`anchor`) to this one, in the order the list
 * shows them, to the state the clicked frame takes: ticked when it was not, unticked when it was. Without an anchor
 * still on screen, Shift + click is a plain click.
 */
export function clickSelection(
  selection: ReadonlySet<string>, shown: readonly string[], anchor: string | null, path: string, shift: boolean,
): Set<string> {
  const next = new Set(selection);
  const on = !selection.has(path);
  const from = shift && anchor !== null ? shown.indexOf(anchor) : -1;
  const to = shown.indexOf(path);
  if (from < 0 || to < 0) {
    if (on) next.add(path); else next.delete(path);
    return next;
  }
  for (let i = Math.min(from, to); i <= Math.max(from, to); i++) {
    if (on) next.add(shown[i]); else next.delete(shown[i]);
  }
  return next;
}
