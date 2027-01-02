/**
 * Moon-proximity warning for scheduled imaging blocks.
 *
 * Server-side port of src/lib/moonProximity.ts (browser copy retained for
 * client-side chart rendering, which is display-only). This is the canonical
 * implementation used by the planner's scheduling and verdict endpoints, so
 * every client sees the same moon-avoidance verdict for the same block.
 *
 * The threshold for "the moon is going to wreck this shot" depends on the
 * moon's illumination. A 10% crescent at 30° away is fine; a 90% gibbous at
 * 30° is a glow-fest. We sample the block, find the smallest angular
 * separation, and compare against a phase-scaled threshold.
 *
 * Threshold heuristic (degrees, by illumination):
 *
 *     New (0%)       25°
 *     Crescent (25%) 40°
 *     Quarter (50%)  55°
 *     Gibbous (75%)  70°
 *     Full (100%)    85°
 *
 * = 25 + (illum × 0.6). Matches common DSO imaging guidance.
 *
 * That is the broadband (L/RGB, one-shot color without a filter) threshold.
 * Narrowband filters (Ha, OIII, SII, dual/tri-band) pass a few nanometres
 * around the emission lines and reject most of the moonlight, so they hold up
 * much closer to the Moon:
 *
 *     New (0%) 15°   Quarter (50%) 27.5°   Full (100%) 40°
 *
 * = 15 + (illum × 0.25). Conservative for 3 nm mono filters, about right for
 * the 7 nm dual-band filters used on color cameras.
 *
 * Verdicts:
 *   ok       — min separation ≥ threshold, OR moon below horizon the whole block
 *   caution  — within 15° of threshold (yellow)
 *   warning  — more than 15° below threshold (red)
 */
import SunCalc from 'suncalc';
import { altAz } from './astroCalc.js';
import { MOON_DISTANCE } from './best/constants.js';

export type MoonVerdict = 'ok' | 'caution' | 'warning';

export interface MoonProximityResult {
  verdict: MoonVerdict;
  minSeparation: number;
  threshold: number;
  worstAt: Date | null;
  moonAltAtWorst: number;
  reason: string;
}

/** What a block is shot through. */
export type FilterBand = 'broadband' | 'narrowband';

export function moonThresholdForIllumination(illumPercent: number, band: FilterBand = 'broadband'): number {
  const illum = Math.max(0, Math.min(100, illumPercent));
  return band === 'narrowband' ? 15 + illum * 0.25 : 25 + illum * 0.6;
}

/** Verdict for a separation against a threshold (bands described above). */
export function moonVerdictFor(minSeparation: number, threshold: number): MoonVerdict {
  if (minSeparation >= threshold) return 'ok';
  return minSeparation >= threshold - 15 ? 'caution' : 'warning';
}

/** Degrees from the Moon under which Plan My Night never offers an object, whatever it is shot through. */
export function minMoonDistance(illumPercent: number): number {
  const illum = Math.max(0, Math.min(100, illumPercent));
  return MOON_DISTANCE.thin + (MOON_DISTANCE.full - MOON_DISTANCE.thin) * illum / 100;
}

/**
 * The label on a planner block: red only where Plan My Night would never put an object, a caution up to the filter's
 * distance. `moonVerdictFor` is the stricter reading that suggestions (Explore, goal filters) are still picked by.
 */
export function blockVerdictFor(minSeparation: number, threshold: number, illumPercent: number): MoonVerdict {
  if (minSeparation >= threshold) return 'ok';
  return minSeparation < minMoonDistance(illumPercent) ? 'warning' : 'caution';
}

export function separationFromAltAz(alt1: number, az1: number, alt2: number, az2: number): number {
  const DEG = Math.PI / 180;
  const sinA = Math.sin(alt1 * DEG) * Math.sin(alt2 * DEG);
  const cosA = Math.cos(alt1 * DEG) * Math.cos(alt2 * DEG) * Math.cos((az1 - az2) * DEG);
  const cosD = Math.max(-1, Math.min(1, sinA + cosA));
  return Math.acos(cosD) / DEG;
}

/**
 * Get the moon's alt/az in the *standard* convention (0° = North, 90° = East),
 * matching `astroCalc.ts`'s altAz. SunCalc internally measures azimuth from
 * south (0 = S, +π/2 = W); we add 180° to convert. SunCalc's altitude already
 * includes atmospheric refraction (see suncalc's astroRefraction), so this
 * matches near-horizon behavior exactly for every client.
 */
export function moonAltAz(when: Date, lat: number, lon: number): { alt: number; az: number } {
  const m = SunCalc.getMoonPosition(when, lat, lon);
  const altDeg = (m.altitude * 180) / Math.PI;
  const azDeg = (((m.azimuth * 180) / Math.PI) + 180 + 360) % 360;
  return { alt: altDeg, az: azDeg };
}

function formatHm(d: Date, timeZone?: string): string {
  if (timeZone) {
    try {
      return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone });
    } catch {
      /* fall through */
    }
  }
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Check moon proximity for a single scheduled block.
 *
 * @param ra   Target right ascension in decimal hours.
 * @param dec  Target declination in decimal degrees.
 * @param lat  Observer latitude (degrees).
 * @param lon  Observer longitude (degrees, east positive).
 * @param start  Start of the block.
 * @param end    End of the block.
 * @param illumPercent  Tonight's moon illumination (0-100).
 * @param stepMinutes   Sample cadence.
 */
export function checkMoonProximity(
  ra: number,
  dec: number,
  lat: number,
  lon: number,
  start: Date,
  end: Date,
  illumPercent: number,
  stepMinutes = 5,
  timeZone?: string,
  /** Filter type of the block; decides the threshold. */
  band: FilterBand = 'broadband',
): MoonProximityResult {
  const threshold = moonThresholdForIllumination(illumPercent, band);
  const stepMs = Math.max(1, stepMinutes) * 60_000;

  let minSep = Infinity;
  let worstAt: Date | null = null;
  let moonAltAtWorst = -90;
  let moonEverUp = false;

  for (let t = start.getTime(); t <= end.getTime(); t += stepMs) {
    const when = new Date(t);
    const moon = moonAltAz(when, lat, lon);
    if (moon.alt < 0) continue; // moon under the horizon — no glare
    moonEverUp = true;
    const target = altAz(ra, dec, lat, lon, when);
    const sep = separationFromAltAz(target.alt, target.az, moon.alt, moon.az);
    if (sep < minSep) {
      minSep = sep;
      worstAt = when;
      moonAltAtWorst = moon.alt;
    }
  }

  if (!moonEverUp) {
    return { verdict: 'ok', minSeparation: Infinity, threshold, worstAt: null, moonAltAtWorst: 0, reason: '' };
  }

  const verdict = moonVerdictFor(minSep, threshold);

  const reason =
    // A non-ok verdict means minSep dropped below the threshold, which only
    // happens on a sample that also set worstAt.
    verdict === 'ok' || worstAt === null
      ? ''
      : `Moon ${Math.round(minSep)}° away at ${formatHm(worstAt, timeZone)} (recommended ≥ ${Math.round(threshold)}° at ${Math.round(illumPercent)}% illumination${band === 'narrowband' ? ', narrowband' : ''})`;

  return { verdict, minSeparation: minSep, threshold, worstAt, moonAltAtWorst, reason };
}
