/**
 * File-name parsing for all supported smart telescopes.
 *
 * ── SeeStar S50 / S30 ──────────────────────────────────────────────────────
 * Share root: \\<ip>\EMMC Images\MyWorks\
 * Layout: one folder per target; a companion <target>_sub/ holds raw frames.
 *
 *   M42/
 *     Stacked_150_M42_10.0s_IRCUT_20241015-210530A.jpg   ← stacked preview
 *     Stacked_150_M42_10.0s_IRCUT_20241015-210530A.fit   ← stacked FITS
 *     Stacked_150_M42_10.0s_IRCUT_20241015-210530A_thn.jpg
 *   M42_sub/
 *     sub_00001_M42_10.0s_IRCUT_20241015-205200.fit      ← raw sub-frame
 *
 * ── Dwarf II / Dwarf 3 (Astronomy/, over FTP or a USB mount) ───────────────
 * Each session gets its own date-stamped folder under Astronomy/:
 *
 *   DWARF_ASTRO_NGC_1647_EXP_15_GAIN_60_2026-03-18_20-13-22/
 *     001-DWARF3_NGC_1647_2026-03-18_20-15-22-115.fits   ← raw sub (Dwarf 3)
 *     DWARF3_NGC_1647_2026-03-18_20-15-22-115.fits       ← stack (Dwarf II)
 *     DWARF3_NGC_1647_2026-03-18_20-15-22-115.jpg        ← preview
 *     stacked-16_NGC 1647_...tro_20260318-201525066.fits  ← rolling stack
 *     stacked.jpg / stacked_thumbnail.jpg                 ← preview / thumb
 *     img_reference.png / img_stacked_counter.png        ← internal (skip)
 *     shotsInfo.json                                      ← metadata (skip)
 *
 * ── Dwarf II / Dwarf 3 (RAW TELE / USB path) ───────────────────────────────
 * Raw sub-frames are stored in a separate DWARF_RAW_TELE_* folder using a
 * compact timestamp with milliseconds (no ISO dashes in the date part):
 *
 *   DWARF_RAW_TELE_NGC 1647_EXP_15_GAIN_60_.../
 *     NGC 1647_15s60_Astro_20260318-201554115_26C.fits   ← raw sub-frame
 *     failed_NGC 1647_15s60_Astro_20260318-201539097_26C.fits  ← rejected (skip)
 *
 *   Pattern: <object>_<exp>s<count>_<mode>_<YYYYMMDD>-<HHMMSS>[mmm]_<temp>C.<ext>
 *   <mode> may contain hyphens (e.g. "Duo-Band", "Astro").
 *   The "failed_" prefix marks frames the telescope rejected during stacking;
 *   shouldImportFile() filters them before they reach parseFilename in most paths.
 */
import { getSettingsData } from './telescopes.js';
import { addDaysToDateKey, localDateKey, localParts, zonedDateTimeToUtc } from './timezone.js';
import { dwarfFilterName } from './dwarfFilters.js';

/**
 * Whether the telescope itself would not stack this frame, by the marker in its name: a DWARF puts `failed_` in front,
 * a Seestar puts `_failed` before the time. Anchored to those two places, so a user's own file with "failed" in its
 * name (`M31_failed_stack_retry.fits`) is not taken for one.
 */
export function isTelescopeRejectedFrame(filename: string): boolean {
  return /^failed_/i.test(filename) || /_failed_\d{8}-\d{6}\.[a-z]+$/i.test(filename);
}

export interface ParsedFilename {
  /** The name that was parsed. */
  fileName?: string;
  type: 'stacked' | 'sub' | 'thumbnail' | 'video' | 'other';
  frameCount?: number;
  subIndex?: number;
  target: string;
  exposure?: string;
  filter?: string;
  timestamp?: string;   // YYYYMMDD-HHMMSS
  date?: string;         // YYYY-MM-DD
  suffix?: string;       // e.g. 'A'
  extension: string;
  isThumbnail: boolean;
  /** Set when the name matched a sub-frame pattern but the extension is not
   *  FITS: this is a device's per-frame preview. `type` reads 'thumbnail',
   *  which is what it is, but the import filter still needs to recognize it as
   *  frame-shaped so it can refuse one preview per sub-frame. */
  framePreview?: boolean;
}

/** A sub-frame is a raw exposure, and every device writes those as FITS. */
export const FITS_EXTENSIONS = new Set(['.fit', '.fits', '.fts']);

/**
 * Parse a SeeStar filename into structured metadata.
 *
 * Examples:
 *   Stacked_150_M42_10.0s_IRCUT_20241015-210530A.jpg
 *   sub_00001_M42_10.0s_IRCUT_20241015-205200.fit
 *   Stacked_150_M42_10.0s_IRCUT_20241015-210530A_thn.jpg
 *   Lunar_20241015-193000.avi
 *
 * Several of the sub-frame patterns below match a device's per-frame *preview*
 * as readily as the frame itself, because the two share a stem and differ only
 * by extension. Dwarf is the clearest case: a RAW_TELE session folder holds
 *
 *   IC 1396_60s60_Duo-Band_20260704-235645742_34C.fits    (16 MB, the frame)
 *   Thumbnail/IC 1396_60s60_Duo-Band_20260704-235645742_34C.jpg   (45 KB)
 *
 * and only the directory tells them apart, which this function never sees.
 * So the rule is enforced once, on the way out: a sub-frame is FITS. Anything
 * else that matched a sub-frame pattern is that frame's preview and is
 * reclassified as a thumbnail, which is what it is.
 */
/** A re-stack made with the Seestar app's deep sky stacking: `DSO_Stacked_1318_M 81_30.0s_…`. */
export function isDeviceRestackName(fileName: string): boolean {
  return /^DSO_Stacked_/i.test(fileName);
}

