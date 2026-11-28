/**
 * Library import: names for files pulled from a remote listing, and the Dwarf rename rules.
 * Split out of import.ts; behavior unchanged.
 */
import { parseFilename, observingNightDate } from '../telescopeFiles.js';
import {
  extractDateFromSessionFolder,
  extractTargetFromSessionFolder,
  extractTimestampFromSessionFolder,
} from '../walkers/index.js';
import { sanitizeSessionFolder } from './libraryLayout.js';
import { UNSAFE_NAME_CHARS } from './importPaths.js';
import { isDwarfMasterStack, type ImportSkipReason } from './importFilter.js';

/** True when a filename from a remote (SMB) directory listing is safe to use
 *  as a `path.join(objLocalDir, name)` local filename. A hostile or buggy
 *  SMB server returning an entry like "../../etc/passwd" as a plain file
 *  name would otherwise let a download escape the object folder — path.join
 *  normalizes ".." segments through, it doesn't sandbox them. SeeStar file
 *  listings are always flat (no separators expected in a real file name);
 *  Dwarf listings intentionally encode "<sessionFolder>/<basename>" and are
 *  parsed separately, so this guard is not used there. */
export function isSafeRemoteFileName(name: string): boolean {
  if (name.length === 0 || name.includes('/') || name.includes('\\')) return false;
  // No separator needed to escape objLocalDir via path.join when the whole
  // name is a traversal token itself (a malicious server reporting a "file"
  // literally named ".." would resolve to the parent directory).
  if (name === '.' || name === '..') return false;
  return true;
}

export function sanitizeDwarfSubPath(rawParts: string[]): string | null {
  const safeParts: string[] = [];
  for (const part of rawParts) {
    const safe = sanitizeSessionFolder(part);
    if (!safe) return null;
    safeParts.push(safe);
  }
  return safeParts.join('/');
}

/** What the Dwarf naming step decided about one remote file: the name to save
 *  it as, or the reason it cannot be imported. The reason is carried rather
 *  than a bare null so the caller can report the drop to the user in the same
 *  words the folder-import wizard uses, instead of only to the debug log. */
export type DwarfNameResult =
  | { name: string }
  | { name: null; reason: ImportSkipReason };

/** Local-disk filename to use for a Dwarf file pulled from a session folder.
 *
 *  Subframes and Dwarf II final stacks already encode `<target>_YYYY-MM-DD_...`
 *  in their basename, and Dwarf 3 RAW TELE / Dwarf II USB subframes already
 *  parse via parseFilename's dwarfRawTeleMatch branch — leave those alone. The
 *  Dwarf 3 rolling stacks
 *  (`stacked-NNNN.fits`) carry no session marker, which means:
 *    (a) two sessions for the same target would each write a file called
 *        `stacked-0001.fits` into the same library object folder and clobber
 *        each other;
 *    (b) `parseFilename` can't pull a date out, so the file becomes invisible
 *        to any session-date filtered listing.
 *
 *  For those files, prefix the basename with `DWARF3_<target>_<timestamp>_`
 *  using the data encoded in the source session folder name. The result
 *  parses cleanly through the Dwarf branch in `parseFilename` and is unique
 *  per (target, session). Returns the basename unchanged when the session
 *  folder can't be decoded — better an ugly local name than no file at all.
 */
