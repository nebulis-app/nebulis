/**
 * The imaging window of a night, as the site's owner wants it.
 *
 * By default it is the astronomical night (the Sun 18° below the horizon), or the nautical night (12°) where it
 * never gets that dark. A site can instead start from the nautical night, which narrowband imaging often does (the
 * filters cut most of the twilight glow), and can move either end by a number of minutes: start later than dark,
 * stop before dawn, or the other way round.
 *
 * This is the ONE place that turns twilight times into "tonight" for a site. Twilight times themselves stay physical
 * (`NightWindow.astronomicalDusk` and friends); everything that scores, plans, ranks or alerts reads `NightWindow.imaging`,
 * which `getNightWindow` fills from here. `tests/backend/imagingWindowGuard.test.ts` fails when another module
 * reads the raw astronomical times to build a window of its own.
 *
 * Leaf module: it imports nothing, so `astroCalc.ts` can use it.
 */

export const DARKNESS_LEVELS = ['astronomical', 'nautical'] as const;
export type DarknessLevel = (typeof DARKNESS_LEVELS)[number];

/** The twilight a night's window really starts from. `bright` (Sun below 9 degrees) is never a setting: it is what is
 *  left where nautical dark never comes. */
export type WindowDarkness = DarknessLevel | 'bright';

export interface ImagingWindowPrefs {
  /** Which twilight the window starts from. */
  darkness: DarknessLevel;
  /** Minutes after that dusk the window opens; negative opens it before. */
  startOffsetMin: number;
  /** Minutes before that dawn the window closes; negative closes it after. */
  endOffsetMin: number;
}

export const DEFAULT_WINDOW_PREFS: ImagingWindowPrefs = { darkness: 'astronomical', startOffsetMin: 0, endOffsetMin: 0 };

/** How far either end may be moved, in minutes. Beyond that the window would no longer be about the night. */
export const WINDOW_OFFSET_MIN = -180;
export const WINDOW_OFFSET_MAX = 360;

export function clampOffset(v: unknown): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : 0;
  return Math.min(WINDOW_OFFSET_MAX, Math.max(WINDOW_OFFSET_MIN, n));
}

export function isDarknessLevel(v: unknown): v is DarknessLevel {
  return typeof v === 'string' && (DARKNESS_LEVELS as readonly string[]).includes(v);
}

/** True when the prefs give the window every site had before the setting existed. */
export function isDefaultWindow(p: ImagingWindowPrefs): boolean {
  return p.darkness === 'astronomical' && p.startOffsetMin === 0 && p.endOffsetMin === 0;
}

/** A short stable string for cache keys: two sites share a cached answer only when this is equal. */
export function windowPrefsKey(p: ImagingWindowPrefs): string {
  return `${p.darkness[0]}${p.startOffsetMin}:${p.endOffsetMin}`;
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
  /** The twilight actually used: astronomical falls back to nautical where it never gets astronomically dark. */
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

/**
 * The window for one night's twilight times. Null when there is no night at that level or the next one down, or when
 * the offsets leave nothing (the end not after the start).
 */
export function resolveWindow(t: TwilightDates, prefs: ImagingWindowPrefs = DEFAULT_WINDOW_PREFS): ResolvedWindow | null {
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

/** Why a night has no imaging window: the sky never gets dark enough, the Sun never sets, or the site's offsets leave nothing. */
export type NoWindowReason = 'twilight' | 'sun_up' | 'settings';

/** Null when the night has a window. `sunUp`: the Sun stays above the horizon all night. */
export function noWindowReason(t: TwilightDates, prefs: ImagingWindowPrefs, sunUp: boolean): NoWindowReason | null {
  if (resolveWindow(t, prefs)) return null;
  if (sunUp) return 'sun_up';
  return resolveWindow(t, { ...prefs, startOffsetMin: 0, endOffsetMin: 0 }) ? 'settings' : 'twilight';
}

/** The same from the forecast's ISO twilight strings (empty when the Sun does not get that low). */
export function resolveWindowFromIso(
  t: { astronomicalTwilightEnd?: string | null; astronomicalTwilightStart?: string | null; nauticalTwilightEnd?: string | null; nauticalTwilightStart?: string | null; brightTwilightEnd?: string | null; brightTwilightStart?: string | null },
  prefs: ImagingWindowPrefs = DEFAULT_WINDOW_PREFS,
): ResolvedWindow | null {
  const d = (s: string | null | undefined): Date | null => {
    if (!s) return null;
    const v = new Date(s);
    return Number.isFinite(v.getTime()) ? v : null;
  };
  return resolveWindow({
    astronomicalDusk: d(t.astronomicalTwilightEnd),
    astronomicalDawn: d(t.astronomicalTwilightStart),
    nauticalDusk: d(t.nauticalTwilightEnd),
    nauticalDawn: d(t.nauticalTwilightStart),
    brightDusk: d(t.brightTwilightEnd),
    brightDawn: d(t.brightTwilightStart),
  }, prefs);
}

/** A site's window settings, defaulting whatever is missing or out of range. */
export function windowPrefsOf(site: { darkness?: unknown; windowStartOffsetMin?: unknown; windowEndOffsetMin?: unknown } | null | undefined): ImagingWindowPrefs {
  return {
    darkness: isDarknessLevel(site?.darkness) ? site.darkness : 'astronomical',
    startOffsetMin: clampOffset(site?.windowStartOffsetMin),
    endOffsetMin: clampOffset(site?.windowEndOffsetMin),
  };
}
