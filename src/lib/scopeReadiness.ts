/**
 * Is the telescope ready to image? One pass over what the scope reports, as a list of checks and a verdict.
 *
 * Every threshold is here so the page, a test and the plan run's own checks read from one place. A check is 'ok', 'warn' (worth a look,
 * will probably work), 'fail' (will not work until fixed) or 'info' (nothing to judge yet, such as no polar alignment on record).
 */
import type { SeestarStatus } from './api/seestarControl';
import type { ScopeTelemetry } from './api/seestarScope';

export type CheckLevel = 'ok' | 'warn' | 'fail' | 'info';

export type CheckId =
  | 'link' | 'control' | 'battery' | 'storage' | 'wifi' | 'polar' | 'filter' | 'clock' | 'thermal' | 'busy' | 'location';

export interface ReadinessCheck {
  id: CheckId;
  level: CheckLevel;
  /** A short figure to show beside the name, already formatted (a percentage, a distance). Null when there is nothing to add. */
  value: string | null;
  /** Which hint explains it: the check's own, or the one for a telescope that does not answer, where "press Connect"
   *  or "import the app file" would send the reader to a button that cannot help. */
  hint?: 'unreachable';
  /** How far the telescope's own position is from the observing site, for the page to write in the reader's unit. */
  awayKm?: number;
}

export type Verdict = 'ready' | 'check' | 'blocked' | 'unknown';

/** Storage left, in minutes of imaging, at which the bar says so and turns amber / red.
 *  One pair for the page and for the gauge strip; they used to be hardcoded twice. */
export const STORAGE_NOTICE_MINUTES = 30;
export const STORAGE_URGENT_MINUTES = 10;

export const THRESHOLDS = {
  batteryWarnPercent: 50,
  batteryFailPercent: 20,
  storageWarnGb: 5,
  storageFailGb: 1,
  wifiWarnDbm: -65,
  wifiFailDbm: -75,
  polarGoodDeg: 0.5,
  polarFairDeg: 1.5,
  clockWarnSeconds: 30,
  clockFailSeconds: 300,
  cpuWarnC: 70,
  siteWarnDegrees: 1,
} as const;

export interface ReadinessInput {
  telemetry: ScopeTelemetry | null;
  /** The telescope's own status: reachable, connected, filter wheel. */
  status: SeestarStatus | undefined;
  /** Whether the connection key is imported. Null while that is not known yet. */
  keyPresent: boolean | null;
  /** The observing site's position, to compare with where the scope thinks it is. */
  site?: { latitude: number | null; longitude: number | null } | null;
  /** The telescope is imaging, which is what its busy view is doing, so that is not something to check. */
  imaging?: boolean;
}

/** Degrees between two points on the Earth's surface, near enough for a "is this the same place" check. */
export function separationDegrees(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLon = (b.longitude - a.longitude) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(h))) / rad;
}

/** Free space on the volume the scope saves to, in gigabytes. */
export function freeGb(t: ScopeTelemetry): number | null {
  const volume = t.storage.volumes.find(v => v.name === t.storage.current) ?? t.storage.volumes[0];
  return volume?.freeMb == null ? null : volume.freeMb / 1024;
}

/** One degree along the Earth's surface. */
const KM_PER_DEGREE = 111.195;

const round1 = (n: number) => (Math.round(n * 10) / 10).toString();

