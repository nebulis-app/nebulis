/**
 * The good hours an object already has, per telescope. `measured` is from the sub-frames that are here, each judged at
 * the moment it was taken; `estimated` is time known only from stacks or the telescope's record, placed as well as the
 * files allow. Worked out in the background (a stage of runPostImport) and stored; a request only reads what is stored.
 */
import db from '../db.js';
import { getById, type DsoEntry } from '../dsoCatalog.js';
import { getNightWindow } from '../astroCalc.js';
import { windowPrefsKey, windowPrefsOf } from '../imagingWindow.js';
import { bandForFilterName, bandForObjectType } from '../filterBands.js';
import type { FovDeg } from '../explore/fit.js';
import { objectNights, recordedBeyondSubs, subFrameTimes } from '../library/nightRecord.js';
import { sessionLocation } from '../library/sessionLocation.js';
import { headerAndReviewNumbers, readAllStored, rowsFingerprint, store } from '../library/storedTotals.js';
import { lookupTimeZoneForCoordinates } from '../observerTimezone.js';
import { parseLocalNoon, resolvePlannerDarkWindow } from '../plannerNight.js';
import { zonedDateTimeToUtc } from '../timezone.js';
import { SAME_PATCH_GROUPS } from './constants.js';
import { buildNightGrid, rateAt, skyClassOf, STEP_MS } from './goodHours.js';
import type { HaveHours } from './types.js';

interface TelescopeHours extends HaveHours { telescopeId: string | null }

const linkedMissingStmt = db.prepare<[string], { one: number }>(
  'SELECT 1 AS one FROM libraryFiles WHERE objectId = ? AND missingSince IS NOT NULL AND sourceId IS NOT NULL LIMIT 1',
);
const objectsStmt = db.prepare<[], { objectId: string; catalogId: string | null }>('SELECT objectId, catalogId FROM libraryObjects');
const objectStmt = db.prepare<[string], { objectId: string; catalogId: string | null }>('SELECT objectId, catalogId FROM libraryObjects WHERE objectId = ?');

const pause = () => new Promise<void>(resolve => setImmediate(resolve));

function isHoursList(value: unknown): value is TelescopeHours[] {
  return Array.isArray(value) && value.every((h: Partial<TelescopeHours> | null) => typeof h?.measured === 'number' && typeof h.estimated === 'number');
}

const storedFor = (objectId: string): TelescopeHours[] | null => {
  const value = readAllStored('goodHours', objectId).get(objectId)?.value;
  return isHoursList(value) ? value : null;
};

/** The instant of a local capture date and time (HHMMSS), or null when either is unusable. */
function instant(date: string | null, time: string | null, zone: string | null): Date | null {
  if (!date || !time || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{6}/.test(time)) return null;
  return zonedDateTimeToUtc(date, { hour: Number(time.slice(0, 2)), minute: Number(time.slice(2, 4)), second: Number(time.slice(4, 6)) }, zone);
}

/** One night's site, and what an hour of it was worth to the object on average while it was up. */
function nightAt(objectId: string, night: string, entry: DsoEntry) {
  const { lat, lon, site } = sessionLocation(objectId, night);
  if (lat === null || lon === null) return null;
  const zone = site.timezone || lookupTimeZoneForCoordinates(lat, lon);
  const place = { lat, lon, bortle: site.bortleClass };
  const dark = night === 'unknown' ? null : resolvePlannerDarkWindow(getNightWindow(parseLocalNoon(night, zone), lat, lon, windowPrefsOf(site)));
  return {
    place, zone, dark,
    average(narrowband: boolean): number {
      if (!dark) return 0;
      const up = buildNightGrid(place, dark.start, dark.end).samples.map(s => rateAt(place, entry, new Date(s.t), narrowband)).filter(r => r > 0);
      return up.length === 0 ? 0 : up.reduce((a, r) => a + r, 0) / up.length;
    },
  };
}

async function workOut(objectId: string, entry: DsoEntry): Promise<TelescopeHours[]> {
  const nights = new Map<string, ReturnType<typeof nightAt>>();
  const nightOf = (night: string) => {
    if (!nights.has(night)) nights.set(night, nightAt(objectId, night, entry));
    return nights.get(night)!;
  };
  const averages = new Map<string, number>();
  const averageOf = (night: string, narrowband: boolean): number => {
    const key = `${night}|${narrowband}`;
    if (!averages.has(key)) averages.set(key, nightOf(night)?.average(narrowband) ?? 0);
    return averages.get(key)!;
  };
  const glows = skyClassOf(entry.type) === 'glow';
  const isNarrowband = (filter: string | null) => glows && (bandForFilterName(filter) ?? bandForObjectType(entry.type)) === 'narrowband';

  const out = new Map<string | null, TelescopeHours>();
  const add = (telescopeId: string | null, kind: keyof HaveHours, hours: number) => {
    const h = out.get(telescopeId) ?? { telescopeId, measured: 0, estimated: 0 };
    h[kind] += hours;
    out.set(telescopeId, h);
  };

  let done = 0;
  for (const sub of await subFrameTimes(objectId)) {
    if (++done % 500 === 0) await pause();
    if (!sub.exposureSec) continue;
    const at = nightOf(sub.night);
    if (!at) continue;
    const start = instant(sub.captureDate, sub.captureTime, at.zone);
    const narrowband = isNarrowband(sub.rawFilter);
    const rate = start ? rateAt(at.place, entry, new Date(start.getTime() + sub.exposureSec * 500), narrowband) : averageOf(sub.night, narrowband);
    add(sub.telescopeId, 'measured', rate * sub.exposureSec / 3600);
  }

  for (const { night, telescopeId, filter, seconds, savedAt } of await recordedBeyondSubs(objectId)) {
    const at = nightOf(night);
    if (!at) continue;
    const narrowband = isNarrowband(filter);
    const end = savedAt && instant(savedAt.date, savedAt.time, at.zone);
    const start = end && end.getTime() - seconds * 1000;
    let rate = 0;
    // A stack is saved as the imaging ends. One that holds more than its night was put together from several.
    if (start && at.dark && start >= at.dark.start.getTime() - 3_600_000) {
      const steps = Math.max(1, Math.ceil(seconds * 1000 / STEP_MS));
      for (let i = 0; i < steps; i++) rate += rateAt(at.place, entry, new Date(start + (i + 0.5) * seconds * 1000 / steps), narrowband) / steps;
    } else rate = averageOf(night, narrowband);
    add(telescopeId, 'estimated', rate * seconds / 3600);
  }
  return [...out.values()];
}

