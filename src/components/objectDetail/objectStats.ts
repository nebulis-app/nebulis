/**
 * What a whole object's imaging record adds up to.
 *
 * The object page used to show only "N observations", so the numbers people
 * actually track for a target (how much integration is on it, how many frames,
 * how long it has been running) lived nowhere: you had to open each night in
 * turn and add them up yourself. These roll the same per-night figures the
 * observation page shows into a lifetime total.
 *
 * Integration and frame counts are null when the server could not tell them.
 * Null means unknown and must never render as 0.
 */
import { formatDuration, type CaptureMetric } from '../../lib/captureMetrics';
import type { Session } from '../../types';
import { formatRelativeDuration, formatDate, formatNumber } from '../../lib/formatLocale';

/** The subset of react-i18next's `t` these plain (non-hook) functions need. */
type TFunc = (key: string, opts?: Record<string, unknown>) => string;

export interface ObjectTotals {
  /** Sessions, counting a variant's night separately from the base object's. */
  observations: number;
  /** Distinct calendar nights, which is smaller than `observations` when a
   *  variant was shot on the same night as its base. */
  nights: number;
  /** Nights on record that have no picture. They are listed but not counted in `nights`. */
  withoutPicture: number;
  firstNight: string | null;
  lastNight: string | null;
  /** Summed from the nights that count. Null when no night has a known time. */
  integrationSec: number | null;
  framesStacked: number | null;
  /** Always available: counted from the files on disk. */
  subFrames: number;
  processed: number;
  stacked: number;
}

export function summarizeObject(allSessions: readonly Session[]): ObjectTotals {
  // A night with no picture left is not counted, here as on the Nights tab. (An older server sends no flag.)
  const sessions = allSessions.filter(s => s.hasPicture !== false);
  const nights = new Set<string>();
  let firstNight: string | null = null;
  let lastNight: string | null = null;
  let subFrames = 0;
  let processed = 0;
  let stacked = 0;

  for (const s of sessions) {
    if (s.date && s.date !== 'unknown') {
      nights.add(s.date);
      // `YYYY-MM-DD` compares lexicographically in date order.
      if (firstNight === null || s.date < firstNight) firstNight = s.date;
      if (lastNight === null || s.date > lastNight) lastNight = s.date;
    }
    subFrames += s.subFrameCount ?? 0;
    processed += s.processedCount ?? 0;
    stacked += s.stackedCount ?? 0;
  }

  // Each session carries its night's figures from the server's night record. A variant shot beside the base has its
  // own, so both are added.
  const addKnown = (total: number | null, value: number | null | undefined) =>
    value == null ? total : (total ?? 0) + value;
  const integrationSec = sessions.reduce<number | null>((n, s) => addKnown(n, s.integrationSec), null);
  const framesStacked = sessions.reduce<number | null>((n, s) => addKnown(n, s.framesStacked), null);
  const withoutPicture = new Set(allSessions
    .filter(s => s.hasPicture === false && s.date && s.date !== 'unknown' && !nights.has(s.date))
    .map(s => s.date)).size;

  return {
    observations: sessions.length,
    nights: nights.size,
    withoutPicture,
    firstNight,
    lastNight,
    integrationSec,
    framesStacked,
    subFrames,
    processed,
    stacked,
  };
}

/** Integration as every other place on the object page writes it (`formatDuration`), so the banner, the Integration
 *  card and a night's heading never disagree by a rounding. */
export function formatIntegration(seconds: number): string {
  return formatDuration(seconds);
}

/** `YYYY-MM-DD` as "Mar 2024". Built locally so it never shifts a night. */
export function monthYear(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  if (!y || !m || !d) return date;
  return formatDate(new Date(y, m - 1, d), { month: 'short', year: 'numeric' });
}