/** The night that ended on the morning a re-stack was made, or null for one made at another time of day. A morning
 *  re-stack is dated a new observing night (the rollover has passed), one that has not been shot yet. */
function nightBeforeMorningRestack(fileName: string): string | null {
  const made = /_(\d{4})(\d{2})(\d{2})[-_](\d{2})\d{4}(?:_thn)?\./.exec(fileName);
  if (!made) return null;
  const [, year, month, day, hour] = made;
  if (Number(hour) < OBSERVING_NIGHT_ROLLOVER_HOUR || Number(hour) >= 12) return null;
  return addDaysToDateKey(`${year}-${month}-${day}`, -1);
}

/**
 * Which of one object's stacks say how long it was shot. A `DSO_Stacked_` file combines exposures that were already
 * stacked, so it is left out when its night has an ordinary stack, and when it was made the morning after a night
 * that has one. Otherwise it is the only record there is. A re-stack made days later cannot be told apart.
 */
export function stacksThatCount<T>(stacks: readonly T[], of: (stack: T) => { fileName: string; night: string }): T[] {
  const ordinaryNights = new Set(
    stacks.map(of).filter(s => !isDeviceRestackName(s.fileName)).map(s => s.night),
  );
  return stacks.filter(stack => {
    const { fileName, night } = of(stack);
    if (!isDeviceRestackName(fileName)) return true;
    const before = nightBeforeMorningRestack(fileName);
    return !ordinaryNights.has(night) && !(before !== null && ordinaryNights.has(before));
  });
}

export function parseFilename(filename: string): ParsedFilename {
  const parsed: ParsedFilename = { ...parseFilenameFormat(filename), fileName: filename };
  // Every pattern below builds its date by slicing digits straight out of the
  // name, so a hand-named file or a firmware typo ("20240230", "20241345",
  // "20230229") produced a string that is not a real calendar day. That string
  // then became a live session key (getSessionKey) and was written back into
  // the on-disk canonical name by importNaming.ts. An impossible date means the
  // date/time part of the name cannot be trusted, so drop both fields: `date`
  // drives session membership and `timestamp` drives ordering, and keeping half
  // a bad stamp would only move the error. Consumers already treat a missing
  // `date` as "no date signal" (sessionNightFor -> null; deriveFileDate falls
  // through to FITS/folder/mtime).
  const withDate = parsed.date && !isPlausibleCalendarDate(parsed.date)
    ? { ...parsed, date: undefined, timestamp: undefined }
    : parsed;
  if (withDate.type === 'sub' && !FITS_EXTENSIONS.has(withDate.extension)) {
    // subIndex is dropped with it: an index only means something for a frame
    // in the capture sequence, and keeping it would let a preview sort itself
    // in among the real ones.
    return { ...withDate, type: 'thumbnail', isThumbnail: true, subIndex: undefined, framePreview: true };
  }
  return withDate;
}

/**
 * True when `YYYY-MM-DD` is a real calendar date: month 1-12, day 1-31, and the
 * day actually exists in that month and year (2024-02-29 passes, 2023-02-29 and
 * 2024-02-30 do not). Round-trips the components through `Date`, so anything
 * Date has to roll over was never a real date.
 *
 * Shared with the folder-name date hint in library/dateDerivation.ts, which
 * needs the same rule for the same reason.
 */
