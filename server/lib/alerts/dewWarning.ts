/**
 * "Dew warning": a heads-up ahead of the hour the air is forecast to get close to its dew point, so there is time to put a dew heater on or
 * bring the rig in. Unlike the evening clear-night alert, which goes to everyone at one time, each channel and phone chooses how far ahead it
 * wants the warning, so every destination is sent its own at its own time, once per observing night.
 *
 * It only goes when there is equipment to protect: a telescope is imaging and its own dew heater is not known to be on, or something is
 * planned for later tonight. Before anything images, the night must also be worth imaging, by the same clear-hours threshold as the
 * clear-night alert. While a telescope images that does not count: a late start simply has fewer hours left.
 */
import { darkWindow, evaluateClearNight } from './clearNight.js';
import { forecastHours } from '../forecastHours.js';
import { sendToChannel, sendToDevice, type DeliveryResult } from './delivery.js';
import { getAlertConfig, getAlertState, listAlertChannels, listAlertDevices, setAlertState } from './store.js';
import type { AlertEvent, DewForecast } from './types.js';
import { asiairLive, holdAsiairWatch, type AsiairLive } from '../asiair/live.js';
import { getActiveSite } from '../observingSites.js';
import { getInRange as plannedBetween } from '../plannedSessions.js';
import { getScopeLink } from '../seestar/scopeLink.js';
import { getTelemetry, heaterOnFromTelemetry, type ScopeTelemetry } from '../seestar/telemetry.js';
import { siteTimeZone } from '../siteTimeZone.js';
import { getAllProfiles } from '../telescopes.js';
import { addDaysToDateKey, localDateKey, localParts } from '../timezone.js';
import { isSeestarKind } from '../types/telescopeKind.js';
import { log } from '../logger.js';

const RETRY_MS = 15 * 60_000;

let interval: ReturnType<typeof setInterval> | null = null;
let running = false;
/** A destination that just failed is left alone for a while, so a down relay is not hit every minute. */
const retryAfter = new Map<string, number>();

/**
 * The observing night a moment belongs to: the evening's date. Dew mostly starts after midnight, when the calendar date has already moved on,
 * so before noon the night is the previous date.
 */
export function observingNight(now: Date, timeZone: string): string {
  const today = localDateKey(now, timeZone);
  return localParts(now, timeZone).hour < 12 ? addDaysToDateKey(today, -1) : today;
}

/** The dew is forecast, its lead time has come, and this destination has not had tonight's warning. */
export function dewWarningDue(now: Date, dew: DewForecast | null, leadMinutes: number, lastSentNight: string | null, night: string): boolean {
  if (!dew || dew.level === 'none' || !dew.from || lastSentNight === night) return false;
  return now.getTime() >= Date.parse(dew.from) - leadMinutes * 60_000;
}

/** What there is to protect from dew right now. */
export interface DewContext {
  /** Telescopes imaging now, with their own dew heater's switch when they report one. */
  imaging: { name: string; heaterOn: boolean | null }[];
  /** Something is planned for the rest of tonight. */
  planned: boolean;
  /** A telescope that is not imaging already has its dew heater on. */
  idleHeaterOn: boolean;
}

export function decideDew(ctx: DewContext): { send: boolean; heaterOffOn: string | null } {
  if (ctx.imaging.length === 0) return { send: ctx.planned && !ctx.idleHeaterOn, heaterOffOn: null };
  return {
    send: ctx.imaging.some(t => t.heaterOn !== true),
    heaterOffOn: ctx.imaging.find(t => t.heaterOn === false)?.name ?? null,
  };
}

/** How long a heater seen on is still taken to be on when the telescope does not answer. */
const HEATER_MEMORY_MS = 30 * 60_000;
const heaterSeenOnAt = new Map<string, number>();

/**
 * Adds one Seestar to `ctx`; `telemetry` is null when it could not be read. Any working view counts as imaging, not only a stack: between
 * targets the telescope slews, solves and focuses with no stack going.
 */
export function readSeestar(ctx: DewContext, scope: { id: string; name: string }, telemetry: ScopeTelemetry | null, now: Date): void {
  let heaterOn = telemetry ? heaterOnFromTelemetry(telemetry) : null;
  if (heaterOn === true) heaterSeenOnAt.set(scope.id, now.getTime());
  else if (heaterOn === false) heaterSeenOnAt.delete(scope.id);
  else if (now.getTime() - (heaterSeenOnAt.get(scope.id) ?? -Infinity) <= HEATER_MEMORY_MS) heaterOn = true;

  const activity = telemetry?.activity;
  if (activity && (activity.stack || activity.viewState === 'working' || activity.secondView?.state === 'working')) {
    ctx.imaging.push({ name: scope.name, heaterOn });
  } else if (heaterOn) {
    ctx.idleHeaterOn = true;
  }
}

