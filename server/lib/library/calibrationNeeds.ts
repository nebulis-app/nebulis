/**
 * What the calibration library is missing for the recent nights: the darks, flats and flat calibration to shoot,
 * each with the nights waiting for it.
 *
 * It runs the stacking export's own match (stackingExport.ts, stackingMatch.ts) over every night imported in the
 * period, so "missing" here means exactly what an export of those nights would leave out. The holes are then folded
 * into what to shoot: one dark set serves every night at the same settings, so three nights at 300 s, gain 100 and
 * −10 °C are one line, not three. Flats are folded by rig, filter and camera angle, with their nights listed, since a
 * flat holds the optical train as it was that night.
 */
import db from '../db.js';
import { isDiscTarget } from '../discTargets.js';
import { buildStackingPlan, listCalibrationCandidates, type PlanGroup } from './stackingExport.js';
import type { MatchIssue, NearestSet } from '../stackingMatch.js';
import { log } from '../logger.js';
import { localDateKey } from '../timezone.js';
import { activeSiteTimeZone } from '../siteTimeZone.js';

export type NeedKind = 'dark' | 'flat' | 'flatCalibration';

/** One night of one object waiting for a set. */
export interface NeedNight {
  objectId: string;
  objectName: string | null;
  night: string;
  /** Light frames of that night left without the set. */
  frames: number;
}

/** A calibration set to shoot, and the nights waiting for it. */
export interface CalibrationNeed {
  kind: NeedKind;
  camera: string | null;
  telescope: string | null;
  focalLengthMm: number | null;
  binning: number | null;
  /** Darks: the lights' settings. Flat calibration: the flats' exposure and gain. */
  exposureSec: number | null;
  gain: number | null;
  offset: number | null;
  /** Darks: the lights' median sensor temperature. */
  sensorTempC: number | null;
  /** Flats. */
  filter: string | null;
  cameraAngleDeg: number | null;
  nights: NeedNight[];
  /** Light frames waiting, over every night. */
  frames: number;
  /** The closest set in the library, and what keeps it out (from the first night that has one). */
  nearest?: NearestSet;
}

export interface CalibrationNeeds {
  /** First night looked at (YYYY-MM-DD), and how many days back. */
  since: string;
  days: number;
  /** Nights with sub-frames in the period. */
  nights: number;
  needs: CalibrationNeed[];
  /** Nights whose calibration is complete but has something to check (flats from another night, expired darks…). */
  warnings: (NeedNight & { codes: MatchIssue['code'][] })[];
}

/** A group of lights from a stacking plan, with the object it belongs to. */
export interface NeedInput {
  objectId: string;
  objectName: string | null;
  group: PlanGroup;
}

const DARK_CODES = new Set<MatchIssue['code']>(['no_dark', 'dark_temp_far']);
const roundTemp = (t: number | null) => (t === null ? '' : String(Math.round(t)));

/** The set a hole asks for, as a key that groups the nights one set would serve. */
function needOf(code: MatchIssue['code'], g: PlanGroup): { kind: NeedKind; key: string; need: Omit<CalibrationNeed, 'nights' | 'frames' | 'nearest'> } | null {
  const base = {
    camera: g.camera, telescope: g.telescope ?? g.mount ?? null, focalLengthMm: g.focalLengthMm ?? null, binning: g.binning,
    exposureSec: null, gain: null, offset: null, sensorTempC: null, filter: null, cameraAngleDeg: null,
  };
  if (DARK_CODES.has(code)) {
    return {
      kind: 'dark',
      key: ['dark', g.camera, g.exposureSec, g.gain, g.offset, g.binning, roundTemp(g.sensorTempC)].join('|'),
      need: { ...base, kind: 'dark', telescope: null, focalLengthMm: null, exposureSec: g.exposureSec, gain: g.gain, offset: g.offset, sensorTempC: g.sensorTempC },
    };
  }
  if (code === 'no_flat') {
    return {
      kind: 'flat',
      key: ['flat', g.camera, base.telescope, base.focalLengthMm, g.filter, g.cameraAngleDeg, g.binning].join('|'),
      need: { ...base, kind: 'flat', filter: g.filter, cameraAngleDeg: g.cameraAngleDeg },
    };
  }
  if (code === 'no_flat_calibration' && g.flat) {
    return {
      kind: 'flatCalibration',
      key: ['flatCalibration', g.camera, g.flat.exposureSec, g.flat.gain, g.flat.binning].join('|'),
      need: { ...base, kind: 'flatCalibration', telescope: null, focalLengthMm: null, exposureSec: g.flat.exposureSec, gain: g.flat.gain, binning: g.flat.binning },
    };
  }
  return null;
}