export function isPlausibleCalendarDate(date: string): boolean {
  const m = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

/** Pattern matching only. Call `parseFilename`, which applies the rules that
 *  hold regardless of which pattern a name happened to match. */
function parseFilenameFormat(filename: string): ParsedFilename {
  const ext = filename.substring(filename.lastIndexOf('.')).toLowerCase();
  const isThumbnail = filename.includes('_thn.') || /thumbnail/i.test(filename);

  // Exposure tokens may be seconds (`10.0s`) or milliseconds (`1.0ms` for
  // bright solar/lunar captures).
  const exposurePattern = String.raw`\d+(?:\.\d+)?m?s`;

  // Try stacked pattern: Stacked_<count>_<target>_<exposure>_<filter>_<timestamp><suffix>
  // A mosaic capture inserts its mode token BEFORE the target rather than after
  // (unlike DSO_Stacked below): Stacked_210_mosaic_NGC 6992_10.0s_LP_...
  // Captured separately and moved onto the end of `target` as `_mosaic`, the
  // same suffix shape the device's own mosaic folder names use (NGC6992_mosaic)
  // and that normalizeCatalogId already knows how to strip. Left in place, the
  // literal "mosaic_" prefix doesn't match any catalog designation shape, which
  // is what left a real user's mosaic object typed "Unknown" with no coordinates.
  const stackedMatch = filename.match(
    new RegExp(`^Stacked_(\\d+)_(?:(mosai[ck]|mosiac)_)?(.+?)_(${exposurePattern})_([A-Z0-9]+)_(\\d{8}-\\d{6})([A-Z])?(?:_thn)?\\.`, 'i')
  );
  if (stackedMatch) {
    const ts = stackedMatch[6];
    const target = stackedMatch[2] ? `${stackedMatch[3]}_mosaic` : stackedMatch[3];
    return {
      type: isThumbnail ? 'thumbnail' : 'stacked',
      frameCount: parseInt(stackedMatch[1]),
      target,
      exposure: stackedMatch[4],
      filter: stackedMatch[5],
      timestamp: ts,
      date: `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}`,
      suffix: stackedMatch[7] || undefined,
      extension: ext,
      isThumbnail,
    };
  }

  // DSO_Stacked variant: same structure as Stacked_* but with a `DSO_` prefix
  // and an underscore (not dash) between the YYYYMMDD date and HHMMSS time.
  // An optional mode token (e.g. "mosaic") may appear between target and exposure.
  //   DSO_Stacked_1318_M 81_30.0s_20250323_060820.jpg
  //   DSO_Stacked_1387_IC 5070_mosaic_20.0s_20250715_133040.jpg
  const dsoStackedMatch = filename.match(
    new RegExp(`^DSO_Stacked_(\\d+)_(.+?)_(${exposurePattern})_(\\d{8})_(\\d{6})(?:_thn)?\\.`, 'i')
  );
  if (dsoStackedMatch) {
    const [, countStr, target, exposure, datePart, timePart] = dsoStackedMatch;
    return {
      type: isThumbnail ? 'thumbnail' : 'stacked',
      frameCount: parseInt(countStr),
      target,
      exposure,
      timestamp: `${datePart}-${timePart}`,
      date: `${datePart.slice(0, 4)}-${datePart.slice(4, 6)}-${datePart.slice(6, 8)}`,
      extension: ext,
      isThumbnail,
    };
  }

  // macOS Finder appends " copy" or " copy N" when duplicating a file.
  // Strip it before pattern matching so copies are still recognized.
  const withoutCopySuffix = filename.replace(/ copy(?: \d+)?(\.[^.]+)$/, '$1');

  // Try sub-frame pattern: sub_<index>_<target>_<exposure>_<filter>_<timestamp>
  // Same prefix-position mode token as the Stacked_ pattern above — a mosaic's
  // raw sub-frames use the same "sub_<index>_mosaic_<target>_..." shape the
  // device writes for the stacked result — so it gets the identical treatment.
  const subMatch = withoutCopySuffix.match(
    new RegExp(`^sub_(\\d+)_(?:(mosai[ck]|mosiac)_)?(.+?)_(${exposurePattern})_([A-Z0-9]+)_(\\d{8}-\\d{6})\\.`, 'i')
  );
  if (subMatch) {
    const ts = subMatch[6];
    const target = subMatch[2] ? `${subMatch[3]}_mosaic` : subMatch[3];
    return {
      type: 'sub',
      subIndex: parseInt(subMatch[1]),
      target,
      exposure: subMatch[4],
      filter: subMatch[5],
      timestamp: ts,
      date: `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}`,
      extension: ext,
      isThumbnail: false,
    };
  }

  // ZWO ASIAIR frames. Validated against real captured frames (IC 5146
  // session, 2026-09-04; NGC 869 with a ZWO CAA, 2026-11-28) and against the
  // device's own "Customize File Name" screen (Settings → camera icon), read
  // off the app on 2026-11-29. It has four switches, ASI Camera Model, Gain,
  // Temperature and Camera Angle, and a Custom Suffix text field (up to 12
  // letters, digits and underscores). The filter and the timestamp have no
  // switch: they are always written. The app's own preview:
  //   Light_M31_180s_Bin1_R_gain100_20111128-080808_180.0deg_-20C_0001.fit
  //   Light_M31_180s_Bin1_R_gain100_20111128-080808_180.0deg_-20C_TEST_1_0001.fit  (suffix "TEST_1")
  //   Light_M31_180s_Bin1_R_6200MC_gain100_20111128-080808_180deg_-20C_0001.fit  (camera model on)
  //   Light_IC_5146_120_0s_Bin1_None_gain100_20260904-051928_2deg_-8_0C_0207.fit
  //   Light_M42_240.0s_Bin1_ISO1600_20230212-195555_0001.FIT   (no temperature, ISO gain)
  //   Dark_60s_Bin1_20250723-13073265_0018.fit                  (no target, no filter/gain)
  //   Flat_1.0ms_Bin1_S_gain100_20240320-233122_-10.5C_0001.fit
  //
  // Two quirks confirmed against real hardware that the pattern below exists
  // to absorb:
  //   1. Decimal points come out as underscores (`120_0s`, `-8_0C`), not dots
  //      — almost certainly FAT32/SMB filename sanitization on the device.
  //      Both separators are accepted since older captures/tooling may still
  //      produce a literal dot.
  //   2. `_<n>deg_` is the Camera Angle field, a real toggleable field, not
  //      noise — it sits between the timestamp and the temperature. With a
  //      rotator (ZWO CAA) the angle carries a decimal (`_16.0deg_`, seen on
  //      real frames 2026-11-28), so it takes the same separators as the
  //      temperature.
  //   3. The Custom Suffix sits after the temperature and before the sequence
  //      number, and may itself hold underscores and digits (`TEST_1`). Its
  //      group is lazy and optional (`??`), so a name without one keeps its
  //      last number as the sequence, and a suffix never swallows the
  //      sequence: the sequence is always the last `_<digits>` before the
  //      extension.
  //
  // `_Bin<n>_` is the discriminator: no SeeStar or Dwarf name carries it, and
  // every ASIAIR name does. Everything else is optional because firmware
  // versions differ in which fields they emit, so the pattern locates the
  // timestamp positionally rather than demanding a full field list. This sits
  // ahead of the SeeStar Light_* rule below: that rule cannot currently match
  // an ASIAIR name (it requires the timestamp to end the stem, and ASIAIR
  // appends a camera angle, temperature and a sequence number), but the two
  // share a prefix and ordering them explicitly keeps a later widening of
  // either one honest.
  //
  // The middle chunk between Bin and the timestamp holds the filter, the
  // optional camera model, and the gain in order-of-presence, so it is
  // captured whole and split below rather than guessed at with alternation.
  // The length cap keeps the lazy groups below from backtracking over a crafted
  // name; no real ASIAIR filename comes close to it.
  const asiairMatch = withoutCopySuffix.length > 300 ? null : withoutCopySuffix.match(
    /^(Light|Dark|Flat|Bias)_(?:(.+?)_)?(\d+(?:[._]\d+)?m?s)_Bin\d+((?:_[A-Za-z0-9+-]+)*?)_(\d{8})-(\d{6})\d*(?:_-?\d+(?:[._]\d+)?deg)?(?:_-?\d+(?:[._]\d+)?C)?(?:_[A-Za-z0-9_]{1,12}?)??(?:_(\d+))?\.[^.]+$/i,
  );
  if (asiairMatch) {
    const [, frameType, target, exposure, middle, datePart, timePart, seq] = asiairMatch;
    // gain360 / ISO1600 are the exposure settings, not a filter. The ASI
    // Camera Model token (e.g. "6200MC"), when present, sits after the filter
    // and is skipped the same way: whichever token comes first that isn't a
    // gain/ISO token is the filter name (L, R, G, B, Ha, S, O, Duo-Band...).
    const filter = middle
      .split('_')
      .filter(Boolean)
      .find(token => !/^(?:gain\d+|ISO\d+)$/i.test(token));
    return {
      type: 'sub',
      // ASIAIR writes calibration frames with no target token. They are
      // archived rather than imported (see import.ts's calibration pass), so
      // naming them after the frame type is only ever a display fallback.
      // Multi-word targets come back with underscores instead of spaces
      // (`IC_5146`, another symptom of the device's filename sanitization);
      // restore spaces so this resolves against catalog entries the same way
      // Dwarf's target.replace below does.
      target: (target ?? frameType).replace(/_/g, ' '),
      subIndex: seq ? parseInt(seq, 10) : undefined,
      exposure,
      filter,
      timestamp: `${datePart}-${timePart}`,
      date: `${datePart.slice(0, 4)}-${datePart.slice(4, 6)}-${datePart.slice(6, 8)}`,
      extension: ext,
      isThumbnail: false,
    };
  }

  // Try Light-frame pattern: Light_<id>_<exposure>_<filter>_<timestamp>
  // e.g. Light_10P_10.0s_IRCUT_20260407-043257.fit
  // A frame the Seestar would not stack: Light_M106_10.0s_IRCUT_failed_20261222-035506.fit
  // Target is lazy (.+?) not \w+ because real object names carry spaces
  // ("M 16", "C 30"). With \w+ those names fell through to the generic
  // pattern and a Light_*.jpg was misclassified 'other' instead of 'sub'.
  const lightMatch = withoutCopySuffix.match(
    new RegExp(`^Light_(.+?)_(${exposurePattern})_([A-Z0-9]+)(?:_failed)?_(\\d{8}-\\d{6})\\.`, 'i')
  );
  if (lightMatch) {
    const ts = lightMatch[4];
    return {
      type: 'sub',
      target: lightMatch[1],
      exposure: lightMatch[2],
      filter: lightMatch[3],
      timestamp: ts,
      date: `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}`,
      extension: ext,
      isThumbnail: false,
    };
  }

  // Solar/lunar photo export pattern:
  //   2025-10-02-202949-Solar.jpg
  //   2025-10-02-202949-Lunar.jpg
  const dateFirstMatch = filename.match(
    /^(\d{4})-(\d{2})-(\d{2})-(\d{6})-(.+?)\.(?:jpe?g|png|tiff?|fits?)$/i
  );
  if (dateFirstMatch) {
    const [, y, mo, d, hms, target] = dateFirstMatch;
    return {
      type: 'stacked',
      target,
      timestamp: `${y}${mo}${d}-${hms}`,
      date: `${y}-${mo}-${d}`,
      extension: ext,
      isThumbnail,
    };
  }

  // Solar/lunar/planetary video export pattern — same date-first shape as the
  // photo export above, with an optional `-timelapse` marker and a video
  // extension. SeeStar writes these into a `<target>_video` folder:
  //   2026-08-27-202843-Lunar-timelapse.mp4
  //   2026-08-27-202843-Solar.mp4
  // Without this branch the name reaches the fallback below undated, and an
  // undated file attaches to no observation (see getLocalObservations). The
  // `-timelapse` suffix is stripped from the target so it groups with the
  // object's stills; the file itself is never renamed.
  const dateFirstVideoMatch = filename.match(
    /^(\d{4})-(\d{2})-(\d{2})-(\d{6})-(.+?)(-timelapse)?\.(?:mp4|mov|avi)$/i
  );
  if (dateFirstVideoMatch) {
    const [, y, mo, d, hms, target] = dateFirstVideoMatch;
    return {
      type: 'video',
      target,
      timestamp: `${y}${mo}${d}-${hms}`,
      date: `${y}-${mo}-${d}`,
      extension: ext,
      isThumbnail: false,
    };
  }

  // Dwarf II USB rolling stacks. Same compact timestamp as the raw sub-frames
  // below but prefixed stacked-<N>_ (lowercase dash) and no temperature suffix.
  //   stacked-16_Barnard 33_15s60_Duo-Band_20260325-200347458.fits
  //   Pattern: stacked-<N>_<target>_<exp>s<gain>_<mode>_<YYYYMMDD>-<HHMMSS>[mmm].<ext>
  //
  // The exposure token uses the same (?:\.\d+)? shape as exposurePattern above
  // (not a bare \d+\.?\d* — that leaves \.? and \d* both optional and adjacent
  // over the same digit class, which a crafted filename can use for polynomial
  // backtracking) rather than reusing exposurePattern itself, since Dwarf's
  // format has no SeeStar-style `ms` unit to allow for.
  const dwarfRollingStackMatch = filename.match(
    /^stacked-(\d+)_(.+?)_\d+(?:\.\d+)?s\d+_[^_]+_(\d{4})(\d{2})(\d{2})-(\d{6})\d*\.(fits?|png|jpe?g)$/i,
  );
  if (dwarfRollingStackMatch) {
    const [, , target, y, mo, d, hms] = dwarfRollingStackMatch;
    return {
      type: 'stacked',
      target,
      timestamp: `${y}${mo}${d}-${hms}`,
      date: `${y}-${mo}-${d}`,
      extension: ext,
      isThumbnail: false,
    };
  }

  // Dwarf RAW TELE / USB raw sub-frames. These live in DWARF_RAW_TELE_* folders
  // and use a compact timestamp with optional milliseconds appended (no ISO dashes
  // in the date/time portion, unlike the Astronomy-path Dwarf format above).
  //
  //   NGC 1647_15s60_Astro_20260318-201554115_26C.fits
  //   Pattern: <object>_<exp>s<count>_<mode>_<YYYYMMDD>-<HHMMSS>[mmm]_<temp>C.<ext>
  //
  // "failed_" prefixed variants are identical in structure but are rejected frames;
  // shouldImportFile() drops them before import so they are rarely parsed.
  // Same (?:\.\d+)? shape as the rolling-stack pattern above, for the same
  // reason: \d+\.?\d*s\d* left two independently-optional digit runs adjacent
  // to each other, which is the classic shape a static analyzer (and a
  // crafted filename) can turn into polynomial-time backtracking.
  const dwarfRawTeleMatch = filename.match(
    /^(?:failed_)?(.+?)_(\d+(?:\.\d+)?)s\d*_([A-Za-z0-9-]+)_(\d{4})(\d{2})(\d{2})-(\d{6})\d*_\d+C\.(fits?|jpe?g|png)$/i,
  );
  if (dwarfRawTeleMatch) {
    // `60s60` is the exposure (60 s) then the gain (60): only the exposure is kept, in the same `<n>s` form as the
    // other devices' names.
    const [, target, seconds, mode, y, mo, d, hms] = dwarfRawTeleMatch;
    const ts = `${y}${mo}${d}-${hms}`;
    return {
      type: 'sub',
      target,
      filter: dwarfFilterName(mode) || undefined,
      timestamp: ts,
      date: `${y}-${mo}-${d}`,
      exposure: `${seconds}s`,
      extension: ext,
      isThumbnail: false,
    };
  }

  // Try simple pattern with timestamp: <Name>_<YYYYMMDD>[- _]<HHMMSS>
  // Accepts both dash (SeeStar: 20241015-210530) and underscore (DSO exports:
  // 20250323_060820) as the separator between date and time portions.
  const simpleMatch = filename.match(/^(.+?)_(\d{8})[-_](\d{6})([A-Z])?(?:_thn)?\./i);
  if (simpleMatch) {
    const [, target, datePart, timePart, suffix] = simpleMatch;
    const ts = `${datePart}-${timePart}`;
    // Any unrecognized .fit/.fits file is a raw sub-frame — stacked FITS always
    // start with "Stacked_" and are caught above, so anything reaching here is a
    // raw individual exposure from older firmware or non-standard naming.
    const isFits = ext === '.fit' || ext === '.fits' || ext === '.fts';
    const isVideo = ext === '.avi' || ext === '.mp4' || ext === '.mov';
    return {
      type: isVideo ? 'video' : isThumbnail ? 'thumbnail' : isFits ? 'sub' : 'other',
      target,
      timestamp: ts,
      date: `${datePart.slice(0, 4)}-${datePart.slice(4, 6)}-${datePart.slice(6, 8)}`,
      suffix: suffix || undefined,
      extension: ext,
      isThumbnail,
    };
  }

  // Dwarf naming. Dwarf splits the timestamp with dashes between Y-M-D and
  // H-M-S and adds an optional millisecond tail — different shape from the
  // SeeStar `YYYYMMDD-HHMMSS` token, so the simple regex above misses these.
  //
  //   001-DWARF3_M31_2026-05-13_22-15-08-421.fits   ← subframe
  //   DWARF3_M31_2026-05-13_22-15-08-421.jpg        ← preview
  //   DWARF3_M31_2026-05-13_22-15-08-421.fits       ← stack (Dwarf II)
  //
  // The numbered prefix marks a subframe. Targets may contain underscores
  // (e.g. NGC_7000); we restore them to spaces for display, matching how the
  // session-folder target is decoded in dwarfWalker.
  // The trailing `(?:_stacked-\d+)?` lets us absorb the only known suffix the
  // import pipeline bakes into rolling-stack filenames
  // (`DWARF3_<target>_<ts>_stacked-NNNN.fits`, see `dwarfLocalName` in
  // server/lib/library/import.ts). Audit 1.32: the previous wildcard
  // `(?:_[^.]+?)?` accepted arbitrary content between the timestamp and the
  // extension, so a hand-renamed `..._foo.fits` would parse as the same logical
  // file as the original and clobber it during re-import. Tightened to the
  // known suffix list — currently just `stacked-\d+`.
  // Two suffix alternatives:
  //   1. _<mode>_sub  — Dwarf II USB sub-frames renamed by dwarfLocalName; mode
  //      is preserved so the filter can be recovered (e.g. _Duo-Band_sub).
  //   2. _stacked-N | _sub | _thn  — bare suffix, no mode.
  // Splitting into two alternatives (rather than making mode optional before a
  // shared suffix group) prevents arbitrary user-renames like _userrename from
  // being swallowed as mode tokens (audit 1.32 guard preserved).
  const dwarfMatch = filename.match(
    /^(?:(\d{3,4})[-_])?DWARF3?_(.+?)_(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})(?:-\d+)?(?:_([A-Za-z][A-Za-z0-9-]*)_(sub)|_(stacked-\d+|sub|thn))?\.(?:fits?|jpe?g|png|tiff?)$/i,
  );
  if (dwarfMatch) {
    const [, idx, target, y, mo, d, hh, mm, ss, mode, subWithMode, suffix] = dwarfMatch;
    // Numeric prefix (Dwarf 3) or explicit `_sub` suffix (Dwarf II USB, written
    // by dwarfLocalName) both indicate an individual raw exposure.
    const isSub = !!idx || !!subWithMode || suffix?.toLowerCase() === 'sub';
    // Dwarf has no separate `_thn` variant — the single .jpg per session is
    // the rendered preview, equivalent to SeeStar's main stacked JPG. Classify
    // it as 'stacked' so it shows up alongside the .fits in session views.
    return {
      type: isSub ? 'sub' : 'stacked',
      subIndex: idx ? parseInt(idx) : undefined,
      target: target.replace(/_/g, ' '),
      filter: dwarfFilterName(mode) || undefined,
      timestamp: `${y}${mo}${d}-${hh}${mm}${ss}`,
      date: `${y}-${mo}-${d}`,
      extension: ext,
      isThumbnail: false,
    };
  }

  // Right-anchored date extraction: find _YYYYMMDD[_-]HHMMSS anywhere near the
  // end of the filename. Changes to the prefix never affect this — the date is
  // always at a fixed distance from the extension.
  const rightAnchorMatch = filename.match(/_(\d{8})[-_](\d{6})(?:_meteor)?(?:_thn)?\.[^.]+$/i)
    // The wide camera's Milky Way frames carry no prefix at all: `20261015-044409.jpg`.
    ?? filename.match(/^(\d{8})-(\d{6})(?:_thn)?\.[^.]+$/i);
  if (rightAnchorMatch) {
    const [, datePart, timePart] = rightAnchorMatch;
    return {
      type: isThumbnail ? 'thumbnail' : 'other',
      target: filename.substring(0, filename.lastIndexOf('.')),
      timestamp: `${datePart}-${timePart}`,
      date: `${datePart.slice(0, 4)}-${datePart.slice(4, 6)}-${datePart.slice(6, 8)}`,
      extension: ext,
      isThumbnail,
    };
  }

  // Capture software such as NINA writes `YYYY-MM-DD_HH-MM-SS` anywhere in the name. Only the date and time are
  // taken: which of the other words is the target cannot be told from the name.
  const dashed = filename.match(/(?:^|_)(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})(?=[_.])/);

  return {
    type: 'other',
    target: filename,
    ...(dashed && +dashed[4] < 24 && +dashed[5] < 60 && +dashed[6] < 60
      ? { date: `${dashed[1]}-${dashed[2]}-${dashed[3]}`, timestamp: `${dashed[1]}${dashed[2]}${dashed[3]}-${dashed[4]}${dashed[5]}${dashed[6]}` }
      : {}),
    extension: ext,
    isThumbnail,
  };
}

