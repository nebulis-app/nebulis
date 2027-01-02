/**
 * The telescope's session log on disk: readings taken while it images, kept so a night can be looked at afterwards (did the battery
 * hold, did the Wi-Fi drop when the frames stalled, how hot did it get). One session is one stretch of logging for one telescope.
 * Nothing private is stored: no Wi-Fi name, serial number or credential, only the readings below.
 */
import { randomUUID } from 'node:crypto';
import db from '../db.js';
import { heaterOnFromTelemetry, type ScopeTelemetry } from './telemetry.js';
import { deletePicture } from './scopeSessionPictures.js';

export type LogReason = 'capture' | 'plan' | 'manual';

export interface LogSample {
  at: string;
  batteryPercent: number | null;
  charging: boolean | null;
  cpuTempC: number | null;
  batteryTempC: number | null;
  signalDbm: number | null;
  freeMb: number | null;
  armClosed: boolean | null;
  tracking: boolean | null;
  raHours: number | null;
  decDeg: number | null;
  altDeg: number | null;
  azDeg: number | null;
  tiltDeg: number | null;
  focuserPos: number | null;
  filterPos: number | null;
  /** The jobs the scope reported running, joined with commas. */
  working: string | null;
  /** Frames of a Nebulis capture run, when one is running. */
  framesTaken: number | null;
  framesStacked: number | null;
  /** The dew heater switch, as the scope reports it. Null when it did not say, and for readings from before this was kept. */
  heaterOn: boolean | null;
  /** The forecast for the site in this hour (not a measurement), or null when none was cached. Metric: percent, percent, °C, km/h. */
  cloudPercent: number | null;
  humidityPercent: number | null;
  dewPointC: number | null;
  windKmh: number | null;
}

export interface LogSession {
  id: string;
  telescopeId: string;
  /** The observing night it belongs to, in the site's zone. */
  night: string;
  startedAt: string;
  endedAt: string | null;
  reason: LogReason;
  target: string | null;
  /** Where it took place, written from the first reading: the observing site Nebulis was using, or the telescope's own position. */
  latitude: number | null;
  longitude: number | null;
  siteName: string | null;
  /** The scope's last polar alignment as it stood at the first reading, and when it was made. Null when it had none. */
  polarTotalDeg: number | null;
  polarAzimuthDeg: number | null;
  polarAltitudeDeg: number | null;
  polarAt: string | null;
  /** The run's own figures, from the telescope's imaging. Null for a session logged before they were kept, or not from its imaging. */
  exposureS: number | null;
  framesStacked: number | null;
  framesDropped: number | null;
  /** The filter the wheel was on at the session's first reading, by name. Null for older sessions, or a scope that names no filter. */
  filterName: string | null;
  /** The file name of the last stacked picture, kept only when a page was showing the stack. */
  picture: string | null;
  /**
   * Sub-frames the library holds for the session's object inside its time window, and their exposure. Kept for a finished session with no
   * frame count or exposure of its own (a telescope plan). Null when the library has nothing for it, which is not the same as none being taken.
   */
  libraryFrames: number | null;
  libraryExposureS: number | null;
}

/** Star health as measured during the session. Only kept when a page was watching it; otherwise the session has none. */
export interface SessionHealthSummary {
  status: 'unknown' | 'good' | 'watch' | 'poor';
  reasons: Array<Record<string, unknown> & { code: string }>;
  frameCount: number;
  /** Medians over the measured frames: star size in pixels, stars per frame, roundness (1 is round). */
  medianFwhm: number | null;
  medianStars: number | null;
  medianElongation: number | null;
}

export interface SessionHealthPoint {
  at: string;
  fwhm: number | null;
  starCount: number;
  elongation: number | null;
}

/** The most points of the star-health series a session keeps. Longer series are thinned evenly. */
export const MAX_HEALTH_POINTS = 300;

export interface LogSessionSummary extends LogSession {
  health: SessionHealthSummary | null;
  healthFrames: SessionHealthPoint[];
  samples: number;
  durationS: number;
  startBattery: number | null;
  endBattery: number | null;
  minBattery: number | null;
  /** Every reading that reported the charger said it was plugged in, so the battery figures say nothing about how long it lasts. */
  pluggedIn: boolean;
  maxCpuTempC: number | null;
  minSignalDbm: number | null;
  minFreeMb: number | null;
}