export function evaluateReadiness({ telemetry: t, status, keyPresent, site, imaging = false }: ReadinessInput): { verdict: Verdict; checks: ReadinessCheck[] } {
  const checks: ReadinessCheck[] = [];
  const add = (id: CheckId, level: CheckLevel, value: string | null = null, hint?: ReadinessCheck['hint']) =>
    checks.push({ id, level, value, ...(hint ? { hint } : {}) });
  const unreachable = !!status && !status.reachable;

  // The two links to the telescope.
  if (status) {
    if (!status.reachable) add('link', 'fail', null, 'unreachable');
    else if (!status.mount.connected) add('link', 'warn');
    else add('link', 'ok');
  }
  if (keyPresent === false && !t) add('control', 'warn');
  else if (keyPresent === true && !t) add('control', 'fail', null, unreachable ? 'unreachable' : undefined);
  else if (t) add('control', 'ok');

  if (t) {
    const { batteryPercent, charging, cpuTempC, overTemp } = t.power;
    if (batteryPercent !== null) {
      const level: CheckLevel = charging === true || batteryPercent >= THRESHOLDS.batteryWarnPercent ? 'ok'
        : batteryPercent >= THRESHOLDS.batteryFailPercent ? 'warn' : 'fail';
      add('battery', level, `${Math.round(batteryPercent)}%`);
    }

    const free = freeGb(t);
    if (free !== null) {
      add('storage', free >= THRESHOLDS.storageWarnGb ? 'ok' : free >= THRESHOLDS.storageFailGb ? 'warn' : 'fail', `${round1(free)} GB`);
    }

    const dbm = t.network.signalDbm;
    if (dbm !== null) {
      add('wifi', dbm >= THRESHOLDS.wifiWarnDbm ? 'ok' : dbm >= THRESHOLDS.wifiFailDbm ? 'warn' : 'fail', `${Math.round(dbm)} dBm`);
    }

    if (t.mount.eqMode === true) {
      const total = t.polar?.totalDeg ?? null;
      if (total === null) add('polar', 'info');
      else add('polar', total <= THRESHOLDS.polarGoodDeg ? 'ok' : 'warn', `${total.toFixed(2)}°`);
    }

    const wheel = t.filterWheel;
    const filter = wheel.position === null ? null : (wheel.names[wheel.position] ?? null);
    if (filter !== null) add('filter', /dark/i.test(filter) ? 'fail' : 'ok', filter);

    const drift = t.clock.driftSeconds;
    if (drift !== null) {
      const size = Math.abs(drift);
      add('clock', size <= THRESHOLDS.clockWarnSeconds ? 'ok' : size <= THRESHOLDS.clockFailSeconds ? 'warn' : 'fail', `${drift > 0 ? '+' : ''}${drift} s`);
    }

    if (overTemp === true) add('thermal', 'fail', cpuTempC === null ? null : `${Math.round(cpuTempC)}°C`);
    else if (cpuTempC !== null) add('thermal', cpuTempC >= THRESHOLDS.cpuWarnC ? 'warn' : 'ok', `${Math.round(cpuTempC)}°C`);

    if (t.activity.working.length > 0 && !imaging) add('busy', 'warn', t.activity.working.join(', '));

    const { latitude, longitude } = t.location;
    if (latitude !== null && longitude !== null && site?.latitude != null && site.longitude != null) {
      const apart = separationDegrees({ latitude, longitude }, { latitude: site.latitude, longitude: site.longitude });
      checks.push({ id: 'location', level: apart <= THRESHOLDS.siteWarnDegrees ? 'ok' : 'warn', value: null, awayKm: apart * KM_PER_DEGREE });
    }
  }

  const verdict: Verdict = checks.length === 0 ? 'unknown'
    : checks.some(c => c.level === 'fail') ? 'blocked'
      : checks.some(c => c.level === 'warn') ? 'check' : 'ready';
  return { verdict, checks };
}

/** Checks with nothing to read when they pass, so the list shows them only when they need a look. */
const QUIET_WHEN_PASSING: readonly CheckId[] = ['link', 'control', 'clock', 'location'];

/** The passing checks worth listing: the ones that carry a figure. */
export function passingOf(checks: ReadinessCheck[]): ReadinessCheck[] {
  return checks.filter(c => c.level === 'info' || (c.level === 'ok' && !QUIET_WHEN_PASSING.includes(c.id)));
}

/** The checks to look at first: failures, then warnings. */
export function issuesOf(checks: ReadinessCheck[]): ReadinessCheck[] {
  return [...checks.filter(c => c.level === 'fail'), ...checks.filter(c => c.level === 'warn')];
}

/**
 * How long the battery will last at the rate it has been dropping, in minutes, from readings of (time, percent). Null when the scope
 * is charging, the readings span too little time, or the level has not fallen. Needs at least two minutes and a one point drop, so a
 * rounding step does not read as a trend.
 */
export function batteryMinutesLeft(samples: Array<{ at: number; battery: number | null }>, charging: boolean | null): number | null {
  if (charging === true) return null;
  const points = samples.filter((s): s is { at: number; battery: number } => s.battery !== null);
  if (points.length < 2) return null;
  const first = points[0];
  const last = points[points.length - 1];
  const minutes = (last.at - first.at) / 60_000;
  const drop = first.battery - last.battery;
  // A one-point step over a couple of minutes extrapolates wildly; ask for a real trend before showing a number.
  if (minutes < 10 || drop < 2) return null;
  return Math.round(last.battery / (drop / minutes));
}
