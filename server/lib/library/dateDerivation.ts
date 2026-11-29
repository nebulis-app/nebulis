/**
 * Session-date derivation for the folder-import wizard.
 *
 * The library re-derives session membership from filenames at read time
 * (see getLocalSessions / getLocalFiles, which call parseFilename(name).date
 * and skip any file that yields no date). So when we import an arbitrary
 * library that does NOT follow SeeStar/Dwarf naming, we have to figure out a
 * session date for each file from whatever signal is available, then make the
 * on-disk filename carry that date (see importNaming.ts) so the read path
 * reproduces it.
 *
 * This module is the single source of that derivation. It is deliberately
 * filesystem-light: a FITS read touches only the header bytes, and everything
 * else is string/stat work, so scanning a few thousand files is cheap enough
 * for a synchronous request.
 *
 * Convention note: this module derives the *calendar date* of the capture
 * timestamp — it does not itself apply any observing-night rollover. Callers
 * that group derived dates into sessions (`summarizeSessions` in
 * folderScan.ts, `resolveTargetDate`/`canonicalImportName` in import.ts /
 * importNaming.ts) run the {date, time} pair through `observingNightDate` (see
 * telescopeFiles.ts) before using it as a session key, so a session that
 * crosses local midnight groups under one date instead of splitting into two
 * — the same rollover the live SMB/USB import path applies via
 * `sessionNightFor`. Keeping the rollover out of this module means the `date`
 * field returned here always answers "what calendar date was this file
 * actually captured on", independent of how it gets bucketed into a session.
 * The review step still lets the user override the computed bucket (an
 * arbitrary merge/split), which is why the date lives in a separate field
 * rather than being baked in here.
 *
 * Filename beats FITS DATE-OBS (see deriveFileDate below) rather than the
 * other way around: DATE-OBS is always UTC, while SeeStar/Dwarf filenames encode the *local*
 * capture time — and the live SMB/USB import path (runImport in import.ts)
 * derives its session date from the filename/session-folder only; it never
 * reads DATE-OBS at all. Trusting FITS first here meant a file with a
 * filename-derived local date could get re-dated (and renamed, per
 * importNaming.ts) to a different UTC calendar date by the folder wizard,
 * which then collides with the same physical capture arriving later via a
 * direct telescope sync — two different on-disk names for one file.
 */
import fs from 'fs';
import { parseFitsHeader } from '../fitsParser.js';
import { parseFilename, isPlausibleCalendarDate, observingNightDate } from '../telescopeFiles.js';
import { exifDateTimeFromFile } from '../exifDate.js';
import { lookupTimeZoneForCoordinates } from '../observerTimezone.js';
import { localParts } from '../timezone.js';

/** Where a file's session date came from, in priority order. Drives the
 *  confidence badge in the review UI: 'fits' and 'filename' are both
 *  high-confidence (see confidenceForSource), 'mtime' is a last-resort guess,
 *  'none' means the file lands in the unsorted tray. */
export type DateSource = 'fits' | 'filename' | 'folder' | 'mtime' | 'none';

export interface DerivedDate {
  /** YYYY-MM-DD, or null when no date could be derived (unsorted). */
  date: string | null;
  source: DateSource;
  /** HHMMSS time-of-day when known. Used to build a unique, correctly-ordered
   *  canonical filename and to keep within-session start/end times sensible.
   *  Null when only a date (no time) was available. */
  time: string | null;
}

/** Confidence the UI shows next to a derived session, by source. */
export function confidenceForSource(source: DateSource): 'high' | 'medium' | 'low' | 'none' {
  switch (source) {
    case 'fits': return 'high';
    case 'filename': return 'high';
    case 'folder': return 'medium';
    case 'mtime': return 'low';
    case 'none': return 'none';
  }
}

// FITS headers come in 2880-byte blocks; 28800 covers ten blocks, enough for
// the primary header of any telescope we've seen. Matches the read size used
// in getLocalObservationDetail so behavior is consistent across the codebase.
const FITS_HEADER_BYTES = 28800;

const FITS_EXTENSIONS = new Set(['.fit', '.fits', '.fts']);

/** The cards that say when the picture was taken. `DATE` is not one: it is usually when the file was written. */
const CAPTURE_DATE_KEYS = ['DATE-OBS', 'DATE_OBS', 'DATEOBS'];

/** Pull the date (and time when present) out of a FITS DATE-OBS card.
 *  Handles the two common shapes:
 *    DATE-OBS = '2024-01-15T22:30:45.123'   (combined)
 *    DATE-OBS = '2024-01-15' + TIME-OBS = '22:30:45'   (split)
 *
 *  DATE-OBS is UTC, so a dated-and-timed card is converted to the site's
 *  local date and time before it is returned: the rest of the pipeline (and
 *  observingNightDate's 07:00 rollover) works in local wall-clock time, and a
 *  02:30 CDT capture is 07:30 UTC, which the rollover would no longer pull
 *  back onto the night it belongs to. DATE-LOC, when written, is already
 *  local and wins. The zone comes from the header's own site coordinates,
 *  else `timeZone` (callers pass the active site's), else the process zone.
 *  Returns null when the file isn't FITS or carries no usable date. */