const SAMPLE_COLUMNS = [
  'at', 'batteryPercent', 'charging', 'cpuTempC', 'batteryTempC', 'signalDbm', 'freeMb', 'armClosed', 'tracking',
  'raHours', 'decDeg', 'altDeg', 'azDeg', 'tiltDeg', 'focuserPos', 'filterPos', 'working', 'framesTaken', 'framesStacked', 'heaterOn',
  'cloudPercent', 'humidityPercent', 'dewPointC', 'windKmh',
] as const;

interface SampleRow {
  at: string;
  batteryPercent: number | null;
  charging: number | null;
  cpuTempC: number | null;
  batteryTempC: number | null;
  signalDbm: number | null;
  freeMb: number | null;
  armClosed: number | null;
  tracking: number | null;
  raHours: number | null;
  decDeg: number | null;
  altDeg: number | null;
  azDeg: number | null;
  tiltDeg: number | null;
  focuserPos: number | null;
  filterPos: number | null;
  working: string | null;
  framesTaken: number | null;
  framesStacked: number | null;
  heaterOn: number | null;
  cloudPercent: number | null;
  humidityPercent: number | null;
  dewPointC: number | null;
  windKmh: number | null;
}

const flag = (v: boolean | null): number | null => (v === null ? null : v ? 1 : 0);
const unflag = (v: number | null): boolean | null => (v === null ? null : v === 1);


/** One log row from a telemetry snapshot, plus the Nebulis capture's frame counts when it has them. */
export interface SampleWeather { cloudPercent: number | null; humidityPercent: number | null; dewPointC: number | null; windKmh: number | null }

export function sampleFrom(t: ScopeTelemetry, at: Date, frames: { taken: number | null; stacked: number | null } | null, weather: SampleWeather | null = null): LogSample {
  const volume = t.storage.volumes.find(v => v.name === t.storage.current) ?? t.storage.volumes[0];
  const wheel = t.filterWheel;
  return {
    at: at.toISOString(),
    batteryPercent: t.power.batteryPercent,
    charging: t.power.charging,
    cpuTempC: t.power.cpuTempC,
    batteryTempC: t.power.batteryTempC,
    signalDbm: t.network.signalDbm,
    freeMb: volume?.freeMb ?? null,
    armClosed: t.mount.armClosed,
    tracking: t.mount.tracking,
    raHours: t.pointing.raHours,
    decDeg: t.pointing.decDeg,
    altDeg: t.pointing.altDeg,
    azDeg: t.pointing.azDeg,
    tiltDeg: t.tilt.angleDeg,
    focuserPos: t.focusers.main?.position ?? null,
    filterPos: wheel.position,
    working: t.activity.working.length > 0 ? t.activity.working.join(',') : null,
    framesTaken: frames?.taken ?? null,
    framesStacked: frames?.stacked ?? null,
    heaterOn: heaterOnFromTelemetry(t),
    cloudPercent: weather?.cloudPercent ?? null,
    humidityPercent: weather?.humidityPercent ?? null,
    dewPointC: weather?.dewPointC ?? null,
    windKmh: weather?.windKmh ?? null,
  };
}

const insertSession = db.prepare(
  'INSERT INTO scopeLogSessions (id, telescopeId, night, startedAt, endedAt, reason, target) VALUES (?, ?, ?, ?, NULL, ?, ?)',
);
const insertSample = db.prepare(
  `INSERT OR REPLACE INTO scopeLogSamples (sessionId, ${SAMPLE_COLUMNS.join(', ')}) VALUES (?, ${SAMPLE_COLUMNS.map(() => '?').join(', ')})`,
);

export function startSession(input: { telescopeId: string; night: string; reason: LogReason; target: string | null; at: Date }): string {
  const id = randomUUID();
  insertSession.run(id, input.telescopeId, input.night, input.at.toISOString(), input.reason, input.target);
  return id;
}