/**
 * Extract a session key from a parsed filename.
 * Sessions are grouped by date (YYYY-MM-DD) since the SeeStar
 * doesn't create subdirectories per session.
 */
export function getSessionKey(parsed: ParsedFilename): string {
  return parsed.date || 'unknown';
}

/**
 * Hour (local, 0-23) before which a capture still belongs to the previous
 * night's observing session. Matches the planner's rollover (see
 * `plannerToday` in src/lib/nightWindow.ts) so a session's calendar date and
 * the planner's "tonight" agree, and low enough that a midwinter session
 * running until a late dawn isn't yanked to the next night mid-capture. Keep
 * in sync with nightWindow.ts, NightDate.swift and PlannerTime.kt; on the server
 * every "which night is it" question goes through observingNightDateKey below.
 */
export const OBSERVING_NIGHT_ROLLOVER_HOUR = 7;

/**
 * The observing-night date key (`YYYY-MM-DD`, site-local) that `now` belongs to.
 * Before the rollover hour a caller is still mid-session on the night that began
 * the previous evening, so the key rolls back one day. Single home for the rule
 * shared by the forecast hero, the nightly planner prefetch, the planner and
 * explore routes' "tonight", and plan outcomes.
 */
export function observingNightDateKey(now: Date, timeZone?: string | null): string {
  const parts = localParts(now, timeZone);
  const today = localDateKey(now, timeZone);
  return parts.hour >= OBSERVING_NIGHT_ROLLOVER_HOUR ? today : addDaysToDateKey(today, -1);
}

