/**
 * Coordinate text for the Seestar control page. Parses what people type or the
 * catalog returns ("05h 35m 16.5s", "5:35:16.5", "5.588", "-05° 23′ 23″") and
 * formats the mount's decimal readout back into sexagesimal.
 */

const NUMBER = String.raw`\d+(?:\.\d+)?`;

/** Splits "05h 35m 16.5s" / "5:35:16.5" / "5 35 16.5" into numeric parts. */
function sexagesimalParts(text: string): number[] | null {
  const cleaned = text.replace(/[hms°'′"″:]/gi, ' ').trim();
  if (!cleaned) return null;
  const tokens = cleaned.split(/\s+/);
  if (tokens.length > 3 || !tokens.every(t => new RegExp(`^${NUMBER}$`).test(t))) return null;
  return tokens.map(Number);
}

/** Right ascension to decimal hours, 0 up to 24. A bare number is hours. */
export function parseRaHours(text: string): number | null {
  const parts = sexagesimalParts(text.trim());
  if (!parts) return null;
  const [h, m = 0, s = 0] = parts;
  if (m >= 60 || s >= 60) return null;
  const hours = h + m / 60 + s / 3600;
  return hours >= 0 && hours < 24 ? hours : null;
}

/** Declination to decimal degrees, -90 to 90. A bare number is degrees. */
export function parseDecDegrees(text: string): number | null {
  const trimmed = text.trim().replace(/^[−–]/, '-');
  const negative = trimmed.startsWith('-');
  const parts = sexagesimalParts(trimmed.replace(/^[+-]/, ''));
  if (!parts) return null;
  const [d, m = 0, s = 0] = parts;
  if (m >= 60 || s >= 60) return null;
  const degrees = (negative ? -1 : 1) * (d + m / 60 + s / 3600);
  return degrees >= -90 && degrees <= 90 ? degrees : null;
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