export function addSample(sessionId: string, s: LogSample): void {
  insertSample.run(
    sessionId, s.at, s.batteryPercent, flag(s.charging), s.cpuTempC, s.batteryTempC, s.signalDbm, s.freeMb, flag(s.armClosed), flag(s.tracking),
    s.raHours, s.decDeg, s.altDeg, s.azDeg, s.tiltDeg, s.focuserPos, s.filterPos, s.working, s.framesTaken, s.framesStacked, flag(s.heaterOn),
    s.cloudPercent, s.humidityPercent, s.dewPointC, s.windKmh,
  );
}

/** Closes a session at its last reading. A session that never got a reading is removed, since there is nothing in it to look at. */
export function endSession(sessionId: string, fallbackEnd: Date): void {
  const last = db.prepare<[string], { at: string }>('SELECT MAX(at) AS at FROM scopeLogSamples WHERE sessionId = ?').get(sessionId);
  if (!last?.at) {
    db.prepare('DELETE FROM scopeLogEvents WHERE sessionId = ?').run(sessionId);
    db.prepare('DELETE FROM scopeLogSessions WHERE id = ?').run(sessionId);
    deletePicture(sessionId);
    return;
  }
  db.prepare('UPDATE scopeLogSessions SET endedAt = ? WHERE id = ? AND endedAt IS NULL').run(last.at ?? fallbackEnd.toISOString(), sessionId);
}

/** A session left open by a restart that was still taking readings just before it. */
export interface ResumableSession {
  id: string;
  telescopeId: string;
  reason: Exclude<LogReason, 'manual'>;
}

/**
 * Open sessions whose last reading is within `windowMs` of `now`: the logger was still recording when the server went down, so a
 * restart should not cut a night in two. One per telescope (the newest), and never a hand recording, whose switch does not survive a
 * restart and so would only run on for the grace period.
 */
export function resumableSessions(now: Date, windowMs: number): ResumableSession[] {
  const since = new Date(now.getTime() - windowMs).toISOString();
  const rows = db.prepare<[string], { id: string; telescopeId: string; reason: LogReason; startedAt: string }>(
    `SELECT s.id, s.telescopeId, s.reason, s.startedAt FROM scopeLogSessions s
      WHERE s.endedAt IS NULL AND s.reason != 'manual'
        AND (SELECT MAX(at) FROM scopeLogSamples WHERE sessionId = s.id) >= ?
      ORDER BY s.startedAt DESC`,
  ).all(since);
  const newest = new Map<string, ResumableSession>();
  for (const r of rows) if (!newest.has(r.telescopeId)) newest.set(r.telescopeId, { id: r.id, telescopeId: r.telescopeId, reason: r.reason as ResumableSession['reason'] });
  return [...newest.values()];
}

/** After a crash or restart, sessions left open end at their last reading, except the ones the recorder is about to pick back up. */
export function closeOpenSessions(now: Date, keep: ReadonlySet<string> = new Set()): number {
  const open = db.prepare<[], { id: string }>('SELECT id FROM scopeLogSessions WHERE endedAt IS NULL').all().filter(r => !keep.has(r.id));
  for (const { id } of open) endSession(id, now);
  return open.length;
}

function parseJson<T>(text: string | null, fallback: T): T {
  if (!text) return fallback;
  try { return JSON.parse(text) as T; } catch { return fallback; }
}

