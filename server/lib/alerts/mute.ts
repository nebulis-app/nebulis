/**
 * The buttons under an iPhone alert ("Not Tonight", "Mute Tonight") and what a phone that pressed one stops getting.
 *
 * A mute lasts for the rest of the observing night, to 07:00 at the site, and belongs to one phone. It is kept by key:
 * `evening` for the alerts that plan a night, and one key per object or telescope for trouble, so muting a stalled
 * capture does not hide another telescope's.
 */
import { createHash } from 'crypto';
import { activeSiteTimeZone } from '../siteTimeZone.js';
import { OBSERVING_NIGHT_ROLLOVER_HOUR } from '../telescopeFiles.js';
import { addDaysToDateKey, localDateKey, localParts, zonedDateTimeToUtc } from '../timezone.js';
import { getAlertState, setAlertState } from './store.js';
import type { AlertEvent } from './types.js';

export type AlertCategory = 'nebulis.clear' | 'nebulis.trouble';

const EVENING = 'evening';
/** What "not tonight" silences: the alerts that are about going out to image. */
const EVENING_EVENTS: readonly AlertEvent['type'][] = ['night.clear', 'night.dew', 'goal.close', 'calibration.missing'];

/** The buttons an alert carries, by the names the iPhone app registers them under. */
export function alertCategory(event: AlertEvent): AlertCategory | undefined {
  switch (event.type) {
    case 'night.clear':
      return 'nebulis.clear';
    // Good news has nothing to mute, and muting it would hide the next problem.
    case 'night.watchdog':
    case 'asiair.trouble':
      return event.data.kind === 'recovered' ? undefined : 'nebulis.trouble';
    case 'imaging.stalled':
    case 'storage.low':
    case 'battery.low':
      return 'nebulis.trouble';
    default:
      return undefined;
  }
}

/** What muting this alert silences, or undefined for one that cannot be muted. Hashed: the relay takes only short plain ids. */
export function muteKey(event: AlertEvent): string | undefined {
  const hashed = (subject: string) => `m:${createHash('sha256').update(subject).digest('hex').slice(0, 16)}`;
  switch (event.type) {
    case 'night.clear':
      return EVENING;
    case 'night.watchdog':
      return hashed(event.data.objectName);
    case 'asiair.trouble':
    case 'imaging.stalled':
    case 'storage.low':
    case 'battery.low':
      return hashed(event.data.telescopeName);
    default:
      return undefined;
  }
}

/** Each muted key and the instant it ends. */
type Mutes = Record<string, string>;

function muteStateKey(deviceId: string): string {
  return `mute.${deviceId}`;
}

/** The next 07:00 at the site. */
function endOfNight(now: Date): Date {
  const zone = activeSiteTimeZone();
  const today = localDateKey(now, zone);
  const day = localParts(now, zone).hour < OBSERVING_NIGHT_ROLLOVER_HOUR ? today : addDaysToDateKey(today, 1);
  return zonedDateTimeToUtc(day, { hour: OBSERVING_NIGHT_ROLLOVER_HOUR }, zone);
}

/**
 * Mute `key` on one phone for the rest of the night the button was pressed in, and say when that ends. A phone that
 * was away from the server sends the press later, so one for a night that is over changes nothing.
 */
export function muteForTonight(deviceId: string, key: string, now: Date, pressedAt: Date = now): string {
  const end = endOfNight(pressedAt < now ? pressedAt : now);
  const until = end.toISOString();
  if (end <= now) return until;
  const kept = Object.entries(getAlertState<Mutes>(muteStateKey(deviceId)) ?? {}).filter(([, stored]) => Date.parse(stored) > now.getTime());
  setAlertState(muteStateKey(deviceId), { ...Object.fromEntries(kept), [key]: until });
  return until;
}

export function isMuted(deviceId: string, event: AlertEvent, now: Date): boolean {
  if (event.type === 'test') return false;
  const mutes = getAlertState<Mutes>(muteStateKey(deviceId));
  if (!mutes) return false;
  const active = (key: string | undefined) => key !== undefined && Date.parse(mutes[key] ?? '') > now.getTime();
  return (EVENING_EVENTS.includes(event.type) && active(EVENING)) || active(muteKey(event));
}
