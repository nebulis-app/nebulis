/**
 * "Calibration missing": at the evening check, the calibration sets tonight's planned targets will need but the library
 * does not have, so they can be shot before (or after) the night instead of being found missing at stacking time.
 *
 * Tonight's lights do not exist yet, so the settings come from the last night each planned target was imaged: the same
 * camera, gain, offset, exposure, temperature, filter, optical train and camera angle are the best guess of what tonight
 * will be. Those lights are matched exactly as the stacking export matches them (`buildStackingPlan`), and the holes are
 * folded into sets to shoot by `summarizeNeeds`, as on the Calibrations page's "What's missing". A target planned with a
 * filter is matched for that filter only. A target never imaged has no settings to go by and is left out.
 *
 * Sent once per night, at the clear-night alert's check time, and only when something is missing.
 */
import db from '../db.js';
import { dispatchAlert } from './delivery.js';
import { isClearNightCheckDue } from './clearNight.js';
import { getAlertConfig, getAlertState, hasAlertListener, setAlertState } from './store.js';
import type { CalibrationMissingSet } from './types.js';
import { getInRange } from '../plannedSessions.js';
import { buildStackingPlan, filterNormalizer, type PlanGroup } from '../library/stackingExport.js';
import { summarizeNeeds, type NeedInput } from '../library/calibrationNeeds.js';
import { getActiveSite } from '../observingSites.js';
import { siteTimeZone } from '../siteTimeZone.js';
import { addDaysToDateKey, localDateKey, zonedDateTimeToUtc } from '../timezone.js';
import { log } from '../logger.js';

const NIGHT_KEY = 'calibration.missing.lastNight';

/** A target on tonight's plan. */
export interface PlannedTarget {
  objectId: string;
  objectName: string;
  /** The filter planned for it, or null for whatever the rig shoots. */
  filter: string | null;
}

export interface CalibrationMissingSources {
  /** Targets planned between two instants (ISO). */
  planned(from: string, to: string): PlannedTarget[];
  /** The last night (YYYY-MM-DD) the object was imaged, or null. */
  lastNight(objectId: string): string | null;
  /** The stacking plan's groups of lights for one night of one object. */
  groups(objectId: string, night: string): Promise<PlanGroup[]>;
  /** A filter name as the stacking plan names it (built-in and user aliases), so a block planned with "Ha" finds
   *  lights whose header says "H-alpha". */
  normalizeFilter(raw: string | null): string | null;
}

/** Filters compared as the match compares them (stackingMatch `normFilter`): trimmed, any case. */
const filterKey = (f: string | null) => (f ?? '').trim().toLowerCase();

/**
 * The sets tonight's targets would miss, worked out from each target's last imaged night. Each target is looked at once,
 * with every filter planned for it (a target planned without a filter takes all of its last night's filters).
 */
export async function missingCalibrationFor(targets: readonly PlannedTarget[], sources: CalibrationMissingSources): Promise<CalibrationMissingSet[]> {
  const byObject = new Map<string, { name: string; filters: Set<string> | null }>();
  for (const t of targets) {
    // The plan's filter is what the person picked in the Planner; the lights' is what the FITS header says, run
    // through the filter aliases. Both go through the same aliases before they are compared.
    const filter = t.filter ? filterKey(sources.normalizeFilter(t.filter)) || null : null;
    const seen = byObject.get(t.objectId);
    if (!seen) byObject.set(t.objectId, { name: t.objectName, filters: filter ? new Set([filter]) : null });
    else if (seen.filters && filter) seen.filters.add(filter);
    else seen.filters = null;
  }
  const inputs: NeedInput[] = [];
  for (const [objectId, { name, filters }] of byObject) {
    const night = sources.lastNight(objectId);
    if (!night) continue;
    for (const group of await sources.groups(objectId, night)) {
      if (filters && (group.filter === null || !filters.has(filterKey(group.filter)))) continue;
      inputs.push({ objectId, objectName: name, group });
    }
  }
  return summarizeNeeds(inputs).needs.map(n => ({
    kind: n.kind,
    camera: n.camera,
    telescope: n.telescope,
    binning: n.binning,
    exposureSec: n.exposureSec,
    gain: n.gain,
    offset: n.offset,
    sensorTempC: n.sensorTempC,
    filter: n.filter,
    cameraAngleDeg: n.cameraAngleDeg,
    objects: [...new Set(n.nights.map(x => x.objectName ?? x.objectId))],
  }));
}

const librarySources: CalibrationMissingSources = {
  planned: (from, to) => getInRange(from, to).map(s => ({ objectId: s.objectId, objectName: s.objectName, filter: s.filter ?? null })),
  lastNight: objectId => db.prepare<[string], { night: string | null }>(`
    SELECT MAX(s.date) AS night FROM librarySessions s
    WHERE s.objectId = ?
      AND NOT EXISTS (SELECT 1 FROM libraryDeletedSessions d WHERE d.objectId = s.objectId AND d.date = s.date)
  `).get(objectId)?.night ?? null,
  groups: async (objectId, night) => (await buildStackingPlan(objectId, [night])).plan.groups,
  normalizeFilter: raw => filterNormalizer()(raw),
};

/** After a check that failed, the next try waits this long, so a library that cannot be read is not matched every
 *  minute through the evening. In memory only: a restart tries again straight away. */
const RETRY_AFTER_FAILURE_MS = 15 * 60_000;
let retryAt = 0;

export function _resetCalibrationMissingForTests(): void {
  retryAt = 0;
}

/** Runs tonight's check when it is due. Returns how many alerts went out (0 or 1). */
export async function runCalibrationMissingAlert(now: Date, sources: CalibrationMissingSources = librarySources): Promise<number> {
  if (!hasAlertListener('calibration.missing')) return 0;
  const site = getActiveSite();
  const timeZone = siteTimeZone(site);
  if (!isClearNightCheckDue(now, getAlertConfig().clearNight.checkTime, timeZone, getAlertState<string>(NIGHT_KEY))) return 0;
  if (now.getTime() < retryAt) return 0;
  const night = localDateKey(now, timeZone);
  // Tonight runs until tomorrow's noon, as a night is named by its evening.
  const until = zonedDateTimeToUtc(addDaysToDateKey(night, 1), { hour: 12, minute: 0 }, timeZone).toISOString();
  let sent = 0;
  try {
    const targets = sources.planned(now.toISOString(), until);
    const sets = targets.length === 0 ? [] : await missingCalibrationFor(targets, sources);
    if (sets.length > 0) {
      await dispatchAlert({ type: 'calibration.missing', occurredAt: now.toISOString(), data: { siteName: site.name, night, timeZone, sets } });
      sent = 1;
    }
  } catch (err) {
    // Not counted as checked: a library that could not be read is tried again tonight. (A channel that fails does not
    // throw here: dispatchAlert settles every channel on its own.)
    retryAt = now.getTime() + RETRY_AFTER_FAILURE_MS;
    throw err;
  }
  // Counted as checked only once the look is done and anything found has gone out: one alert a night.
  setAlertState(NIGHT_KEY, night);
  return sent;
}

let interval: ReturnType<typeof setInterval> | null = null;
let running = false;

async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    await runCalibrationMissingAlert(new Date());
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '[alerts] calibration check failed');
  } finally {
    running = false;
  }
}

export function startCalibrationMissingScheduler(): void {
  stopCalibrationMissingScheduler();
  // Every minute, so the notice goes out at the evening check time.
  interval = setInterval(() => { void tick(); }, 60_000);
  interval.unref();
}

export function stopCalibrationMissingScheduler(): void {
  if (interval) clearInterval(interval);
  interval = null;
}