function summarize(stored: LogSession & { healthSummary?: string | null; healthFrames?: string | null }): LogSessionSummary {
  const { healthSummary, healthFrames, ...row } = stored;
  const agg = db.prepare<[string], {
    n: number; firstAt: string | null; lastAt: string | null; minBattery: number | null; charged: number; chargeKnown: number; maxCpu: number | null; minSignal: number | null; minFree: number | null;
  }>(
    `SELECT COUNT(*) AS n, MIN(at) AS firstAt, MAX(at) AS lastAt, MIN(batteryPercent) AS minBattery, SUM(charging = 1) AS charged, COUNT(charging) AS chargeKnown, MAX(cpuTempC) AS maxCpu,
            MIN(signalDbm) AS minSignal, MIN(freeMb) AS minFree FROM scopeLogSamples WHERE sessionId = ?`,
  ).get(row.id);
  const edge = (order: 'ASC' | 'DESC') =>
    db.prepare<[string], { batteryPercent: number | null }>(
      `SELECT batteryPercent FROM scopeLogSamples WHERE sessionId = ? AND batteryPercent IS NOT NULL ORDER BY at ${order} LIMIT 1`,
    ).get(row.id)?.batteryPercent ?? null;
  const end = row.endedAt ?? agg?.lastAt ?? row.startedAt;
  return {
    ...row,
    samples: agg?.n ?? 0,
    durationS: Math.max(0, Math.round((Date.parse(end) - Date.parse(row.startedAt)) / 1000)),
    startBattery: edge('ASC'),
    endBattery: edge('DESC'),
    minBattery: agg?.minBattery ?? null,
    pluggedIn: (agg?.chargeKnown ?? 0) > 0 && agg?.charged === agg?.chargeKnown,
    maxCpuTempC: agg?.maxCpu ?? null,
    minSignalDbm: agg?.minSignal ?? null,
    minFreeMb: agg?.minFree ?? null,
    health: parseJson<SessionHealthSummary | null>(healthSummary ?? null, null),
    healthFrames: parseJson<SessionHealthPoint[]>(healthFrames ?? null, []),
  };
}

export function listSessions(telescopeId: string, limit = 50): LogSessionSummary[] {
  const rows = db.prepare<[string, number], LogSession>(
    'SELECT * FROM scopeLogSessions WHERE telescopeId = ? ORDER BY startedAt DESC LIMIT ?',
  ).all(telescopeId, limit);
  return rows.map(summarize);
}

/** Every telescope's sessions of one observing night, oldest first. */
export function listSessionsOfNight(night: string): LogSessionSummary[] {
  return db.prepare<[string], LogSession>('SELECT * FROM scopeLogSessions WHERE night = ? ORDER BY startedAt').all(night).map(summarize);
}

export function getSession(telescopeId: string, sessionId: string): LogSessionSummary | null {
  const row = db.prepare<[string, string], LogSession>('SELECT * FROM scopeLogSessions WHERE id = ? AND telescopeId = ?').get(sessionId, telescopeId);
  return row ? summarize(row) : null;
}

export function getSamples(sessionId: string): LogSample[] {
  return db.prepare<[string], SampleRow>(`SELECT ${SAMPLE_COLUMNS.join(', ')} FROM scopeLogSamples WHERE sessionId = ? ORDER BY at`).all(sessionId).map(r => ({
    ...r,
    charging: unflag(r.charging),
    armClosed: unflag(r.armClosed),
    tracking: unflag(r.tracking),
    heaterOn: unflag(r.heaterOn),
  }));
}

