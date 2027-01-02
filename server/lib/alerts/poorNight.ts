/**
 * "Poor night": once a night's frames have been measured, its share of frames kept or its median frame score came out well below the same
 * object's other nights. How far below is each destination's choice (`AlertDetails.poorNightPoints`), so, like the dew warning, every
 * channel and phone is decided and sent to on its own.
 *
 * Measuring happens in several places (the background pass after an import, the nightly sweep, a night's frame list opened on the object
 * page), so instead of a hook in each, this follows the measurements themselves: every few minutes it reads the frames measured since it
 * last looked, and judges each night they belong to once it has settled (every frame measured, or nothing new for a while). The verdicts
 * and the kept share are the frame analysis report's own (`buildSessionReport`), the ones the object page shows.
 *
 * Only frames imported in the last week count: when a new analyzer version re-measures the whole library, old nights are not news.
 */
import path from 'path';
import db from '../db.js';
import { sendToChannel, sendToDevice, type DeliveryResult } from './delivery.js';
import { getAlertState, listAlertChannels, listAlertDevices, setAlertState } from './store.js';
import type { AlertEvent } from './types.js';
import { FRAME_METRICS_VERSION, median } from '../frameAnalysis/measure.js';
import { buildSessionReport } from '../frameAnalysis/service.js';
import { getLibraryFilesForObject, sessionDateForRow } from '../library/libraryFiles.js';
import { getLibraryObjectNames } from '../library/objects.js';
import { FITS_EXTENSIONS } from '../telescopeFiles.js';
import { log } from '../logger.js';

/** Fewer measured frames than this say little about a night, on either side of the comparison. */
export const POOR_NIGHT_MIN_FRAMES = 20;
/** A usual needs at least this many other nights; one other night is just another night. */
export const POOR_NIGHT_MIN_OTHER_NIGHTS = 2;
/** The other nights compared with, newest first: enough for a stable median, few enough to read quickly. */
const MAX_OTHER_NIGHTS = 30;
/** A night still being measured is judged once this long has passed without a new measurement. */
const SETTLE_MS = 2 * 3600_000;
/** And dropped (not judged, or not retried) after this long. */
const GIVE_UP_MS = 24 * 3600_000;
const IMPORTED_WITHIN_MS = 7 * 24 * 3600_000;
const RETRY_MS = 15 * 60_000;
const BATCH = 5000;
/** Poor nights remembered per destination; far more than a destination is sent in a week. */
const MAX_SENT = 200;

const WATERMARK_KEY = 'night.poor.watermark';
const PENDING_KEY = 'night.poor.pending';
const sentKey = (id: string) => `night.poor.sent.${id}`;
const nightKey = (objectId: string, night: string) => `${objectId}|${night}`;

export interface NightQuality {
  frames: number;
  keptPercent: number;
  score: number;
}

/** The parts of a night's frame analysis report this reads. */
export interface NightReport {
  graded: boolean;
  measured: number;
  total: number;
  frames: ReadonlyArray<{ kept: boolean; verdict: { score: number } | null }>;
}

/** A night's kept share and median score over its measured frames; null when it was not graded or is too small to say. */
export function nightQuality(report: NightReport): NightQuality | null {
  if (!report.graded) return null;
  const measured = report.frames.filter(f => f.verdict !== null);
  if (measured.length < POOR_NIGHT_MIN_FRAMES) return null;
  const kept = measured.filter(f => f.kept).length;
  return {
    frames: measured.length,
    keptPercent: Math.round((kept / measured.length) * 100),
    score: Math.round(median(measured.map(f => f.verdict!.score)) ?? 0),
  };
}

/** What the object's other nights usually give: the median of each figure, so one exceptional night does not set the bar. */
export function usualQuality(others: readonly NightQuality[]): { keptPercent: number; score: number; nights: number } | null {
  if (others.length < POOR_NIGHT_MIN_OTHER_NIGHTS) return null;
  return {
    keptPercent: Math.round(median(others.map(o => o.keptPercent)) ?? 0),
    score: Math.round(median(others.map(o => o.score)) ?? 0),
    nights: others.length,
  };
}