/**
 * Local-noon UTC instant of the observing night `now` belongs to. Noon is a
 * safe anchor for downstream dark-window math: it is never near a DST boundary
 * and always lands on the intended calendar day.
 */
export function observingNightAnchor(now: Date, timeZone?: string | null): Date {
  return zonedDateTimeToUtc(observingNightDateKey(now, timeZone), { hour: 12 }, timeZone);
}

/**
 * Whether the observing-night rollover is turned on (Settings > General >
 * "Group sessions by observing night"). This is the single gate every
 * caller — direct or via sessionNightFor/clampToNightSafeTime — inherits
 * automatically, so no call site needs to know about the setting itself.
 * Defaults true (fails open) if the settings row can't be read for any
 * reason, matching the DB column's own default.
 */
export function observingNightGroupingEnabled(): boolean {
  try {
    return getSettingsData().groupObservingNights !== false;
  } catch {
    return true;
  }
}

/**
 * Roll a capture's calendar date back one day when its time-of-day falls
 * before the observing-night rollover hour, so a session that runs past
 * local midnight (e.g. 11pm-1am) groups under one date instead of splitting
 * across two. `hms` is an HHMMSS string; when it's absent (date-only
 * sources — a folder-name hint, a FITS DATE-OBS with no time card) there's no
 * time to test, so `date` is returned unchanged. Returns `date` unchanged
 * outright when the user has turned grouping off in Settings.
 */