/** How long ago a night was, in the fewest words that stay true. */
export function nightsAgo(date: string, t: TFunc): string {
  const [y, m, d] = date.split('-').map(Number);
  if (!y || !m || !d) return date;
  const then = new Date(y, m - 1, d);
  const today = new Date();
  const days = Math.round(
    (new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() - then.getTime())
    / 86_400_000,
  );
  // 'Tonight'/'Yesterday'/'Last week' are short domain phrases (matches
  // LibraryHero's identical lastNight.* keys) rather than pure relative
  // dates, so they get their own literal keys. The numeric buckets route
  // through Intl.RelativeTimeFormat so pluralization is correct in every locale.
  if (days <= 0) return t('libraryHero.lastNight.tonight');
  if (days === 1) return t('libraryHero.lastNight.yesterday');
  if (days < 7) return formatRelativeDuration(days, 'day');
  if (days < 14) return t('libraryHero.lastNight.lastWeek');
  if (days < 60) return formatRelativeDuration(Math.round(days / 7), 'week');
  if (days < 365) return formatRelativeDuration(Math.round(days / 30), 'month');
  const years = days / 365;
  return years < 1.5 ? t('objectDetail.captureStats.aYearAgo') : formatRelativeDuration(Math.round(years), 'year');
}

/**
 * The hero's rail. Same component and shape the observation page uses for one
 * night, so a night's numbers and a target's lifetime numbers are set
 * identically and can be read the same way.
 *
 * Capped at five cells: past that the rail wraps to two rows on a laptop and
 * stops reading as a rule under the picture.
 */
export function buildObjectMetrics(totals: Omit<ObjectTotals, 'processed'> & { /** Null while it is not known yet. */ processed: number | null }, t: TFunc, { integration = true } = {}): CaptureMetric[] {
  const metrics: CaptureMetric[] = [];

  // Nights, not observations: a variant shot beside its base on one night used to count twice and read as a
  // different number from the Nights tab. The hint names the nights left out for having no picture, else the
  // observation count when that differs.
  metrics.push({
    key: 'nights',
    value: String(totals.nights),
    label: t('objectDetail.captureStats.nights', { count: totals.nights }),
    showHint: totals.withoutPicture > 0,
    hint: totals.withoutPicture > 0
      ? t('objectDetail.captureStats.withoutPictureHint', { count: totals.withoutPicture })
      : totals.nights !== totals.observations ? t('objectDetail.captureStats.observationsHint', { count: totals.observations }) : undefined,
  });

  // Integration is the number an imager tracks on a target, so it has a cell even when nothing recorded it: an
  // honest "not measured" says why it is missing, where leaving the cell out just looked like an oversight.
  if (integration) metrics.push({
    key: 'integration',
    value: totals.integrationSec != null ? formatIntegration(totals.integrationSec) : t('objectDetail.captureStats.notMeasured'),
    label: t('objectDetail.captureStats.integration'),
    hint: totals.integrationSec != null ? undefined : t('objectDetail.captureStats.notMeasuredHint'),
  });

  // Frames the stacks are built from, else the raw sub-frames on disk. Both say how much light there is.
  if (totals.framesStacked != null && totals.framesStacked > 0) {
    metrics.push({
      key: 'frames',
      value: formatNumber(totals.framesStacked),
      label: t('objectDetail.captureStats.frames'),
      hint: totals.subFrames > 0 ? t('objectDetail.captureStats.subFramesHint', { count: totals.subFrames }) : undefined,
    });
  } else if (totals.subFrames > 0) {
    metrics.push({
      key: 'subs',
      value: formatNumber(totals.subFrames),
      label: t('objectDetail.captureStats.subFrames'),
    });
  }

  if (totals.processed !== null) {
    metrics.push({
      key: 'processed',
      value: formatNumber(totals.processed),
      label: t('objectDetail.captureStats.processed'),
      hint: totals.processed === 0 && totals.stacked > 0 ? t('objectDetail.captureStats.stacksToProcess', { count: totals.stacked }) : undefined,
    });
  }

  return metrics.slice(0, 5);
}
