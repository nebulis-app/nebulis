/**
 * How long the telescope's storage will last, in minutes of imaging, so the page can say "35 min left" instead of "0.7 GB" and refuse to
 * start a run that cannot finish. A run that fills the storage stops saving frames without telling anyone (History shows "Telescope
 * storage full"), so this is the number that matters.
 *
 * The rate comes from the telescope's own past sessions when there are enough (how far free space fell over a stretch of imaging, from
 * the session log's readings), and from the size of one frame otherwise. The telescope stops saving below `NO_SPACE_MB`, so the minutes
 * count from there and not from zero.
 */
import db from '../db.js';

/** Under this much free space the telescope stops saving frames. Matches the readiness gauge's fail line. */
export const NO_SPACE_MB = 1024;

/** A Seestar S50 Pro light frame is about this size (a 2160 x 3840 FITS of 16-bit samples, measured on one: 16.6 MB). */
const FRAME_MB = 16.6;
/** The stacks the telescope writes besides the frames, as a share on top of them. */
const STACK_SHARE = 1.15;
/** A session shorter than this says too little about the rate. */
const MIN_SESSION_MINUTES = 8;
const MAX_SESSIONS = 8;
/** Two sessions at the asked exposure are enough to prefer them over all of them. */
const MIN_SAME_EXPOSURE = 2;

export interface StorageForecast {
  /** Free space on the volume the telescope saves to, in MB, or null when it did not say. */
  freeMb: number | null;
  /** Megabytes written per minute of imaging, or null when free space is unknown. */
  mbPerMinute: number | null;
  /** Minutes of imaging left before the telescope stops saving, or null when unknown. 0 when already at the floor. */
  minutesLeft: number | null;
  /** Where the rate came from: the telescope's past sessions, or the size of one frame. */
  basis: 'history' | 'estimate';
  /** How many past sessions the rate is from (0 for an estimate). */
  sessions: number;
}

export interface SessionStorageUse { minutes: number; declineMb: number; exposureS: number | null }

/** MB per minute for one frame every `exposureS` seconds, plus the stacks. 10 s is the Seestar's usual exposure. */
export function estimateMbPerMinute(exposureS: number | null): number {
  const seconds = exposureS !== null && exposureS > 0 ? exposureS : 10;
  return FRAME_MB * (60 / seconds) * STACK_SHARE;
}

/** The median rate of the sessions that say something, preferring those at the same exposure. Null when none qualify. */
export function rateFromSessions(uses: SessionStorageUse[], exposureS: number | null): { mbPerMinute: number; sessions: number } | null {
  const good = uses.filter(u => u.minutes >= MIN_SESSION_MINUTES && u.declineMb > 0);
  if (good.length === 0) return null;
  const same = exposureS === null ? [] : good.filter(u => u.exposureS === exposureS);
  const pool = same.length >= MIN_SAME_EXPOSURE ? same : good;
  const rates = pool.map(u => u.declineMb / u.minutes).sort((a, b) => a - b);
  const middle = Math.floor(rates.length / 2);
  const median = rates.length % 2 === 1 ? rates[middle] : (rates[middle - 1] + rates[middle]) / 2;
  return { mbPerMinute: median, sessions: rates.length };
}

export function forecastStorage(freeMb: number | null, history: { mbPerMinute: number; sessions: number } | null, exposureS: number | null): StorageForecast {
  const mbPerMinute = history?.mbPerMinute ?? estimateMbPerMinute(exposureS);
  if (freeMb === null) return { freeMb: null, mbPerMinute: null, minutesLeft: null, basis: history ? 'history' : 'estimate', sessions: history?.sessions ?? 0 };
  const usable = Math.max(0, freeMb - NO_SPACE_MB);
  return {
    freeMb,
    mbPerMinute,
    minutesLeft: Math.floor(usable / mbPerMinute),
    basis: history ? 'history' : 'estimate',
    sessions: history?.sessions ?? 0,
  };
}

interface SessionRow { startedAt: string; endedAt: string | null; exposureS: number | null; firstFree: number | null; lastFree: number | null }

/** How far free space fell over each of the telescope's last finished imaging sessions. */
export function recentStorageUse(telescopeId: string): SessionStorageUse[] {
  const rows = db.prepare<[string, number], SessionRow>(
    `SELECT s.startedAt, s.endedAt, s.exposureS,
            (SELECT freeMb FROM scopeLogSamples p WHERE p.sessionId = s.id AND p.freeMb IS NOT NULL ORDER BY p.at ASC LIMIT 1) AS firstFree,
            (SELECT freeMb FROM scopeLogSamples p WHERE p.sessionId = s.id AND p.freeMb IS NOT NULL ORDER BY p.at DESC LIMIT 1) AS lastFree
       FROM scopeLogSessions s
      WHERE s.telescopeId = ? AND s.endedAt IS NOT NULL AND s.exposureS IS NOT NULL AND COALESCE(s.framesStacked, 0) > 0
      ORDER BY s.startedAt DESC LIMIT ?`,
  ).all(telescopeId, MAX_SESSIONS);
  const uses: SessionStorageUse[] = [];
  for (const r of rows) {
    if (r.endedAt === null || r.firstFree === null || r.lastFree === null) continue;
    const minutes = (Date.parse(r.endedAt) - Date.parse(r.startedAt)) / 60_000;
    if (!Number.isFinite(minutes)) continue;
    uses.push({ minutes, declineMb: r.firstFree - r.lastFree, exposureS: r.exposureS });
  }
  return uses;
}

export function storageForecastFor(telescopeId: string, freeMb: number | null, exposureS: number | null): StorageForecast {
  return forecastStorage(freeMb, rateFromSessions(recentStorageUse(telescopeId), exposureS), exposureS);
}