export function observingNightDate(date: string, hms: string | null | undefined, fileName?: string): string {
  if (!observingNightGroupingEnabled()) return date;
  return rolloverDateUnconditional(date, hms, fileName);
}

/** "180.0s" → 180, "500ms" → 0.5, from a filename's exposure token. */
export function exposureSeconds(token: string | undefined): number | null {
  const m = token?.match(/^(\d+(?:\.\d+)?)(m?s)$/i);
  if (!m) return null;
  const value = parseFloat(m[1]!);
  if (!Number.isFinite(value) || value <= 0) return null;
  return m[2]!.toLowerCase() === 'ms' ? value / 1000 : value;
}

/**
 * A stacked file is stamped when it was saved, so a run that goes past the rollover hour left its stack on the next
 * night, apart from its own sub-frames, and the hours were counted twice. When the stack holds more exposure than has
 * passed since the rollover, the run began before it. Re-stacks are excluded: `stacksThatCount` places those.
 */
export function stackStartedBeforeRollover(fileName: string, hms: string): boolean {
  const hour = parseInt(hms.slice(0, 2), 10);
  if (!(hour >= OBSERVING_NIGHT_ROLLOVER_HOUR && hour < 12)) return false;
  if (isDeviceRestackName(fileName)) return false;
  const { frameCount, exposure } = parseFilename(fileName);
  const seconds = exposureSeconds(exposure);
  if (!frameCount || seconds === null) return false;
  const sinceRollover = (hour - OBSERVING_NIGHT_ROLLOVER_HOUR) * 3600
    + parseInt(hms.slice(2, 4) || '0', 10) * 60 + parseInt(hms.slice(4, 6) || '0', 10);
  return frameCount * seconds > sinceRollover;
}

