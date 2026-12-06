/**
 * Coordinate text for the Seestar control page. Parses what people type or the
 * catalog returns ("05h 35m 16.5s", "5:35:16.5", "5.588", "83.82°", "-05° 23′ 23″",
 * or both on one line) and formats the mount's decimal readout back into sexagesimal.
 * The Mac app has a copy (CoordinateInput.swift); both run the cases in
 * tests/fixtures/coordinates/coordinate-input.golden.json.
 */

const NUMBER = String.raw`\d+(?:\.\d+)?`;
const NUMBER_RE = new RegExp(`^${NUMBER}$`);

/** Trims, turns typographic minus signs into "-" and a decimal comma ("5,5") into a point. */
function normalize(text: string): string {
  return text.trim().replace(/[\u2212\u2013\u2014]/g, '-').replace(/(\d),(\d)/g, '$1.$2');
}

/** Splits "05h 35m 16.5s" / "5:35:16.5" / "5 35 16.5" / "83d 49m" into numeric parts. */
function sexagesimalParts(text: string): number[] | null {
  const cleaned = text.replace(/deg/gi, ' ').replace(/[hmsd°'′"″:]/gi, ' ').trim();
  if (!cleaned) return null;
  const tokens = cleaned.split(/\s+/);
  if (tokens.length > 3 || !tokens.every(t => NUMBER_RE.test(t))) return null;
  return tokens.map(Number);
}

/** True when an RA is written in degrees: a degree sign, "d" or "deg", and no "h". */
function raInDegrees(text: string): boolean {
  return !/h/i.test(text) && /°|\d\s*d(?:eg)?(?![a-z])/i.test(text);
}

/**
 * Right ascension to decimal hours, 0 up to 24. A bare number is hours; a number with a degree sign, "d" or "deg"
 * ("83.82°", "83d 49m") is degrees and is divided by 15. RA is never signed.
 */
export function parseRaHours(text: string): number | null {
  const trimmed = normalize(text);
  if (/^[+-]/.test(trimmed)) return null;
  const parts = sexagesimalParts(trimmed);
  if (!parts) return null;
  const [a, m = 0, s = 0] = parts;
  if (m >= 60 || s >= 60) return null;
  const value = a + m / 60 + s / 3600;
  if (raInDegrees(trimmed)) return value < 360 ? value / 15 : null;
  return value < 24 ? value : null;
}

/**
 * True for a bare number that is too big to be hours but fits in degrees, such as "83.82" pasted from SIMBAD. The
 * page uses it to say "add ° for degrees" rather than a plain "not valid".
 */
export function raLooksLikeDegrees(text: string): boolean {
  const trimmed = normalize(text);
  if (!NUMBER_RE.test(trimmed)) return false;
  const value = Number(trimmed);
  return value >= 24 && value < 360;
}

/** Declination to decimal degrees, -90 to 90. A bare number is degrees. The sign covers the whole value, so "-00° 30′" is -0.5. */
export function parseDecDegrees(text: string): number | null {
  const trimmed = normalize(text);
  if (/h/i.test(trimmed)) return null;
  const negative = trimmed.startsWith('-');
  const parts = sexagesimalParts(trimmed.replace(/^[+-]\s*/, ''));
  if (!parts) return null;
  const [d, m = 0, s = 0] = parts;
  if (m >= 60 || s >= 60) return null;
  const degrees = (negative ? -1 : 1) * (d + m / 60 + s / 3600);
  return degrees >= -90 && degrees <= 90 ? degrees : null;
}

export interface CoordinatePair { ra: number; dec: number }

/** The ways one line of text can split into an RA part and a Dec part, most certain first. */
function pairSplits(text: string): Array<[string, string]> {
  const splits: Array<[string, string]> = [];
  // "5.5, -12" or "5.5; -12" or "5.5 / -12". A decimal comma has already become a point.
  const separated = text.split(/\s*[;,/]\s*/).filter(Boolean);
  if (separated.length === 2) splits.push([separated[0], separated[1]]);
  // RA is never signed, so the first sign starts the Dec: "05 35 17.3 -05 23 28".
  const signed = /^([^+-]+?)\s*([+-].*)$/.exec(text);
  if (signed) splits.push([signed[1], signed[2]]);
  // An RA written with an "h" ends at its last unit: "05h35m17s 22d00m52s".
  const hours = new RegExp(String.raw`^(${NUMBER}\s*h(?:\s*${NUMBER}\s*m)?(?:\s*${NUMBER}\s*s)?)\s*(.+)$`, 'i').exec(text);
  if (hours) splits.push([hours[1], hours[2]]);
  // Otherwise the same number of parts each: "5.5 12", "5:35 22:01", "05 35 17 22 00 52".
  const tokens = text.split(/\s+/);
  if (tokens.length % 2 === 0 && tokens.length <= 6) {
    splits.push([tokens.slice(0, tokens.length / 2).join(' '), tokens.slice(tokens.length / 2).join(' ')]);
  }
  return splits;
}

/**
 * One line holding both coordinates, as Stellarium, SIMBAD and catalogs copy them out: "05 35 17.3 -05 23 28",
 * "RA 5h35m17s Dec +22d00m52s", "83.82°, -5.39". Each part follows the field rules above. Null when it is not a pair.
 */
export function parseCoordinatePair(text: string): CoordinatePair | null {
  const cleaned = normalize(text).replace(/(?:^|\s)(?:ra|dec|α|δ)\s*[:=]?/gi, ' ').trim();
  if ((cleaned.match(/\d+/g) ?? []).length < 2) return null;
  for (const [raText, decText] of pairSplits(cleaned)) {
    const ra = parseRaHours(raText);
    const dec = parseDecDegrees(decText);
    if (ra !== null && dec !== null) return { ra, dec };
  }
  return null;
}

export function formatRaHms(hours: number): string {
  let tenths = Math.round((((hours % 24) + 24) % 24) * 36000) % 864000;
  const h = Math.floor(tenths / 36000); tenths -= h * 36000;
  const m = Math.floor(tenths / 600); tenths -= m * 600;
  return `${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m ${(tenths / 10).toFixed(1).padStart(4, '0')}s`;
}

export function formatDecDms(degrees: number): string {
  let secs = Math.round(Math.abs(degrees) * 3600);
  const d = Math.floor(secs / 3600); secs -= d * 3600;
  const m = Math.floor(secs / 60); secs -= m * 60;
  const sign = degrees < 0 ? '-' : '+';
  return `${sign}${String(d).padStart(2, '0')}° ${String(m).padStart(2, '0')}′ ${String(secs).padStart(2, '0')}″`;
}