/** The session as CSV: one header row, then a row per reading. Booleans are 1 and 0. */
export function sessionCsv(sessionId: string): string {
  const cell = (v: string | number | boolean | null): string => {
    if (v === null) return '';
    let text = typeof v === 'boolean' ? (v ? '1' : '0') : String(v);
    // A leading =, +, - or @ runs as a formula in Excel. The values are the telescope's, but treat them as data.
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  // What is true of the whole session rides on every row, so a sheet opened on its own still says what it is.
  const session = db.prepare<[string], LogSession>('SELECT * FROM scopeLogSessions WHERE id = ?').get(sessionId);
  const sessionColumns = ['target', 'siteName', 'latitude', 'longitude'] as const;
  const lines = [[...SAMPLE_COLUMNS, ...sessionColumns].join(',')];
  for (const sample of getSamples(sessionId)) {
    lines.push([...SAMPLE_COLUMNS.map(c => cell(sample[c])), ...sessionColumns.map(c => cell(session?.[c] ?? null))].join(','));
  }
  return `${lines.join('\n')}\n`;
}

export function deleteSession(telescopeId: string, sessionId: string): boolean {
  const found = db.prepare('SELECT 1 FROM scopeLogSessions WHERE id = ? AND telescopeId = ?').get(sessionId, telescopeId);
  if (!found) return false;
  db.prepare('DELETE FROM scopeLogSamples WHERE sessionId = ?').run(sessionId);
  db.prepare('DELETE FROM scopeLogEvents WHERE sessionId = ?').run(sessionId);
  db.prepare('DELETE FROM scopeLogSessions WHERE id = ?').run(sessionId);
  deletePicture(sessionId);
  return true;
}

/** How long finished sessions are kept: 30, 90, 180 or 365 days, or 0 for good. */
export const KEEP_DAYS_OPTIONS = [30, 90, 180, 365, 0] as const;
export type KeepDays = (typeof KEEP_DAYS_OPTIONS)[number];

export function getKeepDays(): KeepDays {
  const days = db.prepare<[], { keepDays: number }>('SELECT keepDays FROM scopeLogSettings WHERE id = 1').get()?.keepDays;
  return (KEEP_DAYS_OPTIONS as readonly number[]).includes(days ?? -1) ? (days as KeepDays) : 365;
}

export function setKeepDays(days: KeepDays): void {
  db.prepare('UPDATE scopeLogSettings SET keepDays = ? WHERE id = 1').run(days);
}

/** Drops finished sessions older than the keep setting. Keeping for good drops nothing. */
export function pruneExpired(now: Date): number {
  const days = getKeepDays();
  return days === 0 ? 0 : pruneBefore(new Date(now.getTime() - days * 86_400_000));
}

/** Records where a session took place. Only the first call counts, so a later reading cannot move it. */
export function setSessionLocation(sessionId: string, place: { latitude: number; longitude: number; siteName: string | null }): void {
  db.prepare('UPDATE scopeLogSessions SET latitude = ?, longitude = ?, siteName = ? WHERE id = ? AND latitude IS NULL AND longitude IS NULL')
    .run(place.latitude, place.longitude, place.siteName, sessionId);
}

/** Names the object a session is about once it is known. A name already stored stays. */
export function setSessionTarget(sessionId: string, target: string): void {
  db.prepare("UPDATE scopeLogSessions SET target = ? WHERE id = ? AND (target IS NULL OR TRIM(target) = '')").run(target, sessionId);
}

/** The run's own figures as they stand now. A null leaves what is stored, so a reading that missed a figure does not erase it. */
export function setSessionRun(sessionId: string, run: { exposureS: number | null; stacked: number | null; dropped: number | null }): void {
  db.prepare(`UPDATE scopeLogSessions SET exposureS = COALESCE(?, exposureS), framesStacked = COALESCE(?, framesStacked),
              framesDropped = COALESCE(?, framesDropped) WHERE id = ?`)
    .run(run.exposureS, run.stacked, run.dropped, sessionId);
}

/** Saves what the library holds for a session (see LogSession.libraryFrames). Null clears it, so a frame removed from the library stops counting. */
export function setSessionLibraryFigures(sessionId: string, figures: { frames: number | null; exposureS: number | null }): void {
  db.prepare('UPDATE scopeLogSessions SET libraryFrames = ?, libraryExposureS = ? WHERE id = ?').run(figures.frames, figures.exposureS, sessionId);
}

/** Finished sessions that have no frame count or exposure of their own and a target, newest first: the ones the library can fill in.
 *  `targets` narrows it in SQL to those target names (a scoped refresh), so a run for a few objects does not read the whole history. */
export function sessionsNeedingLibraryFigures(filter: { targets?: readonly string[] } = {}): LogSessionSummary[] {
  const base = 'SELECT * FROM scopeLogSessions WHERE endedAt IS NOT NULL AND target IS NOT NULL AND (framesStacked IS NULL OR exposureS IS NULL)';
  if (filter.targets !== undefined && filter.targets.length === 0) return [];
  const rows = filter.targets === undefined
    ? db.prepare<[], LogSession>(`${base} ORDER BY startedAt DESC`).all()
    : db.prepare(`${base} AND target IN (${filter.targets.map(() => '?').join(', ')}) ORDER BY startedAt DESC`).all(...filter.targets) as LogSession[];
  return rows.map(summarize);
}

/** The distinct targets among sessions the library could fill in, for a scoped refresh's SQL filter. */
export function distinctTargetsNeedingLibraryFigures(): string[] {
  return db.prepare<[], { target: string }>(
    'SELECT DISTINCT target FROM scopeLogSessions WHERE endedAt IS NOT NULL AND target IS NOT NULL AND (framesStacked IS NULL OR exposureS IS NULL)',
  ).all().map(row => row.target);
}

/** Thins a series evenly to at most `max` points, keeping the first and the last. Pure. */
export function thin<T>(points: T[], max = MAX_HEALTH_POINTS): T[] {
  if (points.length <= max) return points;
  const step = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => points[Math.round(i * step)]);
}