/** Folds the holes of many groups of lights into what to shoot. Pure: the tests feed it plan groups directly. */
export function summarizeNeeds(inputs: NeedInput[]): Pick<CalibrationNeeds, 'needs' | 'warnings'> {
  const needs = new Map<string, CalibrationNeed & { temps: number[] }>();
  const warnings = new Map<string, NeedNight & { codes: MatchIssue['code'][] }>();
  for (const { objectId, objectName, group: g } of inputs) {
    if (g.precalibrated) continue;
    const errors = g.issues.filter(i => i.severity === 'error');
    for (const issue of errors) {
      const found = needOf(issue.code, g);
      if (!found) continue;
      const need = needs.get(found.key) ?? { ...found.need, nights: [], frames: 0, temps: [] };
      const night = need.nights.find(n => n.objectId === objectId && n.night === g.night);
      if (night) night.frames += g.frames;
      else need.nights.push({ objectId, objectName, night: g.night, frames: g.frames });
      need.frames += g.frames;
      if (g.sensorTempC !== null) need.temps.push(g.sensorTempC);
      if (!need.nearest && issue.nearest) need.nearest = issue.nearest;
      needs.set(found.key, need);
    }
    if (errors.length > 0) continue;
    const codes = g.issues.filter(i => i.severity === 'warning').map(i => i.code);
    if (codes.length === 0) continue;
    const key = `${objectId}|${g.night}`;
    const w = warnings.get(key) ?? { objectId, objectName, night: g.night, frames: 0, codes: [] };
    w.frames += g.frames;
    for (const c of codes) if (!w.codes.includes(c)) w.codes.push(c);
    warnings.set(key, w);
  }
  const kindOrder: Record<NeedKind, number> = { dark: 0, flat: 1, flatCalibration: 2 };
  return {
    needs: [...needs.values()]
      .map(({ temps, ...n }) => ({
        ...n,
        // The darks to shoot: the middle of the nights' temperatures, which each sit within the tolerance of.
        ...(n.kind === 'dark' && temps.length > 0 ? { sensorTempC: Math.round(temps.sort((a, b) => a - b)[temps.length >> 1]) } : {}),
        nights: n.nights.sort((a, b) => b.night.localeCompare(a.night)),
      }))
      .sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind] || b.frames - a.frames),
    warnings: [...warnings.values()].sort((a, b) => b.night.localeCompare(a.night)),
  };
}

/** The night `days` before today, in the site's zone (a night is named by its local evening). */
function daysAgo(days: number, now: Date): string {
  return localDateKey(new Date(now.getTime() - days * 86_400_000), activeSiteTimeZone());
}

const CACHE_MS = 60_000;
/** One answer per period asked for, each kept a minute; a request for a period being worked out shares that work. */
const cache = new Map<number, { at: number; value: Promise<CalibrationNeeds> }>();
/** The scan in progress: one at a time, since each reads every object's sub-frame headers. */
let scanning: Promise<unknown> = Promise.resolve();

/** Every night with sub-frames since `days` ago, matched as an export would, folded into what to shoot. Cached a
 *  minute per period: the Calibrations page asks on every visit and when its period changes, and each night's
 *  frames are read to match them. Scans never run side by side; a second period waits for the first. */
export function calibrationNeeds(days: number, now = new Date()): Promise<CalibrationNeeds> {
  const hit = cache.get(days);
  if (hit && now.getTime() - hit.at < CACHE_MS) return hit.value;
  for (const [d, e] of cache) if (now.getTime() - e.at >= CACHE_MS) cache.delete(d);
  const value = scanning.then(() => computeNeeds(days, now));
  scanning = value.catch(() => undefined);
  cache.set(days, { at: now.getTime(), value });
  value.catch(() => { if (cache.get(days)?.value === value) cache.delete(days); });
  return value;
}

export function _resetCalibrationNeedsForTests(): void {
  cache.clear();
}

async function computeNeeds(days: number, now: Date): Promise<CalibrationNeeds> {
  const since = daysAgo(days, now);
  const rows = db.prepare<[string], { objectId: string; date: string; objectName: string | null }>(`
    SELECT s.objectId, s.date, o.objectName
    FROM librarySessions s JOIN libraryObjects o ON o.objectId = s.objectId
    WHERE o.deleted = 0 AND s.date >= ? AND COALESCE(o.objectType, '') != 'Star Trails'
      AND NOT EXISTS (SELECT 1 FROM libraryDeletedSessions d WHERE d.objectId = s.objectId AND d.date = s.date)
    ORDER BY s.objectId, s.date
  `).all(since);
  const byObject = new Map<string, { name: string | null; nights: string[] }>();
  // The Sun, the Moon and the planets are not calibrated with darks and flats here (see NightsList). Star Trails, left
  // out by the query, are never stacked, so there is nothing to calibrate.
  for (const r of rows) {
    if (isDiscTarget(r.objectId)) continue;
    const o = byObject.get(r.objectId) ?? { name: r.objectName, nights: [] };
    o.nights.push(r.date);
    byObject.set(r.objectId, o);
  }

  const candidates = await listCalibrationCandidates();
  const inputs: NeedInput[] = [];
  const nightsWithSubs = new Set<string>();
  for (const [objectId, o] of byObject) {
    try {
      const { plan } = await buildStackingPlan(objectId, o.nights, { candidates });
      for (const group of plan.groups) {
        inputs.push({ objectId, objectName: o.name, group });
        nightsWithSubs.add(`${objectId}|${group.night}`);
      }
    } catch (err) {
      // One object that cannot be read leaves the others' list intact.
      log.warn({ objectId, err: err instanceof Error ? err.message : String(err) }, '[calibration-needs] could not match an object');
    }
  }
  return { since, days, nights: nightsWithSubs.size, ...summarizeNeeds(inputs) };
}