export function dwarfLocalName(basename: string, sessionFolder: string): DwarfNameResult {
  const keep = (name: string): DwarfNameResult => ({ name });
  const skip = (reason: ImportSkipReason): DwarfNameResult => ({ name: null, reason });

  // Dwarf 3 session folders start with DWARF3_RAW_; everything else (Dwarf II,
  // Dwarf Mini) starts with DWARF_RAW_. Use the matching prefix in renamed
  // files so the model is identifiable from the filename.
  const prefix = sessionFolder.startsWith('DWARF3_RAW_') ? 'DWARF3_' : 'DWARF_';

  // Dwarf 3 subframes already carry an ISO-format date (_YYYY-MM-DD_HH-MM-SS).
  if (/_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}/.test(basename)) return keep(basename);
  // Dwarf 3 RAW TELE / Dwarf II USB subframes
  // (<object>_<exp>s<gain>_<mode>_<YYYYMMDD>-<HHMMSS>[mmm]_<temp>C.<ext>) already
  // round-trip through parseFilename's dwarfRawTeleMatch branch, so leave them
  // as-is: reformatting would discard exposure, gain, and temperature, which are
  // real metadata the original name encodes and a reformat can't recover
  // ("IC 1396_60s60_Duo-Band_20260705-232743713_31C.fits" reported as more useful
  // than the renamed form).
  const parsed = parseFilename(basename);
  if (parsed.type === 'sub' && parsed.date) return keep(basename);
  // Dwarf II / Mini USB subframes embed the timestamp as YYYYMMDDs-HHMMSSmmm
  // (no ISO separators). Reformat to <prefix><target>_<YYYY-MM-DD>_<HH-MM-SS>-<ms>[_<mode>]_sub.<ext>
  // so parseFilename can extract the date and filter for session/filter queries.
  // Use [A-Za-z0-9-]+ for the mode token (not \w+) so Duo-Band is captured correctly.
  // (Kept as a fallback for any subframe shape the check above doesn't recognize.)
  const dwarfIISubMatch = basename.match(
    /^.+?_\d+\.?\d*s\d+_([A-Za-z0-9-]+)_(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})(\d{1,3})_\d+C\.(fits?)$/i,
  );
  if (dwarfIISubMatch) {
    const subTarget = extractTargetFromSessionFolder(sessionFolder);
    if (!subTarget) return skip('undecodable-session-folder');
    const [, mode, y, mo, d, hh, mm, ss, ms, ext] = dwarfIISubMatch;
    const targetSlug = subTarget.replace(UNSAFE_NAME_CHARS, '_');
    // Include mode token so parseFilename can recover the filter type later.
    // _sub suffix tells parseFilename this is a raw individual exposure.
    return keep(`${prefix}${targetSlug}_${y}-${mo}-${d}_${hh}-${mm}-${ss}-${ms}_${mode}_sub.${ext}`);
  }
  const target = extractTargetFromSessionFolder(sessionFolder);
  const timestamp = extractTimestampFromSessionFolder(sessionFolder);
  // When we can't decode the session folder, returning the bare basename
  // lets two sessions on the same target overwrite each other (every
  // `stacked-0001.fits` lands at the same path). Refusing the file lets the
  // caller skip and report it rather than silently collide.
  if (!target || !timestamp) return skip('undecodable-session-folder');
  const extMatch = basename.match(/\.(fits?|jpe?g|png|tiff?|json|txt)$/i);
  if (!extMatch) return skip('unsupported-type');
  const stem = basename.slice(0, -extMatch[0].length);
  // Sanitize target — Dwarf folder names can contain arbitrary SMB-legal
  // characters; we must never let those out into a filesystem path.
  const targetSlug = target.replace(UNSAFE_NAME_CHARS, '_');

  // Rolling stacks: `stacked-16_HD 279230_...` → use only the counter as suffix
  // so parseFilename can round-trip the date and type from the local filename.
  // Using the full original stem produces names that parseFilename can't match,
  // which causes the file to have no parsed date and be invisible to all session
  // queries even after it is imported to disk.
  const rollingStackMatch = stem.match(/^stacked-(\d+)/i);
  if (rollingStackMatch) {
    return keep(`${prefix}${targetSlug}_${timestamp}_stacked-${rollingStackMatch[1]}${extMatch[0]}`);
  }

  // Plain preview (`stacked.jpg`): no numeric counter, no suffix needed — single
  // instance per session+extension so no collision risk.
  if (/^stacked$/i.test(stem)) {
    return keep(`${prefix}${targetSlug}_${timestamp}${extMatch[0]}`);
  }

  // Thumbnail (`stacked_thumbnail.jpg`): rename to the `_thn` convention so
  // parseFilename recognizes isThumbnail and classifyImportFile gates it behind
  // the importThumbnails setting (default: off).
  if (/^stacked_thumbnail$/i.test(stem)) {
    return keep(`${prefix}${targetSlug}_${timestamp}_thn${extMatch[0]}`);
  }

  // Internal Dwarf processing artifacts (reference frame, stacking counter)
  // start with img_ and are not science outputs. `img_stacked_all` is the one
  // exception — it is the master integration — so it falls through to the
  // generic rename below and lands as `<prefix><target>_<ts>_img_stacked_all.tif`.
  // classifyImportFile draws the same line; this runs first, so it has to agree.
  if (/^img_/i.test(stem) && !isDwarfMasterStack(basename)) return skip('processing-artifact');

  // Everything else: sanitize the stem and keep it so different same-session
  // files don't collide.
  const safeStem = stem.replace(UNSAFE_NAME_CHARS, '_');
  return keep(`${prefix}${targetSlug}_${timestamp}_${safeStem}${extMatch[0]}`);
}

/** Observing-night date for a Dwarf session folder, using the folder's own
 *  start time (extractTimestampFromSessionFolder) so a session whose folder
 *  was created just after local midnight still groups with the prior
 *  evening. Returns null when the folder name doesn't parse. */
export function dwarfFolderNightDate(sessionFolder: string): string | null {
  const date = extractDateFromSessionFolder(sessionFolder);
  if (!date) return null;
  const ts = extractTimestampFromSessionFolder(sessionFolder);
  const hmsMatch = ts?.match(/(\d{2})-(\d{2})-(\d{2})(?:-\d+)?$/);
  const hms = hmsMatch ? `${hmsMatch[1]}${hmsMatch[2]}${hmsMatch[3]}` : null;
  return observingNightDate(date, hms);
}
