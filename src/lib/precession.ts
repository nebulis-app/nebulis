/**
 * J2000 <-> epoch-of-date equatorial coordinates (IAU 1976 precession, Meeus chapter 21). The telescope reports
 * ASCOM EquatorialSystem 1 (topocentric, effectively JNow) and the catalog/Stellarium object panels are J2000;
 * positions have to cross this boundary exactly once or a go-to lands about 0.35° off in 2026.
 */
const ARCSEC = Math.PI / (180 * 3600);
const HOURS_TO_RAD = Math.PI / 12;
const DEG_TO_RAD = Math.PI / 180;

export interface Equatorial {
  ra: number;
  dec: number;
}

function centuriesSinceJ2000(date: Date): number {
  const jd = date.getTime() / 86_400_000 + 2440587.5;
  return (jd - 2451545.0) / 36525;
}

export function precessFromJ2000(coords: Equatorial, date: Date): Equatorial {
  const t = centuriesSinceJ2000(date);
  const zeta = (2306.2181 * t + 0.30188 * t * t + 0.017998 * t ** 3) * ARCSEC;
  const z = (2306.2181 * t + 1.09468 * t * t + 0.018203 * t ** 3) * ARCSEC;
  const theta = (2004.3109 * t - 0.42665 * t * t - 0.041833 * t ** 3) * ARCSEC;
  const alpha0 = coords.ra * HOURS_TO_RAD;
  const delta0 = coords.dec * DEG_TO_RAD;
  const a = Math.cos(delta0) * Math.sin(alpha0 + zeta);
  const b = Math.cos(theta) * Math.cos(delta0) * Math.cos(alpha0 + zeta) - Math.sin(theta) * Math.sin(delta0);
  const c = Math.sin(theta) * Math.cos(delta0) * Math.cos(alpha0 + zeta) + Math.cos(theta) * Math.sin(delta0);
  return {
    ra: (((Math.atan2(a, b) + z) / HOURS_TO_RAD) % 24 + 24) % 24,
    dec: Math.asin(Math.max(-1, Math.min(1, c))) / DEG_TO_RAD,
  };
}

export function precessToJ2000(coords: Equatorial, date: Date): Equatorial {
  let guess = coords;
  for (let i = 0; i < 50; i++) {
    const forward = precessFromJ2000(guess, date);
    let dRa = coords.ra - forward.ra;
    if (dRa > 12) dRa -= 24;
    if (dRa < -12) dRa += 24;
    const dDec = coords.dec - forward.dec;
    guess = { ra: (((guess.ra + dRa) % 24) + 24) % 24, dec: Math.max(-90, Math.min(90, guess.dec + dDec)) };
    if (Math.abs(dRa) < 1e-12 && Math.abs(dDec) < 1e-11) break;
  }
  return guess;
}
