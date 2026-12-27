/**
 * What to check before a plan is run against the telescope, as a list the page words: things that stop it (the telescope is not reachable,
 * nothing is left to run) and things worth knowing (a target below the site's minimum altitude, the Moon close to a target, cloud on the
 * forecast, centering that cannot run). The judging is pure ([evaluatePreflight]) so it is tested without a telescope; [gatherEnvironment]
 * collects the facts it needs.
 */
import SunCalc from 'suncalc';
import { altAz } from '../astroCalc.js';
import { checkMoonProximity } from '../moonProximity.js';
import { getActiveSite } from '../observingSites.js';
import { forecastHours } from '../forecastHours.js';
import { getSolverStatus } from '../annotate/astap.js';
import { isStacking } from './native/channel.js';
import { isNativeDisconnected } from './native/connection.js';
import { getTelemetry, type ScopeTelemetry } from './telemetry.js';
import type { ScopeLink } from './scopeLink.js';
import type { PlanRunBlock } from './controlTypes.js';
import { NO_SPACE_MB, storageForecastFor } from './storageForecast.js';

export type PreflightLevel = 'ok' | 'warn' | 'block';

/** A finding: a code, how much it matters, the block it is about (when it is about one) and the numbers behind it. The page words it. */
export interface PreflightItem {
  code:
    | 'unreachable' | 'notConnected' | 'nothingToRun'
    | 'parked' | 'noCamera' | 'noSolver' | 'darkFilter' | 'scopeImaging'
    | 'blockPast' | 'blockLow' | 'blockMoon' | 'overlap' | 'clouds' | 'noSite' | 'alreadySent' | 'noSpace' | 'lowSpace' | 'storageShort';
  level: PreflightLevel;
  blockId?: number;
  data?: Record<string, string | number | null>;
}

export interface PreflightResult {
  /** No item blocks the run. */
  ok: boolean;
  items: PreflightItem[];
}

export interface PreflightEnvironment {
  now: number;
  reachable: boolean;
  connected: boolean;
  parked: boolean | null;
  cameraConnected: boolean;
  solverReady: boolean;
  /** The filter the wheel is on, by name. */
  filterName: string | null;
  /** Free space on the volume the telescope saves to, in megabytes, or null when it did not say. */
  freeMb?: number | null;
  /** How fast imaging fills that volume, in MB per minute (`storageForecast.ts`). With it, the check is against what the plan needs, not a fixed 5 GB. */
  mbPerMinute?: number | null;
  /** The telescope's own app is stacking right now. */
  scopeStacking: boolean;
  site: { latitude: number; longitude: number; minAlt: number; timezone: string } | null;
  /** Mean forecast cloud cover (percent) across the plan, when there is a forecast. */
  cloudAvg: number | null;
}

export { NO_SPACE_MB };
/** Under this much free space a long plan may not finish. Matches the readiness gauge's warn line. */
export const LOW_SPACE_MB = 5 * 1024;

/** A plan over this much average cloud is worth a warning. */
const CLOUDY_PERCENT = 60;

const round = (n: number, digits = 0) => { const f = 10 ** digits; return Math.round(n * f) / f; };