export function deriveFromFits(absPath: string, timeZone?: string, keys: string[] = CAPTURE_DATE_KEYS): DerivedDate | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(absPath, 'r');
    const buf = Buffer.alloc(FITS_HEADER_BYTES);
    const read = fs.readSync(fd, buf, 0, FITS_HEADER_BYTES, 0);
    if (read < 80) return null;
    const header = parseFitsHeader(read === FITS_HEADER_BYTES ? buf : buf.subarray(0, read));
    const values = header.values;

    const localDate = firstString(values, ['DATE-LOC', 'DATE_LOC']);
    const rawDate = localDate ?? firstString(values, keys);
    if (!rawDate) return null;

    const isoMatch = rawDate.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}):(\d{2}))?/);
    if (!isoMatch) return null;
    const [, y, mo, d, hh, mm, ss] = isoMatch;
    const date = `${y}-${mo}-${d}`;
    // DATE-OBS is written by capture software, not by us, and the same
    // round-trip guard the folder path uses has to apply here: without it an
    // impossible DATE-OBS ("2024-02-30") became a live session key and was then
    // baked into the canonical filename by importNaming.ts. Returning null lets
    // the caller fall through to the folder/mtime signals instead.
    if (!isPlausibleCalendarDate(date)) return null;

    let time: string | null = hh && mm && ss ? `${hh}${mm}${ss}` : null;
    if (!time) {
      // Split form: a separate time card.
      const rawTime = firstString(values, ['TIME-OBS', 'TIME_OBS', 'UT', 'UT-OBS']);
      const tMatch = rawTime?.match(/(\d{2}):(\d{2}):(\d{2})/);
      if (tMatch) time = `${tMatch[1]}${tMatch[2]}${tMatch[3]}`;
    }
    // A bare UTC date with no time cannot be shifted reliably; keep it as is.
    if (localDate || !time) return { date, source: 'fits', time };

    const utc = new Date(Date.UTC(+y, +mo - 1, +d, +time.slice(0, 2), +time.slice(2, 4), +time.slice(4, 6)));
    const local = localParts(utc, headerTimeZone(values) ?? timeZone);
    const pad = (n: number) => String(n).padStart(2, '0');
    return {
      date: `${local.year}-${pad(local.month)}-${pad(local.day)}`,
      source: 'fits',
      time: `${pad(local.hour)}${pad(local.minute)}${pad(local.second)}`,
    };
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch { /* best-effort */ }
    }
  }
}

/** IANA zone of the site the header records (SITELAT/SITELONG), or null. */
function headerTimeZone(values: Record<string, string | number | boolean>): string | null {
  const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v) : NaN);
  const lat = num(values['OBS-LAT'] ?? values['SITELAT']);
  const lon = num(values['OBS-LONG'] ?? values['SITELONG']);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) return null;
  return lookupTimeZoneForCoordinates(lat, lon);
}

