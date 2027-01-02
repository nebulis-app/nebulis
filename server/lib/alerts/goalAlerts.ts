/**
 * Integration goal alerts:
 *   - `goal.reached`: an object's integration for a filter has caught up with the goal set on it ("NGC 891: 10 h D1 reached");
 *   - `goal.close`: at the evening check, the goals whose time left fits in the clear hours forecast while the object
 *     is up tonight.
 *
 * Progress is the library's own (`getIntegrationProgressForGoalObjects`, what the goal chips and the planner's `favorGoals` read), so an
 * alert never disagrees with the object page. Hours up tonight are worked out as the Explore page does (`visibilityWindow`, inside the
 * site's imaging window); a clear hour is the clear-night alert's (`isClearHour`).
 *
 * Reaching a goal is noticed by comparing each check with the one before, not by watching imports: the integration also moves when a linked
 * folder is rescanned, a filter alias is edited or the sub-frame headers are read later, and comparing catches all of them the same way.
 * The comparison is stored, so a restart does not forget what was already announced.
 */
import { dispatchAlert } from './delivery.js';
import { darkWindow, isClearHour, isClearNightCheckDue } from './clearNight.js';
import type { ForecastHour } from '../forecastCache.js';
import { forecastHours } from '../forecastHours.js';
import { visibilityWindow } from '../astroCalc.js';
import { getAlertConfig, getAlertState, hasAlertListener, setAlertState } from './store.js';
import type { GoalFilterProgress, GoalReachedAlertData, GoalWithinReach } from './types.js';
import { getIntegrationProgressForGoalObjects, telescopeSecLeft, type ObjectIntegrationProgress } from '../library/integration.js';
import { getLibraryObjectNames } from '../library/objects.js';
import { getActiveSite, type ObservingSite } from '../observingSites.js';
import { siteTimeZone } from '../siteTimeZone.js';
import { windowPrefsOf } from '../imagingWindow.js';
import { getById } from '../dsoCatalog.js';
import { localDateKey } from '../timezone.js';
import { log } from '../logger.js';

const SNAPSHOT_KEY = 'goal.progress';
const CLOSE_NIGHT_KEY = 'goal.close.lastNight';
const CLOSE_ANNOUNCED_KEY = 'goal.close.announced';
/** Working out every goal's progress stats the object's files, so the reached check runs every ten minutes, not every minute. */
const REACHED_EVERY_MS = 10 * 60_000;
/** Enough for every goal of a large library; the oldest announcements drop off first. */
const MAX_ANNOUNCED = 500;

/** Per goal, keyed `objectId|filter`: the goal it was compared at, whether it was reached, and whether that was announced. */
export type GoalSnapshot = Record<string, { goalSec: number; reached: boolean; announced: boolean }>;

const goalKey = (objectId: string, filter: string | null) => `${objectId}|${filter ?? ''}`;

export interface ReachedGoals {
  snapshot: GoalSnapshot;
  reached: Omit<GoalReachedAlertData, 'objectName'>[];
}

/**
 * Which goals were reached since the last check. Only a goal seen unreached before, at the same goal, is announced: with no earlier check
 * (the alert was just turned on) nothing is, and a goal set on an object that already has the time is no news. Once announced it stays
 * announced while the goal is the same, so integration wobbling around the goal (headers read later, an alias edited back and forth) does
 * not send it twice. Raising the goal arms it again.
 */
export function decideGoalsReached(previous: GoalSnapshot | null, progress: readonly ObjectIntegrationProgress[]): ReachedGoals {
  const snapshot: GoalSnapshot = {};
  const reached: ReachedGoals['reached'] = [];
  for (const object of progress) {
    const filters: GoalFilterProgress[] = [];
    for (const f of object.filters) {
      const key = goalKey(object.objectId, f.filter);
      const before = previous?.[key];
      const same = before !== undefined && before.goalSec === f.goalSec;
      const isReached = f.remainingSec === 0;
      const announce = isReached && same && !before.reached && !before.announced;
      snapshot[key] = { goalSec: f.goalSec, reached: isReached, announced: announce || (same && before.announced) };
      if (announce) filters.push({ filter: f.filter, goalSec: f.goalSec, exposureSec: f.exposureSec });
    }
    if (filters.length > 0) reached.push({ objectId: object.objectId, filters, complete: object.complete });
  }
  return { snapshot, reached };
}