export function evaluatePreflight(env: PreflightEnvironment, blocks: PlanRunBlock[], options: { center: boolean }): PreflightResult {
  const items: PreflightItem[] = [];
  if (!env.reachable) items.push({ code: 'unreachable', level: 'block' });
  else if (!env.connected) items.push({ code: 'notConnected', level: 'block' });

  const upcoming = blocks.filter(b => b.endMs > env.now);
  if (upcoming.length === 0) items.push({ code: 'nothingToRun', level: 'block' });
  for (const b of blocks) if (b.endMs <= env.now) items.push({ code: 'blockPast', level: 'warn', blockId: b.sessionId });

  if (env.connected && env.freeMb != null) {
    if (env.freeMb < NO_SPACE_MB) items.push({ code: 'noSpace', level: 'block', data: { freeMb: round(env.freeMb) } });
    else if (env.mbPerMinute != null && env.mbPerMinute > 0) {
      // Against what this plan needs: the minutes of imaging its upcoming blocks add up to, and the minutes the room left will hold.
      const needMinutes = upcoming.reduce((sum, b) => sum + (b.endMs - Math.max(b.startMs, env.now)) / 60_000, 0);
      const minutesLeft = Math.floor((env.freeMb - NO_SPACE_MB) / env.mbPerMinute);
      if (minutesLeft < needMinutes) items.push({ code: 'storageShort', level: 'warn', data: { freeMb: round(env.freeMb), minutesLeft, needMinutes: Math.ceil(needMinutes) } });
    } else if (env.freeMb < LOW_SPACE_MB) items.push({ code: 'lowSpace', level: 'warn', data: { freeMb: round(env.freeMb) } });
  }
  if (env.connected && env.parked) items.push({ code: 'parked', level: 'warn' });
  if (env.connected && env.scopeStacking) items.push({ code: 'scopeImaging', level: 'warn' });
  if (options.center && env.connected) {
    if (!env.cameraConnected) items.push({ code: 'noCamera', level: 'warn' });
    if (!env.solverReady) items.push({ code: 'noSolver', level: 'warn' });
    if (env.filterName && /dark/i.test(env.filterName)) items.push({ code: 'darkFilter', level: 'warn' });
  }

  const sorted = [...upcoming].sort((a, b) => a.startMs - b.startMs);
  for (let i = 0; i < sorted.length - 1; i++) {
    if (sorted[i].endMs > sorted[i + 1].startMs) items.push({ code: 'overlap', level: 'warn', blockId: sorted[i].sessionId });
  }

  if (!env.site) {
    if (upcoming.length > 0) items.push({ code: 'noSite', level: 'warn' });
  } else {
    const { latitude, longitude, minAlt, timezone } = env.site;
    for (const b of upcoming) {
      const mid = (b.startMs + b.endMs) / 2;
      const lowest = Math.min(...[b.startMs, mid, b.endMs].map(t => altAz(b.raHours, b.decDeg, latitude, longitude, new Date(t)).alt));
      if (lowest < minAlt) items.push({ code: 'blockLow', level: 'warn', blockId: b.sessionId, data: { lowestAlt: round(lowest), minAlt } });

      const start = new Date(b.startMs);
      const illumination = SunCalc.getMoonIllumination(start).fraction * 100;
      // By the filter the telescope will really put in (`wantsLightPollutionFilter`), not by whether one was picked.
      const moon = checkMoonProximity(b.raHours, b.decDeg, latitude, longitude, start, new Date(b.endMs), illumination, 5, timezone, b.lightPollutionFilter ? 'narrowband' : 'broadband');
      if (moon.verdict !== 'ok' && Number.isFinite(moon.minSeparation)) {
        items.push({ code: 'blockMoon', level: 'warn', blockId: b.sessionId, data: { separation: round(moon.minSeparation), verdict: moon.verdict, illumination: round(illumination) } });
      }
    }
  }

  if (env.cloudAvg !== null && env.cloudAvg >= CLOUDY_PERCENT) items.push({ code: 'clouds', level: 'warn', data: { cloud: round(env.cloudAvg) } });
  return { ok: !items.some(i => i.level === 'block'), items };
}

/** Free megabytes on the volume the telescope is saving to, or null when it did not report one. */
export function savingVolumeFreeMb(t: Pick<ScopeTelemetry, 'storage'>): number | null {
  const volume = t.storage.volumes.find(v => v.name === t.storage.current) ?? t.storage.volumes[0];
  return volume?.freeMb ?? null;
}

/** The active site as the checks need it, or null when it has no position. */
function siteFacts(): PreflightEnvironment['site'] {
  const site = getActiveSite();
  return site.latitude != null && site.longitude != null
    ? { latitude: site.latitude, longitude: site.longitude, minAlt: site.minAlt, timezone: site.timezone }
    : null;
}

/** Mean forecast cloud cover across the plan's blocks, or null when there is no forecast. */
async function cloudAverage(site: PreflightEnvironment['site'], blocks: PlanRunBlock[], now: number): Promise<number | null> {
  const upcoming = blocks.filter(b => b.endMs > now);
  if (!site || upcoming.length === 0) return null;
  try {
    const hours = await forecastHours(site.latitude, site.longitude);
    const from = Math.min(...upcoming.map(b => b.startMs));
    const to = Math.max(...upcoming.map(b => b.endMs));
    const inside = (hours ?? []).filter(h => { const t = Date.parse(h.time); return t >= from - 3_600_000 && t <= to; });
    return inside.length > 0 ? inside.reduce((sum, h) => sum + h.cloudCover, 0) / inside.length : null;
  } catch {
    return null;
  }
}

/**
 * What the checks need, read from the telescope's own channel.
 */
export async function gatherNativeEnvironment(
  link: ScopeLink,
  profileId: string,
  blocks: PlanRunBlock[],
  now: number = Date.now(),
): Promise<PreflightEnvironment> {
  let telemetry: ScopeTelemetry | null = null;
  try {
    // The 3 s cache is fresh enough for a check the user just opened, and opening the dialog twice does not double the traffic.
    telemetry = await getTelemetry(link);
  } catch {
    telemetry = null;
  }
  const connected = telemetry !== null && !isNativeDisconnected(profileId);
  const site = siteFacts();
  const cloudAvg = await cloudAverage(site, blocks, now);
  return {
    now,
    reachable: telemetry !== null,
    connected,
    // The arm folded is the telescope's own park position.
    parked: connected && telemetry ? (telemetry.mount.armClosed ?? null) : null,
    freeMb: telemetry ? savingVolumeFreeMb(telemetry) : null,
    mbPerMinute: telemetry ? storageForecastFor(profileId, savingVolumeFreeMb(telemetry), null).mbPerMinute : null,
    cameraConnected: telemetry?.cameras.main != null,
    solverReady: getSolverStatus().ready,
    filterName: telemetry?.filterWheel.position == null ? null : (telemetry.filterWheel.names[telemetry.filterWheel.position] ?? null),
    // Asked only once the telescope is known to be there: a read that would otherwise wait out a timeout.
    scopeStacking: connected ? await isStacking(link).catch(() => false) : false,
    site,
    cloudAvg,
  };
}