/** Whether an ASIAIR is running a plan. Its log is read only while it answers: one that is off must not cost a log read a minute. */
export function asiairRunsPlan(
  id: string,
  hold: (id: string) => { connected: boolean } | null = holdAsiairWatch,
  read: (id: string) => AsiairLive | null = asiairLive,
): boolean {
  if (!hold(id)?.connected) return false;
  const live = read(id);
  // The plan's state as last heard, or from the log when it was started before anyone listened.
  return (live?.rig.sequence ? live.rig.sequence.state === 'running' : live?.plan.running) ?? false;
}

/** Looks at every telescope Nebulis can ask. A DWARF or another make does not tell it whether it is imaging, so there only a plan counts. */
async function readTelescopes(ctx: DewContext, now: Date): Promise<void> {
  for (const profile of getAllProfiles()) {
    const host = profile.hostname.trim();
    if (!host || profile.archivedAt !== null) continue;
    if (isSeestarKind(profile.kind)) {
      const telemetry = await getTelemetry(getScopeLink(host)).catch(() => null);
      readSeestar(ctx, profile, telemetry, now);
    } else if (profile.kind === 'asiair' && asiairRunsPlan(profile.id)) {
      ctx.imaging.push({ name: profile.name, heaterOn: null });
    }
  }
}

async function readContext(now: Date, nightEnd: Date): Promise<DewContext> {
  const ctx: DewContext = {
    imaging: [], idleHeaterOn: false,
    planned: plannedBetween(now.toISOString(), nightEnd.toISOString()).some(b => !b.skipped),
  };
  await readTelescopes(ctx, now);
  return ctx;
}

const sentKey = (id: string) => `dew.sent.${id}`;

interface Destination {
  id: string;
  leadMinutes: number;
  send: (event: AlertEvent) => Promise<DeliveryResult>;
}

/** Sends every warning that has come due. Returns how many went out. Tests pass their own `context`. */
export async function runDewWarnings(now: Date, context?: () => Promise<DewContext>): Promise<number> {
  const destinations: Destination[] = [
    ...listAlertChannels().filter(c => c.enabled && c.events.includes('night.dew'))
      .map(c => ({ id: c.id, leadMinutes: c.details.dewLeadMinutes, send: (e: AlertEvent) => sendToChannel(c, e) })),
    ...listAlertDevices().filter(d => d.enabled && d.events.includes('night.dew'))
      .map(d => ({ id: d.id, leadMinutes: d.details.dewLeadMinutes, send: (e: AlertEvent) => sendToDevice(d, e) })),
  ];
  if (destinations.length === 0) return 0;

  const site = getActiveSite();
  if (site.latitude == null || site.longitude == null) return 0;
  const hours = await forecastHours(site.latitude, site.longitude);
  if (!hours) return 0;

  const config = getAlertConfig();
  const timeZone = siteTimeZone(site);
  const night = observingNight(now, timeZone);
  const result = evaluateClearNight({
    hours, lat: site.latitude, lon: site.longitude, timeZone, siteName: site.name, night,
    maxCloudCover: config.clearNight.maxCloudCover, from: now,
  });
  const dew = result?.dew;
  if (!result || !dew || dew.level === 'none' || !dew.from) return 0;

  const due = destinations.filter(d => (retryAfter.get(d.id) ?? 0) <= now.getTime()
    && dewWarningDue(now, dew, d.leadMinutes, getAlertState<string>(sentKey(d.id)), night));
  if (due.length === 0) return 0;

  // Read only now, so a night with no warning due costs the telescopes nothing.
  const nightEnd = darkWindow(night, site.latitude, site.longitude, timeZone)?.end ?? now;
  const ctx = context ? await context() : await readContext(now, nightEnd);
  if (ctx.imaging.length === 0 && result.clearHours < config.clearNight.minClearHours) return 0;
  const decision = decideDew(ctx);
  if (!decision.send) return 0;

  let sent = 0;
  for (const d of due) {
    const outcome = await d.send({
      type: 'night.dew',
      occurredAt: now.toISOString(),
      data: { siteName: site.name, night, timeZone, level: dew.level, from: dew.from, lowTempC: dew.lowTempC, leadMinutes: d.leadMinutes, heaterOffOn: decision.heaterOffOn },
    });
    if (outcome.ok) {
      setAlertState(sentKey(d.id), night);
      retryAfter.delete(d.id);
      sent++;
    } else {
      retryAfter.set(d.id, now.getTime() + RETRY_MS);
    }
  }
  return sent;
}

async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    await runDewWarnings(new Date());
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '[alerts] dew warning check failed');
  } finally {
    running = false;
  }
}

export function startDewWarningScheduler(): void {
  stopDewWarningScheduler();
  interval = setInterval(() => { void tick(); }, 60_000);
}

export function stopDewWarningScheduler(): void {
  if (interval) clearInterval(interval);
  interval = null;
}

/** Tests drive the check directly. */
export function _resetDewWarningsForTests(): void {
  retryAfter.clear();
  heaterSeenOnAt.clear();
}