/** Poor when either figure is at least `points` below the usual. Both are on a 0-100 scale, so one margin serves both. */
export function isPoorNight(night: NightQuality, usual: { keptPercent: number; score: number }, points: number): boolean {
  return night.keptPercent <= usual.keptPercent - points || night.score <= usual.score - points;
}

/** Where the check reads from; tests swap them for fixed data. */
export interface PoorNightSources {
  /** Nights with frames measured after `since` that were imported after `importedSince`, with the latest measurement among them. */
  measuredSince: (since: string, importedSince: string) => { nights: { objectId: string; night: string; measuredAt: string }[]; through: string | null };
  /** The newest measurement in the library, where a newly enabled alert starts from. */
  latestMeasurement: () => string | null;
  report: (objectId: string, night: string) => NightReport;
  /** The object's nights with raw frames. */
  nights: (objectId: string) => string[];
  name: (objectId: string) => string;
}

// Which of these count is decided on the rows, not in the query: the look has to move past the others too, or a library
// measured again by a new analyzer version would be read from the same point every time.
const measuredStmt = db.prepare<[string, number], {
  objectId: string; fileName: string; captureDate: string | null; captureTime: string | null; sessionDateOverride: string | null; measuredAt: string;
  version: number; importedAt: string; role: string; missingSince: string | null;
} | { objectId: null; measuredAt: string }>(
  `SELECT m.measuredAt, m.version, f.objectId, f.fileName, f.captureDate, f.captureTime, f.sessionDateOverride, f.importedAt, f.role, f.missingSince
   FROM frameMetrics m INDEXED BY idx_frameMetrics_measuredAt LEFT JOIN libraryFiles f ON f.relPath = m.relPath
   WHERE m.measuredAt > ? ORDER BY m.measuredAt LIMIT ?`,
);
const latestStmt = db.prepare<[], { at: string | null }>('SELECT MAX(measuredAt) AS at FROM frameMetrics');

export const libraryPoorNightSources: PoorNightSources = {
  measuredSince(since, importedSince) {
    const rows = measuredStmt.all(since, BATCH);
    const latest = new Map<string, { objectId: string; night: string; measuredAt: string }>();
    for (const row of rows) {
      if (row.objectId === null || row.version !== FRAME_METRICS_VERSION || row.role !== 'sub' || row.missingSince || row.importedAt <= importedSince) continue;
      const night = sessionDateForRow(row);
      if (!night) continue;
      latest.set(nightKey(row.objectId, night), { objectId: row.objectId, night, measuredAt: row.measuredAt });
    }
    return { nights: [...latest.values()], through: rows.at(-1)?.measuredAt ?? null };
  },
  latestMeasurement: () => latestStmt.get()?.at ?? null,
  report: (objectId, night) => buildSessionReport([objectId], night),
  nights(objectId) {
    const dates = new Set<string>();
    for (const row of getLibraryFilesForObject(objectId)) {
      if (row.role !== 'sub' || !FITS_EXTENSIONS.has(path.extname(row.fileName).toLowerCase())) continue;
      const night = sessionDateForRow(row);
      if (night) dates.add(night);
    }
    return [...dates].sort().reverse();
  },
  name: objectId => getLibraryObjectNames().find(o => o.objectId === objectId)?.objectName?.trim() || objectId,
};

interface Destination {
  id: string;
  points: number;
  send: (event: AlertEvent) => Promise<DeliveryResult>;
}

/** A destination that just failed is left alone for a while, so a down receiver is not hit every tick. */
const retryAfter = new Map<string, number>();