const closeKey = (objectId: string, filter: string | null, goalSec: number) => `${goalKey(objectId, filter)}|${goalSec}`;

/**
 * Goals with time left that fits in tonight's clear hours with the object up (`hoursUp`),
 * leaving out the ones already announced: a goal is said to be
 * within reach once, not every evening until it is done. Raising the goal makes it a new one.
 */
export function goalsWithinReach(
  progress: readonly ObjectIntegrationProgress[],
  hoursUp: (objectId: string) => number | null,
  announced: ReadonlySet<string>,
  nameOf: (objectId: string) => string,
): GoalWithinReach[] {
  const out: GoalWithinReach[] = [];
  for (const object of progress) {
    const open = object.filters.filter(f => f.remainingSec > 0 && !announced.has(closeKey(object.objectId, f.filter, f.goalSec)));
    if (open.length === 0) continue;
    const up = hoursUp(object.objectId);
    if (up === null || up <= 0) continue;
    for (const f of open) {
      const leftSec = telescopeSecLeft(f);
      if (leftSec / 3600 > up) continue;
      out.push({ objectId: object.objectId, objectName: nameOf(object.objectId), filter: f.filter, goalSec: f.goalSec, exposureSec: f.exposureSec, leftSec, clearHours: up });
    }
  }
  return out;
}

/** The forecast a night is judged by, with the clear-night alert's cloud limit. Hours before `from` are gone. */
export interface TonightSky {
  hours: ForecastHour[];
  maxCloudCover: number;
  from: Date;
}

const HOUR_MS = 3_600_000;
const round1 = (ms: number) => Math.round((ms / HOUR_MS) * 10) / 10;

/**
 * Hours the object is above the site's floor (and horizon) inside the night's imaging window; with `sky`, only the
 * hours of that still to come that the forecast calls clear (an hour it does not cover is not counted). The Moon is
 * not considered. Null when the object is not in the catalog.
 */
export function hoursUpTonight(objectId: string, site: ObservingSite, night: string, sky?: TonightSky): number | null {
  if (site.latitude == null || site.longitude == null) return null;
  const entry = getById(objectId);
  if (!entry) return null;
  const { latitude: lat, longitude: lon } = site;
  const timezone = siteTimeZone(site);
  const dark = darkWindow(night, lat, lon, timezone, windowPrefsOf(site));
  // A bright night is no time to add to a goal, so it sends no alert.
  if (!dark || dark.darkness === 'bright') return 0;
  const up = visibilityWindow(entry.ra, entry.dec, lat, lon, dark.start, dark.end, site.minAlt, site.horizonProfile);
  if (up.maxAlt < site.minAlt || !up.rises) return 0;
  const start = Math.max(up.rises.getTime(), dark.start.getTime(), sky ? sky.from.getTime() : 0);
  const end = (up.sets ?? dark.end).getTime();
  if (end <= start) return 0;
  if (!sky) return round1(end - start);
  let clearMs = 0;
  for (const h of sky.hours) {
    const hourStart = new Date(h.time).getTime();
    const overlap = Math.min(hourStart + HOUR_MS, end) - Math.max(hourStart, start);
    if (overlap > 0 && isClearHour(h, sky.maxCloudCover)) clearMs += overlap;
  }
  return round1(clearMs);
}

/** Where the checks read from; tests swap them for fixed data. */
export interface GoalAlertSources {
  progress: () => ObjectIntegrationProgress[] | Promise<ObjectIntegrationProgress[]>;
  names: () => Map<string, string>;
  hoursUp: (objectId: string, site: ObservingSite, night: string, sky: TonightSky) => number | null;
  /** The hourly forecast for the site, or null when there is none to judge by. */
  forecast: (lat: number, lon: number) => Promise<ForecastHour[] | null>;
}

const librarySources: GoalAlertSources = {
  progress: getIntegrationProgressForGoalObjects,
  names: () => new Map(getLibraryObjectNames().map(o => [o.objectId, o.objectName?.trim() || o.objectId])),
  hoursUp: hoursUpTonight,
  forecast: forecastHours,
};

