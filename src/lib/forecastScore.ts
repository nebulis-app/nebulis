/**
 * Visibility scoring for the Sky Forecast.
 *
 * Extracted from ForecastPage so the hero timeline, the hour strip, and the
 * detail panel all read one implementation. The maths is unchanged from the
 * original page-local version; only its home moved.
 */
import type { NoWindowReason } from './imagingWindow';
import type { ForecastHour } from './api/planner';
import { formatClock } from './formatLocale';
import type { NightVerdict } from './nightVerdict';

/** The band label and recommendation sentence both live in common.json (not
 *  forecast.json/planner.json) since this scoring engine is shared by the
 *  Forecast page and the Planner's night hero/schedule — see the header
 *  comment above. Callers already have a `t` from their own useTranslation()
 *  call; pass it straight through rather than this module owning a hook. */
export type TFunc = (key: string, opts?: Record<string, unknown>) => string;

export interface VisibilityResult {
  score: number;
  label: string;
  /** Tailwind text class, kept for the light/dark call sites that expect one. */
  color: string;
  /** Raw hex for SVG fills, glows, and gradients that cannot use a class. */
  hex: string;
  recommendation: string;
  /** Each 0-100, where 100 costs the hour nothing. */
  breakdown: { clouds: number; moon: number; haze: number; upperWind: number };
  dewWarning: boolean;
}

export interface DarkWindow {
  start: number;
  end: number;
}

/** i18n key per seeing value, resolved against `hourDetail.seeingName.*`.
 *  Index 0 is unused: the model numbers seeing 1 (excellent) through 5 (bad),
 *  and `hour.seeing` is null when it has no value for that hour. Shared by the
 *  hour detail panel and the imaging window table so the two name the same
 *  seeing number the same way. */
export const SEEING_KEYS = ['', 'excellent', 'good', 'average', 'poor', 'bad'] as const;

/**
 * Score bands, ordered high to low. One table drives the label, the Tailwind
 * text class, the SVG stroke class, and the raw hex, so a band can never
 * disagree with itself across the four call sites that used to hardcode it.
 */
const SCORE_BANDS: { min: number; labelKey: string; color: string; stroke: string; hex: string }[] = [
  { min: 85, labelKey: 'scoreBand.ideal', color: 'text-emerald-400', stroke: 'stroke-emerald-400', hex: '#34d399' },
  { min: 70, labelKey: 'scoreBand.great', color: 'text-emerald-500', stroke: 'stroke-emerald-500', hex: '#10b981' },
  { min: 55, labelKey: 'scoreBand.good',  color: 'text-blue-400',    stroke: 'stroke-blue-400',    hex: '#60a5fa' },
  { min: 40, labelKey: 'scoreBand.fair',  color: 'text-amber-400',   stroke: 'stroke-amber-400',   hex: '#fbbf24' },
  { min: 25, labelKey: 'scoreBand.poor',  color: 'text-orange-500',  stroke: 'stroke-orange-500',  hex: '#f97316' },
  { min: 0,  labelKey: 'scoreBand.bad',   color: 'text-red-500',     stroke: 'stroke-red-500',     hex: '#ef4444' },
];

/** Night-theme equivalent of SCORE_BANDS. Same thresholds and labels, but
 *  every hue collapses to one red ladder. The lowest step still reads at 3:1 on
 *  every Night surface, so a score band never
 *  renders green/blue/amber/orange while red-light mode is protecting the
 *  viewer's dark adaptation. Brightness still carries the good/bad signal;
 *  hue no longer does. */
const NIGHT_SCORE_BANDS: { min: number; labelKey: string; color: string; stroke: string; hex: string }[] = [
  { min: 85, labelKey: 'scoreBand.ideal', color: 'text-[#ff5050]', stroke: 'stroke-[#ff5050]', hex: '#ff5050' },
  { min: 70, labelKey: 'scoreBand.great', color: 'text-[#f04444]', stroke: 'stroke-[#f04444]', hex: '#f04444' },
  { min: 55, labelKey: 'scoreBand.good',  color: 'text-[#e63b3b]', stroke: 'stroke-[#e63b3b]', hex: '#e63b3b' },
  { min: 40, labelKey: 'scoreBand.fair',  color: 'text-[#d63636]', stroke: 'stroke-[#d63636]', hex: '#d63636' },
  { min: 25, labelKey: 'scoreBand.poor',  color: 'text-[#c63232]', stroke: 'stroke-[#c63232]', hex: '#c63232' },
  { min: 0,  labelKey: 'scoreBand.bad',   color: 'text-[#b83030]', stroke: 'stroke-[#b83030]', hex: '#b83030' },
];

function bandFor(score: number, isNight = false) {
  const bands = isNight ? NIGHT_SCORE_BANDS : SCORE_BANDS;
  return bands.find(b => score >= b.min) ?? bands[bands.length - 1];
}

export function scoreRingColor(score: number, isNight = false): string {
  return bandFor(score, isNight).stroke;
}

export function scoreHex(score: number, isNight = false): string {
  return bandFor(score, isNight).hex;
}

