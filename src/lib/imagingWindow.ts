/**
 * The imaging window of a night, as a site wants it: the browser's copy of server/lib/imagingWindow.ts.
 *
 * By default it is the astronomical night, or the nautical night where the Sun never gets 18 degrees down. A site
 * can start from the nautical night instead and move either end by some minutes. Every client calculation of
 * "tonight" (Planner, best months, up tonight, the Forecast page) goes through `resolveWindow` here, and the server
 * does the same through its own copy. `tests/backend/imagingWindowParity.test.ts` fails if the two differ.
 */

export type DarknessLevel = 'astronomical' | 'nautical';

/** The twilight a night's window really starts from. `bright` (Sun below 9 degrees) is never a setting: it is what is
 *  left where nautical dark never comes. */
export type WindowDarkness = DarknessLevel | 'bright';

export interface ImagingWindowPrefs {
  darkness: DarknessLevel;
  /** Minutes after that dusk the window opens; negative opens it before. */
  startOffsetMin: number;
  /** Minutes before that dawn the window closes; negative closes it after. */
  endOffsetMin: number;
}

export const DEFAULT_WINDOW_PREFS: ImagingWindowPrefs = { darkness: 'astronomical', startOffsetMin: 0, endOffsetMin: 0 };

/** How far either end may be moved, in minutes. */
export const WINDOW_OFFSET_MIN = -180;
export const WINDOW_OFFSET_MAX = 360;

export function clampOffset(v: unknown): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : 0;
  return Math.min(WINDOW_OFFSET_MAX, Math.max(WINDOW_OFFSET_MIN, n));
}

export interface TwilightDates {
  astronomicalDusk: Date | null;
  astronomicalDawn: Date | null;
  nauticalDusk: Date | null;
  nauticalDawn: Date | null;
  /** The Sun 9 degrees down; absent from an answer that has no such times. */
  brightDusk?: Date | null;
  brightDawn?: Date | null;
}

export interface ResolvedWindow {
  start: Date;
  end: Date;
  /** The twilight actually used: astronomical falls back to nautical where it never gets that dark. */
  darkness: WindowDarkness;
}

/** Full dark shorter than this, before the site's offsets, is not worth setting up for: the window starts at nautical dark. */
const MIN_FULL_DARK_MS = 2 * 3_600_000;

/** The Sun must be at least this far down for an hour of a bright night to count. */
export const BRIGHT_SUN_DEPTH = 9;

/** Sky brightness in V magnitudes per square arcsecond to nanolamberts (Garstang). */
const nanolamberts = (v: number): number => 34.08 * Math.exp(20.7233 - 0.92104 * v);
const airmass = (zenithDeg: number): number => (1 - 0.96 * Math.sin((zenithDeg * Math.PI) / 180) ** 2) ** -0.5;
/** A full Moon 60 degrees from overhead and 90 from the target, straight up (Krisciunas and Schaefer 1991). */
const FULL_MOON_SKY = 10 ** (-0.4 * 3.84) * (10 ** 5.36 * 1.06 + 10 ** (6.15 - 90 / 40))
  * 10 ** (-0.4 * 0.172 * airmass(60)) * (1 - 10 ** (-0.4 * 0.172 * airmass(0)));
const DARK_SKY = nanolamberts(21.6);

/**
 * Twilight in the sky when the Sun is `sunDepthDeg` below the horizon, relative to a full Moon, so the score can take it
 * off on the scale it already uses for moonlight. Zenith brightness in V from Patat and others (2006), fitted from 5 to
 * 15 degrees. Nothing from 15.5 down; 99 above 5, where nothing is left.
 */
export function twilightLight(sunDepthDeg: number): number {
  if (sunDepthDeg >= 15.5) return 0;
  if (sunDepthDeg < 5) return 99;
  const x = sunDepthDeg - 5;
  return Math.max(0, nanolamberts(11.84 + 1.518 * x - 0.057 * x * x) - DARK_SKY) / FULL_MOON_SKY;
}

/** The window for one night's twilight times. Null when there is no night, or the offsets leave nothing. */
export function resolveWindow(t: TwilightDates, prefs: ImagingWindowPrefs): ResolvedWindow | null {
  const span = (dusk: Date | null | undefined, dawn: Date | null | undefined) => (dusk && dawn && dawn > dusk ? { dusk, dawn } : null);
  const full = prefs.darkness === 'astronomical' ? span(t.astronomicalDusk, t.astronomicalDawn) : null;
  const nautical = span(t.nauticalDusk, t.nauticalDawn);
  let darkness: WindowDarkness = 'astronomical';
  let night = full;
  if (!full || (nautical && full.dawn.getTime() - full.dusk.getTime() < MIN_FULL_DARK_MS)) {
    darkness = 'nautical';
    night = nautical;
  }
  if (!night) {
    darkness = 'bright';
    night = span(t.brightDusk, t.brightDawn);
  }
  if (!night) return null;
  const { dusk, dawn } = night;
  const start = new Date(dusk.getTime() + clampOffset(prefs.startOffsetMin) * 60_000);
  const end = new Date(dawn.getTime() - clampOffset(prefs.endOffsetMin) * 60_000);
  if (end <= start) return null;
  return { start, end, darkness };
}

/** A site's window settings, defaulting whatever is missing (an older server sends none). */
export function windowPrefsOf(site: { darkness?: DarknessLevel; windowStartOffsetMin?: number; windowEndOffsetMin?: number } | null | undefined): ImagingWindowPrefs {
  return {
    darkness: site?.darkness === 'nautical' ? 'nautical' : 'astronomical',
    startOffsetMin: clampOffset(site?.windowStartOffsetMin),
    endOffsetMin: clampOffset(site?.windowEndOffsetMin),
  };
}

/** Why a night has no imaging window: the sky never gets dark enough, the Sun never sets, or the site's offsets leave nothing. */
export type NoWindowReason = 'twilight' | 'sun_up' | 'settings';

/** Null when the night has a window. `sunUp`: the Sun stays above the horizon all night. */
export function noWindowReason(t: TwilightDates, prefs: ImagingWindowPrefs, sunUp: boolean): NoWindowReason | null {
  if (resolveWindow(t, prefs)) return null;
  if (sunUp) return 'sun_up';
  return resolveWindow(t, { ...prefs, startOffsetMin: 0, endOffsetMin: 0 }) ? 'settings' : 'twilight';
}
