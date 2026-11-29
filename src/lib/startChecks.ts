/**
 * What is worth saying before a run starts: the battery will not last the run, the target is low or about to set, cloud is forecast, dew
 * is likely with the heater off, or the polar alignment is off. A start is never refused for these; they are asked about once, so the
 * person who knows better (a short test run, a target low on purpose) goes on with one tap. Pure, so the rules are tested without a page.
 *
 * Storage has its own question (`TelescopeControl`'s storage dialog); the rest of the readiness board (`scopeReadiness.ts`) is about the
 * link and the telescope, which the Start button already needs.
 */
import { batteryVerdict, runEndsAt } from './runFigures';
import type { TargetWindow } from './sessionForecast';

export type StartConcernCode = 'batteryShort' | 'targetLow' | 'targetSetting' | 'cloudy' | 'dewLikely' | 'polarOff';

export interface StartConcern {
  code: StartConcernCode;
  data?: Record<string, string | number>;
}

export interface StartCheckInput {
  readAtMs: number;
  /** The battery, and how long it lasts at the rate it has been falling. */
  charging: boolean | null;
  batteryMinutesLeft: number | null;
  /** The target and when it is up, from the planner's curve; null for the Moon, a planet or a position with no name. */
  targetName: string | null;
  window: TargetWindow | null;
  minAlt: number;
  nightEndMs: number | null;
  /** The forecast's average cloud cover for the next two hours. */
  cloudNextHours: number | null;
  dewRisk: 'none' | 'possible' | 'likely' | null;
  heaterOn: boolean | null;
  eqMode: boolean | null;
  polarDeg: number | null;
}

/** The battery must fall this far short of the run before it is worth mentioning. */
const BATTERY_SHORT_MIN = 20;
/** A target about to set is worth mentioning when it goes below the limit inside this many minutes. */
const SETTING_WITHIN_MIN = 30;
const CLOUDY_PERCENT = 70;
/** Past this, the stars drift enough in a 10 s frame to show. */
const POLAR_OFF_DEG = 1;

export function startConcerns(input: StartCheckInput): StartConcern[] {
  const out: StartConcern[] = [];
  const dropsAtMs = input.window?.dropsAt ?? null;
  const endsAtMs = runEndsAt(dropsAtMs, input.nightEndMs);

  const battery = batteryVerdict({ charging: input.charging, minutesLeft: input.batteryMinutesLeft, readAtMs: input.readAtMs, endsAtMs });
  if (battery.kind === 'short' && battery.shortMin >= BATTERY_SHORT_MIN) {
    out.push({ code: 'batteryShort', data: { minutes: input.batteryMinutesLeft ?? 0, shortMinutes: battery.shortMin } });
  }

  if (input.targetName && input.window) {
    const w = input.window;
    if (w.altNow !== null && w.altNow < input.minAlt) {
      out.push({ code: 'targetLow', data: { name: input.targetName, alt: Math.round(w.altNow), minAlt: input.minAlt } });
    } else if (dropsAtMs !== null && dropsAtMs - input.readAtMs <= SETTING_WITHIN_MIN * 60_000) {
      out.push({ code: 'targetSetting', data: { name: input.targetName, minutes: Math.max(1, Math.round((dropsAtMs - input.readAtMs) / 60_000)), minAlt: input.minAlt } });
    }
  }

  if (input.cloudNextHours !== null && input.cloudNextHours >= CLOUDY_PERCENT) out.push({ code: 'cloudy', data: { percent: Math.round(input.cloudNextHours) } });
  if (input.dewRisk === 'likely' && input.heaterOn === false) out.push({ code: 'dewLikely' });
  if (input.eqMode === true && input.polarDeg !== null && input.polarDeg > POLAR_OFF_DEG) out.push({ code: 'polarOff', data: { degrees: Number(input.polarDeg.toFixed(1)) } });
  return out;
}