/** The same bands in ink dark enough to read on both the pale light-theme panel and the page canvas (WCAG 4.5:1 or better). */
const LIGHT_PANEL_HEX = ['#065f46', '#065f46', '#1d4ed8', '#92400e', '#9a3412', '#991b1b'];

/** The band's color for text drawn on a pale panel. Night keeps its red ladder. */
export function scoreInkHex(score: number, isNight = false): string {
  if (isNight) return bandFor(score, true).hex;
  const bands = SCORE_BANDS;
  const index = bands.findIndex(b => score >= b.min);
  return LIGHT_PANEL_HEX[index === -1 ? bands.length - 1 : index];
}

export function scoreLabel(score: number, t: TFunc): string {
  return t(bandFor(score).labelKey, { ns: 'common' });
}

export function scoreTextColor(score: number, isNight = false): string {
  return bandFor(score, isNight).color;
}

export function scoreBgColor(score: number, isDark: boolean, isNight = false): string {
  if (isNight) {
    // Same red ladder as NIGHT_SCORE_BANDS, dimmed to a wash for a card background.
    if (score >= 85) return 'bg-[#cc3333]/10 border-[#cc3333]/30';
    if (score >= 70) return 'bg-[#b82e2e]/5 border-[#b82e2e]/20';
    if (score >= 55) return 'bg-[#a02828]/5 border-[#a02828]/20';
    if (score >= 40) return 'bg-[#882222]/5 border-[#882222]/20';
    return 'bg-[#661a1a]/5 border-[#661a1a]/20';
  }
  if (score >= 85) return isDark ? 'bg-emerald-500/10 border-emerald-500/30' : 'bg-emerald-50 border-emerald-200';
  if (score >= 70) return isDark ? 'bg-emerald-500/5 border-emerald-500/20' : 'bg-emerald-50/50 border-emerald-100';
  if (score >= 55) return isDark ? 'bg-blue-500/5 border-blue-500/20' : 'bg-blue-50/50 border-blue-100';
  if (score >= 40) return isDark ? 'bg-amber-500/5 border-amber-500/20' : 'bg-amber-50/50 border-amber-100';
  return isDark ? 'bg-red-500/5 border-red-500/20' : 'bg-red-50/50 border-red-100';
}

/** Moonlight relative to a full Moon, from the lit percentage (Krisciunas and Schaefer 1991). Half lit is 0.09, not 0.5. */
export function moonLight(litPercent: number): number {
  const phase = (Math.acos(Math.min(1, Math.max(-1, (2 * litPercent) / 100 - 1))) * 180) / Math.PI;
  return 10 ** (-0.4 * (0.026 * phase + 4e-9 * phase ** 4));
}

/** 0 at `from`, 1 at `to`, straight in between. An unknown value takes nothing away. */
const ramp = (v: number | null | undefined, from: number, to: number): number =>
  v == null ? 0 : Math.min(1, Math.max(0, (v - from) / (to - from)));

/**
 * How good an hour is, 0-100: the share of clear sky, less what moonlight, haze and fast upper wind take from it. Clouds
 * multiply everything else, so an overcast hour is 0 whatever the Moon does. The server's `hourScore`
 * (server/lib/nightScore.ts) is the same formula; nightScoreParity.test.ts holds the two together.
 */
export function calculateVisibilityScore(
  hour: ForecastHour,
  moonIllumination: number,
  timeZone: string | undefined,
  darkWindow: DarkWindow | null | undefined,
  t: TFunc,
  isNightTheme = false,
  /** For a filter that keeps most moonlight out. */
  narrowband = false,
): VisibilityResult {
  const clear = 1 - Math.min(100, Math.max(0, hour.cloudCover)) / 100;

  // The Moon counts only while it's
  // actually dark and the Moon is above the horizon. Prefer the real dark window (astronomical/nautical twilight)
  // so deep-winter early-dark and high-summer pre-dawn hours are classed
  // correctly; fall back to a fixed 19:00-05:00 band if no window is known.
  const tMs = new Date(hour.time).getTime();
  const isNight = darkWindow
    ? tMs >= darkWindow.start && tMs <= darkWindow.end
    : (() => {
        const hourOfDay = localHour(new Date(hour.time), timeZone);
        return hourOfDay >= 19 || hourOfDay <= 5;
      })();
  const moonDown = isNight && hour.moonUp === false;
  const moon = isNight && !moonDown ? moonLight(moonIllumination) : 0;
  const haze = ramp(hour.aerosol, 0.15, 0.6);
  const upperWind = ramp(hour.upperWind, 100, 200);

  // Dew risk: temp within 3°C of dew point means equipment may dew over
  const dewWarning = (hour.temperature - hour.dewPoint) < 3;

  // Twilight counts on the Moon's scale, and only inside a dark window (the server's `hourScore`).
  const twilight = darkWindow && isNight ? hour.twilight ?? 0 : 0;
  const quality = 1 - (narrowband ? 0.1 : 0.35) * (moon + twilight) - 0.1 * haze - 0.05 * upperWind;
  const score = Math.round(100 * clear * Math.max(0, quality));

  const band = bandFor(score, isNightTheme);

  return {
    score,
    label: t(band.labelKey, { ns: 'common' }),
    color: band.color,
    hex: band.hex,
    // A clear hour in bright twilight scores low, but nothing is wrong with the sky: say what it is good for instead.
    recommendation: twilight > 0.5 && score < 55 && hour.cloudCover <= 30
      ? t('scoreRecommendation.brightNight', { ns: 'common' })
      : getRecommendation(score, hour, moonDown ? 0 : moonIllumination, t),
    dewWarning,
    breakdown: {
      clouds: Math.round(clear * 100),
      moon: Math.round((1 - moon) * 100),
      haze: Math.round((1 - haze) * 100),
      upperWind: Math.round((1 - upperWind) * 100),
    },
  };
}