/** The star health measured so far in the session. Replaces what was stored: the latest measurement covers the whole session. */
export function setSessionHealth(sessionId: string, summary: SessionHealthSummary, frames: SessionHealthPoint[]): void {
  db.prepare('UPDATE scopeLogSessions SET healthSummary = ?, healthFrames = ? WHERE id = ?')
    .run(JSON.stringify(summary), JSON.stringify(thin(frames)), sessionId);
}

/** Records that the session has a picture, by its file name. */
export function setSessionPicture(sessionId: string, fileName: string): void {
  db.prepare('UPDATE scopeLogSessions SET picture = ? WHERE id = ?').run(fileName, sessionId);
}

/**
 * Records the filter a session's light came through. A reading taken while the scope is stacking replaces what is there; one taken
 * earlier only fills a blank, because the wheel may not have turned yet.
 */
export function setSessionFilter(sessionId: string, filterName: string, stacking = false): void {
  db.prepare(`UPDATE scopeLogSessions SET filterName = ? WHERE id = ?${stacking ? '' : ' AND filterName IS NULL'}`).run(filterName, sessionId);
}

/** Records the polar alignment the scope held when the session began. Only the first call counts. */
export function setSessionPolar(sessionId: string, polar: { totalDeg: number; azimuthDeg: number | null; altitudeDeg: number | null; at: string | null }): void {
  db.prepare('UPDATE scopeLogSessions SET polarTotalDeg = ?, polarAzimuthDeg = ?, polarAltitudeDeg = ?, polarAt = ? WHERE id = ? AND polarTotalDeg IS NULL')
    .run(polar.totalDeg, polar.azimuthDeg, polar.altitudeDeg, polar.at, sessionId);
}

export interface LogEvent {
  at: string;
  event: string;
  state: string | null;
  detail: string | null;
}

/**
 * The scope sends one pair of events per frame while it stacks. They say nothing a person needs, so they are not kept. Everything else is:
 * autofocus, plate solves, a frame that failed, the job ending.
 */
export function isRoutineEvent(e: Pick<LogEvent, 'event' | 'state' | 'detail'>): boolean {
  return e.event === 'Stack' && (e.state === 'working' || (e.state === 'frame_complete' && (e.detail === null || e.detail === 'no error')));
}

const insertEvent = db.prepare('INSERT OR IGNORE INTO scopeLogEvents (sessionId, at, event, state, detail) VALUES (?, ?, ?, ?, ?)');

/** Keeps the events worth keeping. The same event seen again on the next reading is stored once. */
export function addEvents(sessionId: string, events: LogEvent[]): void {
  for (const e of events) if (!isRoutineEvent(e)) insertEvent.run(sessionId, e.at, e.event, e.state ?? '', e.detail);
}

export function getEvents(sessionId: string): LogEvent[] {
  return db.prepare<[string], { at: string; event: string; state: string; detail: string | null }>(
    'SELECT at, event, state, detail FROM scopeLogEvents WHERE sessionId = ? ORDER BY at',
  ).all(sessionId).map(r => ({ ...r, state: r.state === '' ? null : r.state }));
}

/** Drops sessions that started before `before`, with their readings. Returns how many sessions went. */
export function pruneBefore(before: Date): number {
  const old = db.prepare<[string], { id: string }>('SELECT id FROM scopeLogSessions WHERE startedAt < ? AND endedAt IS NOT NULL').all(before.toISOString());
  const dropSamples = db.prepare('DELETE FROM scopeLogSamples WHERE sessionId = ?');
  const dropEvents = db.prepare('DELETE FROM scopeLogEvents WHERE sessionId = ?');
  const dropSession = db.prepare('DELETE FROM scopeLogSessions WHERE id = ?');
  db.transaction(() => {
    for (const { id } of old) {
      dropSamples.run(id);
      dropEvents.run(id);
      dropSession.run(id);
    }
  })();
  // Only the pictures of the sessions just removed, by their ids. Never by listing the folder.
  for (const { id } of old) deletePicture(id);
  return old.length;
}