/**
 * The rollover math itself, with no Settings check — always rolls back
 * regardless of whether grouping is currently turned on. Exists only so the
 * stale-session reconciliation (see reconcileStaleSessionDates in
 * observations.ts) can recognize a row written under the *other* convention
 * from whichever one is active now (e.g. a night-rolled row left behind after
 * the user turns grouping off, or a raw-date row left behind from before the
 * rollover existed at all) and merge it forward. Every other caller should
 * use observingNightDate, which respects the toggle.
 */
export function rolloverDateUnconditional(date: string, hms: string | null | undefined, fileName?: string): string {
  if (!hms || hms.length < 2) return date;
  const hour = parseInt(hms.slice(0, 2), 10);
  if (!Number.isFinite(hour)) return date;
  if (hour >= OBSERVING_NIGHT_ROLLOVER_HOUR && !(fileName && stackStartedBeforeRollover(fileName, hms))) return date;
  const m = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return date;
  // UTC-anchored arithmetic so day rollover (and month/year rollover) is
  // handled by Date itself rather than hand-rolled calendar math; the date
  // is a plain calendar string, not an instant, so UTC vs local doesn't matter.
  const prev = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - 1));
  return `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}-${String(prev.getUTCDate()).padStart(2, '0')}`;
}

/**
 * Session-grouping date for a parsed filename: the observing night the
 * capture belongs to, rather than its raw calendar date. Use this (not
 * `parsed.date`) everywhere session membership is decided, so a session that
 * crosses local midnight doesn't split into two. Returns null when no date
 * could be parsed at all.
 */
export function sessionNightFor(parsed: ParsedFilename): string | null {
  if (!parsed.date) return null;
  const hms = parsed.timestamp ? parsed.timestamp.slice(-6) : null;
  return observingNightDate(parsed.date, hms, parsed.fileName);
}

/**
 * Clamp an HHMMSS time-of-day into the rollover-safe zone (>= the rollover
 * hour) so it can never trigger `observingNightDate` when paired with an
 * explicitly-chosen calendar date. Needed anywhere a date is assigned
 * out-of-band from the real capture time (a folder-import merge override, a
 * manually-entered observation, a processed-image save) — embedding that
 * date next to an unmodified early-morning time would roll it back a second
 * time the next time the file is read. Only the hour is touched; minutes and
 * seconds are preserved for ordering/uniqueness. No-op when grouping is off
 * in Settings, since nothing rolls over in that mode anyway.
 */
export function clampToNightSafeTime(hms: string): string {
  if (!observingNightGroupingEnabled()) return hms;
  const hour = parseInt(hms.slice(0, 2), 10);
  if (Number.isFinite(hour) && hour < OBSERVING_NIGHT_ROLLOVER_HOUR) {
    return `${String(OBSERVING_NIGHT_ROLLOVER_HOUR).padStart(2, '0')}${hms.slice(2)}`;
  }
  return hms;
}

/** `M42_sub`, `IC 1318_subs`, and the hyphenated `Fish on the platter nebula-sub`
 *  the SeeStar writes for targets with a custom name. */
const SUB_FOLDER_RE = /[_-]subs?$/;

/**
 * Determine if a folder name is an object folder (not _sub, Samples, etc.)
 */
export function isObjectFolder(name: string): boolean {
  if (name === '.' || name === '..') return false;
  if (name === 'Samples') return false;
  if (SUB_FOLDER_RE.test(name)) return false;
  if (name.startsWith('.')) return false;
  return true;
}

/**
 * Determine if a folder is a sub-frames companion folder.
 */
export function isSubFolder(name: string): boolean {
  return SUB_FOLDER_RE.test(name);
}

/**
 * Get the base object name from a sub folder name.
 * "M42_sub" -> "M42", "IC 1318_subs" -> "IC 1318"
 */
export function getObjectFromSubFolder(subFolderName: string): string {
  return subFolderName.replace(SUB_FOLDER_RE, '');
}

/**
 * Normalize a catalog ID for lookup.
 * - Strips common astrophotography suffixes (Mosaic, Ha, OIII, panel, etc.)
 *   so "M31_Mosiac" and "M31_Ha" both resolve to "M31".
 * - Strips Seestar capture-mode suffixes (_photo, _video) so "lunar_photo"
 *   and "lunar_video" both resolve to "lunar".
 * - Removes spaces: "IC 1318" -> "IC1318", "M 42" -> "M42"
 */