function getRecommendation(score: number, hour: ForecastHour, moonIllumination: number, t: TFunc): string {
  const key = (name: string) => t(`scoreRecommendation.${name}`, { ns: 'common' });
  if (score < 25) return key('overcast');
  if (score < 40) return key('marginal');
  if (hour.cloudCover > 50) return key('partlyCloudy');
  if (moonIllumination > 70 && score >= 55) return key('brightMoon');
  if (moonIllumination < 20 && score >= 70) return key('darkSkies');
  if (score >= 85) return key('excellent');
  if (score >= 70) return key('good');
  if (score >= 55) return key('decent');
  return key('limited');
}

export function localHour(date: Date, timeZone?: string): number {
  if (!timeZone) return date.getHours();
  try {
    // 'en-US' here is locale-invariant PARSING (formatToParts pulls the hour
    // digit), not display — see formatLocale.ts's header comment.
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
    return parseInt(parts.find(p => p.type === 'hour')?.value ?? '0', 10);
  } catch {
    return date.getHours();
  }
}

export function formatTime(iso: string, timeZone?: string): string {
  if (!iso) return '-';
  try {
    return formatClock(new Date(iso), timeZone);
  } catch {
    return '-';
  }
}

export function formatTemp(celsius: number, unit: 'celsius' | 'fahrenheit'): string {
  if (unit === 'fahrenheit') return `${Math.round(celsius * 9 / 5 + 32)}°F`;
  return `${Math.round(celsius)}°C`;
}

export function formatWind(kmh: number, unit: 'mph' | 'kmh'): string {
  if (unit === 'mph') return `${Math.round(kmh * 0.621371)} mph`;
  return `${Math.round(kmh)} km/h`;
}

/**
 * The intervals inside [t0, t1] during which the Moon is above the horizon.
 *
 * A rise later than the set means the Moon was already up when the window
 * opened and comes back up before it closes, which is why that case yields two
 * spans rather than none.
 *
 * An empty result means the Moon is down for the whole window, or that neither
 * rise nor set is known. Those two are deliberately indistinguishable here: a
 * caller that must not claim "down" from missing data checks the inputs itself,
 * which both the night ribbon and the imaging window table do.
 */
export function moonUpSpans(
  t0: number,
  t1: number,
  moonRiseIso: string | null,
  moonSetIso: string | null,
): Array<[number, number]> {
  const rise = moonRiseIso ? new Date(moonRiseIso).getTime() : null;
  const set = moonSetIso ? new Date(moonSetIso).getTime() : null;
  if (rise === null && set === null) return [];

  const spans: Array<[number, number]> = [];
  if (rise !== null && set !== null) {
    if (rise < set) spans.push([rise, set]);
    else {
      spans.push([t0, set]);
      spans.push([rise, t1]);
    }
  } else if (rise !== null) {
    spans.push([rise, t1]);
  } else if (set !== null) {
    spans.push([t0, set]);
  }

  return spans
    .map(([a, b]): [number, number] => [Math.max(t0, a), Math.min(t1, b)])
    .filter(([a, b]) => b > a);
}

/** The night in one line (`nightVerdict`), in the viewer's language. */
export function verdictText(
  verdict: NightVerdict, timeZone: string | undefined, t: TFunc, reason?: NoWindowReason | null,
  /** A bright night: a clear one is not to be read as a dark one. */
  bright?: boolean,
): string {
  const clock = (ms: number) => formatTime(new Date(ms).toISOString(), timeZone);
  const key = `nightVerdict.${verdict.kind}`;
  if (bright && ['clearAll', 'clearFromTo', 'clearParts'].includes(verdict.kind)) return t('nightVerdict.brightClear', { ns: 'common' });
  switch (verdict.kind) {
    case 'clearFromTo': return t(key, { ns: 'common', from: clock(verdict.from), to: clock(verdict.to) });
    case 'clearParts': return t(key, { ns: 'common', hours: verdict.hours });
    case 'clearOver': return t(key, { ns: 'common', time: clock(verdict.at) });
    case 'noDarkness': return t(reason === 'sun_up' ? 'nightVerdict.sunUp' : reason === 'settings' ? 'nightVerdict.noWindowSettings' : key, { ns: 'common' });
    default: return t(key, { ns: 'common' });
  }
}
