/**
 * Integration goal alerts:
 *   - `goal.reached`: an object's integration for a filter has caught up with the goal set on it ("NGC 891: 10 h D1 reached");
 *   - `goal.close`: at the evening check, the goals whose time left fits in the hours the object is up tonight.
 *
 * Progress is the library's own (`getIntegrationProgressForGoalObjects`, what the goal chips and the planner's `favorGoals` read), so an
 * alert never disagrees with the object page. Hours up tonight are the Explore page's (`rankNights`, inside the site's imaging window).
 *
 * Reaching a goal is noticed by comparing each check with the one before, not by watching imports: the integration also moves when a linked
 * folder is rescanned, a filter alias is edited or the sub-frame headers are read later, and comparing catches all of them the same way.
 * The comparison is stored, so a restart does not forget what was already announced.
 */
import { dispatchAlert } from './delivery.js';
import { darkWindow, isClearNightCheckDue } from './clearNight.js';
import { getAlertConfig, getAlertState, hasAlertListener, setAlertState } from './store.js';
import type { GoalFilterProgress, GoalReachedAlertData, GoalWithinReach } from './types.js';
import { getIntegrationProgressForGoalObjects, type ObjectIntegrationProgress } from '../library/integration.js';
import { getLibraryObjectNames } from '../library/objects.js';
import { getActiveSite, type ObservingSite } from '../observingSites.js';
import { siteTimeZone } from '../siteTimeZone.js';
import { windowPrefsOf } from '../imagingWindow.js';
import { getById } from '../dsoCatalog.js';
import { rankNights } from '../explore/nights.js';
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
 * Goals with time left that fits in the hours the object is up tonight, leaving out the ones already announced: a goal is said to be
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
      if (f.remainingSec / 3600 > up) continue;
      out.push({ objectId: object.objectId, objectName: nameOf(object.objectId), filter: f.filter, goalSec: f.goalSec, exposureSec: f.exposureSec, hoursUp: up });
    }
  }
  return out;
}

/** Hours the object is above the site's floor (and horizon) inside the night's imaging window; null when it is not in the catalog. */
export function hoursUpTonight(objectId: string, site: ObservingSite, night: string): number | null {
  if (site.latitude == null || site.longitude == null) return null;
  const entry = getById(objectId);
  if (!entry) return null;
  const { latitude: lat, longitude: lon } = site;
  const timezone = siteTimeZone(site);
  const prefs = windowPrefsOf(site);
  const [ranked] = rankNights(entry, { lat, lon, minAlt: site.minAlt, horizonProfile: site.horizonProfile, timezone }, [night],
    date => darkWindow(date, lat, lon, timezone, prefs));
  // Not ranked: it never clears the floor tonight.
  return ranked ? ranked.visibleHours : 0;
}

/** Where the checks read from; tests swap them for fixed data. */
export interface GoalAlertSources {
  progress: () => ObjectIntegrationProgress[];
  names: () => Map<string, string>;
  hoursUp: (objectId: string, site: ObservingSite, night: string) => number | null;
}

const librarySources: GoalAlertSources = {
  progress: getIntegrationProgressForGoalObjects,
  names: () => new Map(getLibraryObjectNames().map(o => [o.objectId, o.objectName?.trim() || o.objectId])),
  hoursUp: hoursUpTonight,
};

let lastReachedCheck = 0;

/** Runs whichever goal checks are due. Returns how many alerts went out. */
export async function runGoalAlerts(now: Date, sources: GoalAlertSources = librarySources): Promise<number> {
  const wantReached = hasAlertListener('goal.reached');
  // Nobody listening: forget the comparison, so turning the alert on later starts afresh instead of announcing what was reached meanwhile.
  if (!wantReached && getAlertState<GoalSnapshot>(SNAPSHOT_KEY) !== null) setAlertState(SNAPSHOT_KEY, null);
  const reachedDue = wantReached && now.getTime() - lastReachedCheck >= REACHED_EVERY_MS;

  const site = getActiveSite();
  const closeDue = hasAlertListener('goal.close') && site.latitude != null && site.longitude != null
    && isClearNightCheckDue(now, getAlertConfig().clearNight.checkTime, siteTimeZone(site), getAlertState<string>(CLOSE_NIGHT_KEY));
  if (!reachedDue && !closeDue) return 0;

  const progress = sources.progress();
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
    const timeZone = siteTimeZone(site);
    const night = localDateKey(now, timeZone);
    setAlertState(CLOSE_NIGHT_KEY, night);
    const announced = getAlertState<string[]>(CLOSE_ANNOUNCED_KEY) ?? [];
    const goals = goalsWithinReach(progress, id => sources.hoursUp(id, site, night), new Set(announced), nameOf);
    if (goals.length > 0) {
      const keys = goals.map(g => closeKey(g.objectId, g.filter, g.goalSec));
      setAlertState(CLOSE_ANNOUNCED_KEY, [...announced, ...keys].slice(-MAX_ANNOUNCED));
      await dispatchAlert({ type: 'goal.close', occurredAt: at, data: { siteName: site.name, night, timeZone, goals } });
      sent++;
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
}