let lastReachedCheck = 0;
/** With no forecast the evening check waits this long before asking again, as the clear-night check does. */
const FORECAST_RETRY_MS = 15 * 60_000;
let closeRetryAt = 0;

/** Runs whichever goal checks are due. Returns how many alerts went out. */
export async function runGoalAlerts(now: Date, sources: GoalAlertSources = librarySources): Promise<number> {
  const wantReached = hasAlertListener('goal.reached');
  // Nobody listening: forget the comparison, so turning the alert on later starts afresh instead of announcing what was reached meanwhile.
  if (!wantReached && getAlertState<GoalSnapshot>(SNAPSHOT_KEY) !== null) setAlertState(SNAPSHOT_KEY, null);
  const reachedDue = wantReached && now.getTime() - lastReachedCheck >= REACHED_EVERY_MS;

  const site = getActiveSite();
  const closeDue = hasAlertListener('goal.close') && site.latitude != null && site.longitude != null && now.getTime() >= closeRetryAt
    && isClearNightCheckDue(now, getAlertConfig().clearNight.checkTime, siteTimeZone(site), getAlertState<string>(CLOSE_NIGHT_KEY));
  if (!reachedDue && !closeDue) return 0;

  const progress = await sources.progress();
  const names = sources.names();
  const nameOf = (id: string) => names.get(id) ?? id;
  const at = now.toISOString();
  let sent = 0;

  if (reachedDue) {
    lastReachedCheck = now.getTime();
    const { snapshot, reached } = decideGoalsReached(getAlertState<GoalSnapshot>(SNAPSHOT_KEY), progress);
    // Stored before sending, like the update notice: a receiver that is down must not make the next check announce it again.
    setAlertState(SNAPSHOT_KEY, snapshot);
    for (const r of reached) {
      await dispatchAlert({ type: 'goal.reached', occurredAt: at, data: { ...r, objectName: nameOf(r.objectId) } });
      sent++;
    }
  }

  if (closeDue) {
    const forecast = await sources.forecast(site.latitude!, site.longitude!);
    if (!forecast) {
      // Tonight is not counted as checked, so the goals are looked at again once there is a forecast.
      closeRetryAt = now.getTime() + FORECAST_RETRY_MS;
    } else {
      const timeZone = siteTimeZone(site);
      const night = localDateKey(now, timeZone);
      setAlertState(CLOSE_NIGHT_KEY, night);
      const sky: TonightSky = { hours: forecast, maxCloudCover: getAlertConfig().clearNight.maxCloudCover, from: now };
      const announced = getAlertState<string[]>(CLOSE_ANNOUNCED_KEY) ?? [];
      // Only a goal whose time left fits in clear hours is announced, so a cloudy night does not use up its one notice.
      const goals = goalsWithinReach(progress, id => sources.hoursUp(id, site, night, sky), new Set(announced), nameOf);
      if (goals.length > 0) {
        const keys = goals.map(g => closeKey(g.objectId, g.filter, g.goalSec));
        setAlertState(CLOSE_ANNOUNCED_KEY, [...announced, ...keys].slice(-MAX_ANNOUNCED));
        await dispatchAlert({ type: 'goal.close', occurredAt: at, data: { siteName: site.name, night, timeZone, goals } });
        sent++;
      }
    }
  }

  return sent;
}

let interval: ReturnType<typeof setInterval> | null = null;
let running = false;

async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    await runGoalAlerts(new Date());
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '[alerts] goal check failed');
  } finally {
    running = false;
  }
}

export function startGoalAlertScheduler(): void {
  stopGoalAlertScheduler();
  // Every minute, so the evening notice goes out at the check time; the reached check throttles itself.
  interval = setInterval(() => { void tick(); }, 60_000);
  interval.unref();
}

export function stopGoalAlertScheduler(): void {
  if (interval) clearInterval(interval);
  interval = null;
}

/** Tests drive the check directly. */
export function _resetGoalAlertsForTests(): void {
  lastReachedCheck = 0;
  closeRetryAt = 0;
}