export function normalizeCatalogId(folderId: string): string {
  // `panel` (not `panel\d*`) — the trailing `\s*\d*$` already strips any
  // number after any suffix word, including "panel". Keeping a second,
  // independently-optional \d* directly on "panel" as well made the two
  // adjacent \d* groups ambiguous over the same digits (e.g. "panel12" can
  // split as panel+"12"+"" or panel+"1"+"2"), which is the shape a crafted
  // folder name can turn into polynomial-time backtracking.
  // A real folder name is short; skip the suffix strip for a crafted long one.
  const suffixStripped = folderId.length > 200
    ? folderId
    : folderId.replace(/[_\s]+(mosai[ck]|mosiac|panel|ha|oiii|sii|sho|hoo|rgb|lrgb|nb|narrowband|broadband|luminance|lum|bicolor|tricolor|hargb|photo|video)\s*\d*$/i, '');
  return suffixStripped.replace(/\s+/g, '');
}

/**
 * The imaging-variant suffix of a folder or target name ("M31_mosaic" -> "_mosaic", "M16 Ha" -> "_Ha"),
 * or '' when there is none. Same word list as normalizeCatalogId, minus `_photo` / `_video`: those are
 * SeeStar capture modes of one target and collapse onto it, while a mosaic or a narrowband set is its
 * own object that the Library groups under the base object's card.
 */
export function variantSuffix(name: string): string {
  const withoutCaptureMode = name.replace(/_(photo|video)$/i, '');
  const m = withoutCaptureMode.match(/[_\s]+(mosai[ck]|mosiac|panel|ha|oiii|sii|sho|hoo|rgb|lrgb|nb|narrowband|broadband|luminance|lum|bicolor|tricolor|hargb)\s*(\d*)$/i);
  return m ? `_${m[1]}${m[2]}` : '';
}

/** Strip spaces from a folder name to produce the normalized DB primary key.
 *  "M 16" → "M16", "IC 1318" → "IC1318". Unlike normalizeCatalogId this does
 *  NOT strip variant suffixes, so "M16_Ha" stays "M16_Ha". */
export function normalizeObjectId(folderName: string): string {
  return folderName.replace(/\s+/g, '');
}

export const FILE_CATEGORIES = ['image', 'fits', 'video', 'thumbnail', 'other'] as const;
export type FileCategory = (typeof FILE_CATEGORIES)[number];

export function getFileCategory(name: string): FileCategory {
  const lower = name.toLowerCase();
  if (lower.includes('_thn.')) return 'thumbnail';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.png') || lower.endsWith('.tif') || lower.endsWith('.tiff')) return 'image';
  if (lower.endsWith('.fit') || lower.endsWith('.fits') || lower.endsWith('.fts')) return 'fits';
  if (lower.endsWith('.avi') || lower.endsWith('.mp4') || lower.endsWith('.mov')) return 'video';
  return 'other';
}

const REAL_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.tif', '.tiff', '.fit', '.fits', '.fts', '.avi', '.mp4', '.mov']);

// Single source of truth for extension -> Content-Type. Previously duplicated
// (and drifted — one copy missed .fts, another missed .fts and .mov) across
// routes/library.ts, routes/telescope.ts, and lib/library/dwarfRestack.ts.
const MIME_BY_EXTENSION: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.tif': 'image/tiff', '.tiff': 'image/tiff',
  '.fit': 'application/fits', '.fits': 'application/fits', '.fts': 'application/fits',
  '.xisf': 'application/x-xisf',
  '.avi': 'video/x-msvideo', '.mp4': 'video/mp4', '.mov': 'video/quicktime',
};

/** Takes either a bare filename or an extension-with-dot (e.g. from
 *  path.extname) — both resolve the same way since the lookup is keyed on
 *  whatever follows the last '.'. */
export function mimeTypeForExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot < 0) return 'application/octet-stream';
  return MIME_BY_EXTENSION[name.slice(dot).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * Returns true only for real image/data files.
 * Rejects macOS resource-fork files (._*), hidden files (.*),
 * and anything without a recognized extension.
 */
export function isRealFile(name: string): boolean {
  if (isHiddenOrSystemFile(name)) return false;
  const ext = name.substring(name.lastIndexOf('.')).toLowerCase();
  return REAL_EXTENSIONS.has(ext);
}

/**
 * OS bookkeeping rather than anything the user captured: macOS AppleDouble
 * sidecars (`._foo`), `.DS_Store`, `Thumbs.db`, and any dot-prefixed file.
 *
 * Split out of `isRealFile` because archive mode needs the two halves
 * separately. "Unrecognized extension" is a file the user may well want kept;
 * "OS junk" never is, and copying it into an archive would be noise.
 */
export function isHiddenOrSystemFile(name: string): boolean {
  if (name.startsWith('.')) return true;
  return name.toLowerCase() === 'thumbs.db';
}

/**
 * Companion files that describe a capture without being one.
 *
 * Deliberately a SEPARATE predicate from `isRealFile` rather than an addition
 * to `REAL_EXTENSIONS`. `isRealFile` has ~50 call sites and gates the gallery,
 * thumbnail generation, session file counts, and the ZIP export; widening it
 * would surface metadata as broken images throughout the app. Keeping the two
 * apart means a sidecar is stored and downloadable but is automatically absent
 * from every image query, with no extra filtering anywhere.
 *
 * The Dwarf's `shotsInfo.json` is the motivating case: exposure, gain, filter,
 * target coordinates, and frame counts, all previously discarded because the
 * importer only accepted image extensions.
 */
const SIDECAR_EXTENSIONS = new Set(['.json', '.txt']);

export function isSidecarFile(name: string): boolean {
  if (name.startsWith('._') || name.startsWith('.')) return false;
  const ext = name.substring(name.lastIndexOf('.')).toLowerCase();
  return SIDECAR_EXTENSIONS.has(ext);
}