function firstString(
  values: Record<string, string | number | boolean>,
  keys: string[],
): string | null {
  for (const key of keys) {
    const v = values[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

/** Look for a date embedded in any folder segment of the file's path within
 *  its object (e.g. "M31/2024-01-15/Ha/light_001.fits"). Accepts dashed
 *  (2024-01-15) and compact (20240115) forms. A time of day right after the
 *  date (a Dwarf session folder's start time) is returned too, so the
 *  observing-night rollover can apply to files that carry no time themselves. */
export function deriveFromPath(relPath: string): DerivedDate | null {
  const segments = relPath.replace(/\\/g, '/').split('/');
  // Walk leaf-to-root so the most specific (closest) folder wins.
  for (let i = segments.length - 2; i >= 0; i--) {
    const found = matchDateInText(segments[i]);
    if (found) return { date: found.date, source: 'folder', time: found.time };
  }
  return null;
}

/** A time of day right after the date in a folder name (`_01-10-00`, `-0110`,
 *  `T011000`), as HHMMSS, or null. Without it a pre-dawn capture folder could
 *  never roll back to the observing night it belongs to. Seconds are optional
 *  (HHMM reads as HHMM00); the digits must form a valid clock time to count,
 *  so an arbitrary number after a date is not mistaken for one. */
function timeAfterDate(rest: string): string | null {
  const m = rest.match(/^[-_T ](\d{2})[-:.]?(\d{2})(?:[-:.]?(\d{2}))?(?!\d)/);
  if (!m) return null;
  const hh = m[1], mm = m[2], ss = m[3] ?? '00';
  if (+hh > 23 || +mm > 59 || +ss > 59) return null;
  return `${hh}${mm}${ss}`;
}

function matchDateInText(text: string): { date: string; time: string | null } | null {
  const dashed = text.match(/(20\d{2}|19\d{2})-(\d{2})-(\d{2})/);
  if (dashed && isPlausibleDate(dashed[1], dashed[2], dashed[3])) {
    const end = (dashed.index ?? 0) + dashed[0].length;
    return { date: `${dashed[1]}-${dashed[2]}-${dashed[3]}`, time: timeAfterDate(text.slice(end)) };
  }
  const compact = text.match(/(?<!\d)(20\d{2}|19\d{2})(\d{2})(\d{2})(?!\d)/);
  if (compact && isPlausibleDate(compact[1], compact[2], compact[3])) {
    const end = (compact.index ?? 0) + compact[0].length;
    return { date: `${compact[1]}-${compact[2]}-${compact[3]}`, time: timeAfterDate(text.slice(end)) };
  }
  return null;
}

// Reject impossible calendar dates (2024-02-30, 2024-11-31) so a malformed
// folder segment can't become a real session key and get baked into the
// canonical filename by importNaming.ts. The rule itself lives in
// telescopeFiles.ts (isPlausibleCalendarDate) so the filename, folder, and FITS
// paths cannot drift apart.
function isPlausibleDate(y: string, mo: string, d: string): boolean {
  return isPlausibleCalendarDate(`${y}-${mo}-${d}`);
}

/** Site-local date + time from a file's modified timestamp. Always succeeds.
 *  Callers pass the site's zone: a Docker server's own zone is UTC. */
export function deriveFromMtime(mtime: Date, timeZone?: string): DerivedDate {
  const p = localParts(mtime, timeZone);
  const pad = (n: number) => String(n).padStart(2, '0');
  return { date: `${p.year}-${pad(p.month)}-${pad(p.day)}`, source: 'mtime', time: `${pad(p.hour)}${pad(p.minute)}${pad(p.second)}` };
}

/** The observing night of a file's modified time, read on the site's clock rather than UTC. */
export function mtimeNight(iso: string, timeZone?: string): string | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const { date, time } = deriveFromMtime(at, timeZone);
  return date && observingNightDate(date, time);
}

export interface DeriveOptions {
  /** Skip the mtime fallback so files with no real date signal land in the
   *  unsorted tray instead of being grouped by a copy timestamp. mtime is a
   *  poor session signal for libraries that were moved/copied between drives,
   *  so the UI lets the user turn it off. Default: true (mtime allowed). */
  useMtimeFallback?: boolean;
  /** Site zone for converting FITS UTC times and mtimes (activeSiteTimeZone()).
   *  Default: the process zone, which is UTC in Docker, so pass it. */
  timeZone?: string;
}

/**
 * Derive a session date for one file, walking the priority chain:
 *   filename timestamp  →  FITS DATE-OBS  →  date in folder path  →  mtime.
 *
 * Filename comes first (see the module doc comment for why): it already
 * carries the local capture date on any SeeStar/Dwarf file, matching the live
 * import path. FITS DATE-OBS — UTC, per the FITS standard — is only consulted
 * when the filename itself carries no date, e.g. an unmodified NINA/SGP
 * export or a raw "light_001.fits".
 *
 * `relPath` is the path of the file relative to its object folder (used for
 * the folder-name heuristic). `stat` is passed in so callers that already
 * stat'd the file don't pay for a second syscall.
 */
export function deriveFileDate(
  absPath: string,
  relPath: string,
  stat: Pick<fs.Stats, 'mtime'>,
  options: DeriveOptions = {},
): DerivedDate {
  const fileName = relPath.replace(/\\/g, '/').split('/').pop() ?? relPath;
  const ext = fileName.slice(fileName.lastIndexOf('.')).toLowerCase();

  const parsed = parseFilename(fileName);
  if (parsed.date) {
    const time = parsed.timestamp ? parsed.timestamp.slice(9, 15) : null;
    return { date: parsed.date, source: 'filename', time };
  }

  if (FITS_EXTENSIONS.has(ext)) {
    const fromFits = deriveFromFits(absPath, options.timeZone);
    if (fromFits) return fromFits;
  }

  const fromPath = deriveFromPath(relPath);
  if (fromPath) return fromPath;

  // Try EXIF DateTimeOriginal for JPEG/PNG files (e.g. Dwarf stacked.jpg
  // preview images that have no date in their filename).
  if (ext === '.jpg' || ext === '.jpeg' || ext === '.png') {
    const exif = exifDateTimeFromFile(absPath);
    if (exif) return { date: exif.date, source: 'filename', time: exif.time };
  }

  // Better than the modified time, which a copy rewrites, but no more than a guess.
  if (FITS_EXTENSIONS.has(ext)) {
    const written = deriveFromFits(absPath, options.timeZone, ['DATE']);
    if (written) return { ...written, source: 'mtime' };
  }

  if (options.useMtimeFallback !== false) {
    return deriveFromMtime(stat.mtime, options.timeZone);
  }

  return { date: null, source: 'none', time: null };
}