/** Judges every settled night measured since the last look and tells each destination about the ones poor by its margin. Returns how many alerts went out. */
export async function runPoorNightCheck(now: Date, sources: PoorNightSources = libraryPoorNightSources): Promise<number> {
  const destinations: Destination[] = [
    ...listAlertChannels().filter(c => c.enabled && c.events.includes('night.poor'))
      .map(c => ({ id: c.id, points: c.details.poorNightPoints, send: (e: AlertEvent) => sendToChannel(c, e) })),
    ...listAlertDevices().filter(d => d.enabled && d.events.includes('night.poor'))
      .map(d => ({ id: d.id, points: d.details.poorNightPoints, send: (e: AlertEvent) => sendToDevice(d, e) })),
  ];
  // Nobody listening: forget where it was, so turning the alert on later starts from then and not from every night measured meanwhile.
  if (destinations.length === 0) {
    if (getAlertState<string>(WATERMARK_KEY) !== null) {
      setAlertState(WATERMARK_KEY, null);
      setAlertState(PENDING_KEY, null);
    }
    return 0;
  }
  const watermark = getAlertState<string>(WATERMARK_KEY);
  if (!watermark) {
    setAlertState(WATERMARK_KEY, sources.latestMeasurement() ?? now.toISOString());
    return 0;
  }

  const pending = getAlertState<Record<string, string>>(PENDING_KEY) ?? {};
  const fresh = sources.measuredSince(watermark, new Date(now.getTime() - IMPORTED_WITHIN_MS).toISOString());
  for (const n of fresh.nights) {
    const key = nightKey(n.objectId, n.night);
    if (!pending[key] || pending[key] < n.measuredAt) pending[key] = n.measuredAt;
  }
  if (fresh.through) setAlertState(WATERMARK_KEY, fresh.through);

  let sent = 0;
  for (const [key, lastMeasured] of Object.entries(pending)) {
    const quiet = now.getTime() - Date.parse(lastMeasured);
    if (!(quiet < GIVE_UP_MS)) { delete pending[key]; continue; }
    const cut = key.lastIndexOf('|');
    const objectId = key.slice(0, cut);
    const night = key.slice(cut + 1);
    const report = sources.report(objectId, night);
    if (report.measured < report.total && quiet < SETTLE_MS) continue;

    const quality = nightQuality(report);
    const usual = quality
      ? usualQuality(sources.nights(objectId).filter(d => d !== night).slice(0, MAX_OTHER_NIGHTS)
        .flatMap(d => nightQuality(sources.report(objectId, d)) ?? []))
      : null;
    if (!quality || !usual) { delete pending[key]; continue; }

    const event: AlertEvent = {
      type: 'night.poor',
      occurredAt: now.toISOString(),
      data: {
        objectId, objectName: sources.name(objectId), night, frames: quality.frames, keptPercent: quality.keptPercent, score: quality.score,
        usualKeptPercent: usual.keptPercent, usualScore: usual.score, otherNights: usual.nights,
      },
    };
    let waiting = false;
    for (const d of destinations) {
      if (!isPoorNight(quality, usual, d.points)) continue;
      const already = getAlertState<string[]>(sentKey(d.id)) ?? [];
      if (already.includes(key)) continue;
      if ((retryAfter.get(d.id) ?? 0) > now.getTime()) { waiting = true; continue; }
      const outcome = await d.send(event);
      if (outcome.ok) {
        setAlertState(sentKey(d.id), [...already, key].slice(-MAX_SENT));
        retryAfter.delete(d.id);
        sent++;
      } else {
        retryAfter.set(d.id, now.getTime() + RETRY_MS);
        waiting = true;
      }
    }
    // Kept only while a destination still has to be told; it is dropped after GIVE_UP_MS either way.
    if (!waiting) delete pending[key];
  }
  setAlertState(PENDING_KEY, pending);
  return sent;
}

let interval: ReturnType<typeof setInterval> | null = null;
let running = false;

async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    await runPoorNightCheck(new Date());
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '[alerts] poor night check failed');
  } finally {
    running = false;
  }
}

export function startPoorNightScheduler(): void {
  stopPoorNightScheduler();
  interval = setInterval(() => { void tick(); }, 5 * 60_000);
  interval.unref();
}

export function stopPoorNightScheduler(): void {
  if (interval) clearInterval(interval);
  interval = null;
}

/** Tests drive the check directly. */
export function _resetPoorNightForTests(): void {
  retryAfter.clear();
}