/** Brings the stored hours of these objects (default: all) up to date. An object whose files did not change is skipped. */
export async function refreshGoodHours(objectIds?: Iterable<string>): Promise<{ objects: number; changed: number }> {
  const rows = objectIds ? [...objectIds].flatMap(id => objectStmt.get(id) ?? []) : objectsStmt.all();
  let changed = 0;
  for (const { objectId, catalogId } of rows) {
    await pause();
    const entry = getById(catalogId ?? objectId);
    if (!entry) continue;
    const nights = await objectNights(objectId);
    const places = nights.map(n => {
      const { lat, lon, site } = sessionLocation(objectId, n.night);
      return [n.night, lat, lon, site.timezone, site.bortleClass, windowPrefsKey(windowPrefsOf(site))];
    });
    const fingerprint = rowsFingerprint(objectId, 'goodHours', nights, places, headerAndReviewNumbers(objectId)[0], [entry.ra, entry.dec, entry.type]);
    if (readAllStored('goodHours', objectId).get(objectId)?.fingerprint === fingerprint) continue;
    const now = await workOut(objectId, entry);
    // A linked drive that is unplugged takes no hours away: what it held was shot.
    const before = linkedMissingStmt.get(objectId) ? storedFor(objectId) ?? [] : [];
    for (const old of before) {
      const same = now.find(h => h.telescopeId === old.telescopeId);
      if (!same) now.push(old);
      else { same.measured = Math.max(same.measured, old.measured); same.estimated = Math.max(same.estimated, old.estimated); }
    }
    store(objectId, 'goodHours', fingerprint, now);
    changed++;
  }
  return { objects: rows.length, changed };
}

const PATCHES = new Map(SAME_PATCH_GROUPS.flatMap(group => group.map(id => [id, group.filter(other => other !== id)] as const)));
export const samePatchIds = (id: string): readonly string[] => PATCHES.get(id) ?? [];

/** Whether a frame of `field` centered on `center` shows at least 80% of the object each way. */
export function frameCovers(center: DsoEntry, object: DsoEntry, field: FovDeg | null): boolean {
  const long = (object.majorAxisArcmin ?? 0) / 60;
  if (!field || long <= 0) return false;
  const short = (object.minorAxisArcmin ?? object.majorAxisArcmin!) / 60;
  const dx = Math.abs(center.ra - object.ra) * 15 * Math.cos(object.dec * Math.PI / 180);
  const dy = Math.abs(center.dec - object.dec);
  const overlap = (off: number, frame: number, size: number) => Math.max(0, Math.min(frame / 2, off + size / 2) - Math.max(-frame / 2, off - size / 2));
  const holds = (w: number, h: number) => overlap(dx, w, long) >= 0.8 * long && overlap(dy, h, short) >= 0.8 * short;
  // Neither the frame's angle nor the object's is known, so it is enough that one way fits.
  return holds(field.widthDeg, field.heightDeg) || holds(field.heightDeg, field.widthDeg);
}

export interface HaveIndex {
  /** Hours for one catalog object with one telescope. Files that name no telescope count for any. */
  of(entry: DsoEntry): HaveHours;
  /** False while an object of the library has not been counted yet. */
  complete: boolean;
}

/** Every object's stored hours, for ranking a list. */
export function haveHoursIndex(telescopeId: string | null, field: FovDeg | null): HaveIndex {
  const stored = readAllStored('goodHours');
  const byCatalog = new Map<string, HaveHours>();
  let complete = true;
  for (const { objectId, catalogId } of objectsStmt.all()) {
    const value = stored.get(objectId)?.value;
    if (!isHoursList(value)) {
      if (getById(catalogId ?? objectId)) complete = false;
      continue;
    }
    const own = value.filter(h => h.telescopeId === null || telescopeId === null || h.telescopeId === telescopeId);
    const id = getById(catalogId ?? objectId)?.id;
    if (!id || own.length === 0) continue;
    const sum = byCatalog.get(id) ?? { measured: 0, estimated: 0 };
    for (const h of own) { sum.measured += h.measured; sum.estimated += h.estimated; }
    byCatalog.set(id, sum);
  }
  return {
    complete,
    of(entry) {
      const sum = { ...(byCatalog.get(entry.id) ?? { measured: 0, estimated: 0 }) };
      for (const otherId of samePatchIds(entry.id)) {
        const other = byCatalog.get(otherId);
        const center = other && getById(otherId);
        if (!center || !frameCovers(center, entry, field)) continue;
        sum.measured += other.measured;
        sum.estimated += other.estimated;
      }
      return sum;
    },
  };
}
