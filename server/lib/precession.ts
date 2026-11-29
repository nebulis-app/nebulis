/**
 * J2000 <-> epoch-of-date equatorial coordinates (IAU 1976 precession, the
 * rigorous method in Meeus, Astronomical Algorithms ch. 21).
 *
 * A Seestar reports ASCOM EquatorialSystem 1 (local topocentric, effectively
 * "JNow"), while the catalog stores J2000. Without this a go-to lands about
 * 0.35 degrees off in 2026, a quarter of the S50's field. Nutation, aberration
 * and refraction are left out: they total under 0.01 degree and the Seestar
 * plate-solves its own pointing anyway.
 */

const ARCSEC = Math.PI / (180 * 3600);
const HOURS_TO_RAD = Math.PI / 12;
const DEG_TO_RAD = Math.PI / 180;
const J2000_JD = 2451545.0;
const UNIX_EPOCH_JD = 2440587.5;

export interface Equatorial {
  /** Hours, 0 up to 24. */
  ra: number;
  /** Degrees, -90 to 90. */
  dec: number;
}

function julianCenturiesSinceJ2000(date: Date): number {
  const jd = date.getTime() / 86_400_000 + UNIX_EPOCH_JD;
  return (jd - J2000_JD) / 36525;
}

/** Positions at J2000 to the equinox of `date`. */
export function precessFromJ2000(coords: Equatorial, date: Date): Equatorial {
  const t = julianCenturiesSinceJ2000(date);
  const zeta = (2306.2181 * t + 0.30188 * t * t + 0.017998 * t ** 3) * ARCSEC;
  const z = (2306.2181 * t + 1.09468 * t * t + 0.018203 * t ** 3) * ARCSEC;
  const theta = (2004.3109 * t - 0.42665 * t * t - 0.041833 * t ** 3) * ARCSEC;

  const alpha0 = coords.ra * HOURS_TO_RAD;
  const delta0 = coords.dec * DEG_TO_RAD;
  const a = Math.cos(delta0) * Math.sin(alpha0 + zeta);
  const b = Math.cos(theta) * Math.cos(delta0) * Math.cos(alpha0 + zeta) - Math.sin(theta) * Math.sin(delta0);
  const c = Math.sin(theta) * Math.cos(delta0) * Math.cos(alpha0 + zeta) + Math.cos(theta) * Math.sin(delta0);

  const ra = (((Math.atan2(a, b) + z) / HOURS_TO_RAD) % 24 + 24) % 24;
  const dec = Math.asin(Math.max(-1, Math.min(1, c))) / DEG_TO_RAD;
  return { ra, dec };
}

/**
 * Positions at the equinox of `date` back to J2000. Solved by fixed-point
 * iteration on the forward transform. The shift is under a degree, so it
 * converges in a few steps; close to a pole the RA correction is amplified and
 * it takes more, hence the loop runs until the update stops mattering.
 */
export function precessToJ2000(coords: Equatorial, date: Date): Equatorial {
  let guess: Equatorial = coords;
  for (let i = 0; i < 50; i++) {
    const forward = precessFromJ2000(guess, date);
    let dRa = coords.ra - forward.ra;
    if (dRa > 12) dRa -= 24;
    if (dRa < -12) dRa += 24;
    const dDec = coords.dec - forward.dec;
    guess = {
      ra: (((guess.ra + dRa) % 24) + 24) % 24,
      dec: Math.max(-90, Math.min(90, guess.dec + dDec)),
    };
    if (Math.abs(dRa) < 1e-12 && Math.abs(dDec) < 1e-11) break;
  }
  return guess;
}
