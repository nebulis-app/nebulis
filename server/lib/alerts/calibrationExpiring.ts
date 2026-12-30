/**
 * "Darks or bias expiring": once a day, at the clear-night alert's check time, the dark and bias sets that will stop
 * being valid within CALIBRATION_EXPIRY_SOON_DAYS, and those that just did (Settings → Library → Dark/bias validity),
 * so they can be shot again before a night needs them.
 *
 * Each set is announced once per stage: "soon" when it enters the last two weeks, "expired" when it passes its date.
 * A set a newer one replaces (same kind, camera, exposure, gain, binning and temperature, still valid) is not news.
 * The first check after the alert is turned on announces the sets expiring soon, and only notes the ones long
 * expired: a library full of old darks kept on purpose is not a reason for a wall of alerts.
 */
import { dispatchAlert } from './delivery.js';
import { isClearNightCheckDue } from './clearNight.js';
import { getAlertConfig, getAlertState, hasAlertListener, setAlertState } from './store.js';
import type { CalibrationExpiringSet } from './types.js';
import { CALIBRATION_EXPIRY_SOON_DAYS, listCalibrationLibrary, resolveFrameType } from '../library/calibrationScan.js';
import { getActiveSite } from '../observingSites.js';
import { siteTimeZone } from '../siteTimeZone.js';
import { localDateKey } from '../timezone.js';
import { log } from '../logger.js';

const DAY_KEY = 'calibration.expiring.lastDay';
const ANNOUNCED_KEY = 'calibration.expiring.announced';
const DAY_MS = 86_400_000;

/** A dark or bias set of the library with a known expiry date. */
export interface AgingSet {
  /** Stable across scans: the group's scope and folder, and the set's key. */
  id: string;
  kind: 'dark' | 'bias';
  camera: string | null;
  /** The telescope the set belongs to (the group's scope label), or null for the shared pool. */
  telescope: string | null;
  exposureSec: number | null;
  gain: number | null;
  binning: number | null;
  sensorTempC: number | null;
  fileCount: number;
  capturedAt: string;
  expiresAt: string;
}

export type ExpiryStage = 'soon' | 'expired';

/** What was announced for each set id. */
export type Announced = Record<string, ExpiryStage>;

const sameSettings = (a: AgingSet, b: AgingSet) => a.kind === b.kind && a.camera === b.camera && a.telescope === b.telescope
  && a.exposureSec === b.exposureSec && a.gain === b.gain && a.binning === b.binning
  && (a.sensorTempC === null || b.sensorTempC === null ? a.sensorTempC === b.sensorTempC : Math.abs(a.sensorTempC - b.sensorTempC) <= 2);

function stageOf(set: AgingSet, now: number): ExpiryStage | null {
  const at = Date.parse(set.expiresAt);
  if (at <= now) return 'expired';
  return at - now <= CALIBRATION_EXPIRY_SOON_DAYS * DAY_MS ? 'soon' : null;
}

/**
 * The sets to announce now, and what is remembered as announced afterwards. `announced` is null on the first check:
 * then a set already expired is remembered without being sent. Pure, so the rules are unit-tested.
 */
export function decideCalibrationExpiring(sets: readonly AgingSet[], announced: Announced | null, now: number): { send: CalibrationExpiringSet[]; announced: Announced } {
  const next: Announced = {};
  const send: CalibrationExpiringSet[] = [];
  for (const set of sets) {
    const stage = stageOf(set, now);
    if (!stage) continue;
    // A newer set of the same settings that is still good replaces this one: nothing to shoot.
    const replaced = sets.some(o => o !== set && sameSettings(o, set) && Date.parse(o.expiresAt) > Date.parse(set.expiresAt) && stageOf(o, now) === null);
    const was = announced?.[set.id];
    next[set.id] = stage;
    if (replaced || was === stage || (was === 'expired' && stage === 'soon')) continue;
    if (announced === null && stage === 'expired') continue;
    const at = Date.parse(set.expiresAt);
    send.push({
      kind: set.kind, camera: set.camera, telescope: set.telescope, exposureSec: set.exposureSec, gain: set.gain,
      binning: set.binning, sensorTempC: set.sensorTempC, fileCount: set.fileCount, capturedAt: set.capturedAt,
      expiresAt: set.expiresAt, stage,
      days: stage === 'expired' ? Math.floor((now - at) / DAY_MS) : Math.ceil((at - now) / DAY_MS),
    });
  }
  // Soonest first: what expired, then what expires next.
  send.sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt));
  return { send, announced: next };
}

/** The library's dark and bias sets with a known expiry date. */
export function librarySets(): AgingSet[] {
  const out: AgingSet[] = [];
  for (const group of listCalibrationLibrary()) {
    for (const set of group.settingsGroups) {
      const kind = resolveFrameType(group.type, set.frameType);
      if ((kind !== 'dark' && kind !== 'bias') || !set.expiresAt || !set.capturedAt) continue;
      out.push({
        id: `${group.scope ?? ''}/${group.folderName}/${set.key}`,
        kind,
        camera: set.camera,
        telescope: group.scope ? group.scopeLabel : null,
        exposureSec: set.exposureSec,
        gain: set.gain,
        binning: set.binning,
        sensorTempC: set.sensorTempC,
        fileCount: set.fileCount,
        capturedAt: set.capturedAt,
        expiresAt: set.expiresAt,
      });
    }
  }
  return out;
}

/** Runs today's check when it is due. Returns how many alerts went out (0 or 1). */
export async function runCalibrationExpiringAlert(now: Date, sets: () => AgingSet[] = librarySets): Promise<number> {
  if (!hasAlertListener('calibration.expiring')) return 0;
  const timeZone = siteTimeZone(getActiveSite());
  if (!isClearNightCheckDue(now, getAlertConfig().clearNight.checkTime, timeZone, getAlertState<string>(DAY_KEY))) return 0;
  const day = localDateKey(now, timeZone);
  const decision = decideCalibrationExpiring(sets(), getAlertState<Announced>(ANNOUNCED_KEY), now.getTime());
  let sent = 0;
  if (decision.send.length > 0) {
    await dispatchAlert({ type: 'calibration.expiring', occurredAt: now.toISOString(), data: { sets: decision.send } });
    sent = 1;
  }
  // Remembered only once anything found has gone out: one alert a day, each set once per stage.
  setAlertState(ANNOUNCED_KEY, decision.announced);
  setAlertState(DAY_KEY, day);
  return sent;
}

let interval: ReturnType<typeof setInterval> | null = null;
let running = false;

async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    await runCalibrationExpiringAlert(new Date());
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '[alerts] calibration expiry check failed');
  } finally {
    running = false;
  }
}

export function startCalibrationExpiringScheduler(): void {
  stopCalibrationExpiringScheduler();
  // Every minute, so the notice goes out at the evening check time.
  interval = setInterval(() => { void tick(); }, 60_000);
  interval.unref();
}

export function stopCalibrationExpiringScheduler(): void {
  if (interval) clearInterval(interval);
  interval = null;
}
