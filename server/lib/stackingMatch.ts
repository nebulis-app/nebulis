/**
 * Calibration matching for a stacking export — pure, no filesystem or database.
 *
 * Given the light frames of one or more nights (already grouped by night,
 * filter, exposure, gain and binning) and every calibration bundle in the
 * Calibration Library, picks for each light group:
 *
 *   - darks: same exposure, gain and binning; sensor temperature within
 *     DARK_TEMP_TOLERANCE_C of the lights. Preferred: the session's own
 *     telescope, not expired, closest temperature, more frames, newer.
 *   - flats: a bundle attached to the session (or the whole object) for this
 *     filter first; otherwise a flat bundle for the same filter and binning
 *     shot during the same observing night; otherwise the nearest one in time
 *     for that filter, flagged, since flats only hold for the optical train's
 *     state when they were shot.
 *   - flat darks: attached first, else same exposure, gain and binning as the
 *     picked flats, closest in time.
 *   - bias: same gain, offset and binning as the picked flats first, else
 *     as the lights. Only required when the flats have no flat darks, but
 *     included whenever found (stackers use it for the flats).
 *
 * Every frame must also come from the same camera as the lights (INSTRUME,
 * sensor size and pixel size, see `sameCamera`), and flats from the same
 * telescope too (the TELESCOP header, or the focal length on an ASIAIR, see
 * `sameTelescope`, and the same focal length whenever both headers have one, so
 * flats shot with a reducer never calibrate a night without it): another
 * rig's frames are never a fallback, the group gets no_dark / no_flat instead,
 * with the nearest set and what differs (`nearest`). The library's telescope folder only breaks ties
 * between flats that fit.
 *
 * Darks, flat darks and bias also need the lights' camera offset (OFFSET or
 * BLKLEVEL), since it shifts every pixel's level. Flats need the lights'
 * camera angle on a rotator (ROTATOR) within FLAT_ANGLE_TOLERANCE_DEG: a flat
 * holds the dust and vignetting of the rotation it was shot at, and turning
 * the camera turns them too. 0° and 180° are different angles, except on a
 * night that flipped: an ASIAIR reads its angle against the sky, so a
 * meridian flip turns it by 180° while the camera stays put on the
 * telescope. When the night's own lights sit at both angles
 * (`flippedAngleDeg`), a flat at either one fits them all.
 *
 * "Same" for a setting means equal when both sides know it: a field missing
 * from a filename or header never blocks a match on its own (that is how the
 * Calibration Library groups bundles too).
 */

import { zonedDateTimeToUtc } from './timezone.js';
import { dwarfDeviceName } from './dwarfFilters.js';

export type CalType = 'bias' | 'dark' | 'flat' | 'flatDark';

/** The rig a frame was shot with, read from its FITS header. Null fields are
 *  unknown and never block a match. */
export interface RigInfo {
  /** INSTRUME. */
  camera: string | null;
  /** TELESCOP, except on an ASIAIR, which writes the mount there (see `mount`). */
  telescope: string | null;
  /** The mount, set only when the frame comes from an ASIAIR: its TELESCOP
   *  names the mount (`ZWO AM3N`), so the optics are told apart by focal
   *  length instead. */
  mount?: string | null;
  /** FOCALLEN, in mm, when the header has it. */
  focalLengthMm?: number | null;
  /** Full sensor size in unbinned pixels (NAXIS1/2 × binning), larger side first. */
  sensorPx: [number, number] | null;
  /** Unbinned pixel size in µm (XPIXSZ / binning). */
  pixelUm: number | null;
}

/** One calibration bundle, flattened from the Calibration Library. */
export interface CalCandidate {
  type: CalType;
  scope: string | null;
  folderName: string;
  key: string;
  /** Human-facing bundle name, e.g. `Darks_180s_Bin1_gain200_-10C`. */
  name: string;
  exposureSec: number | null;
  gain: number | null;
  binning: number | null;
  sensorTempC: number | null;
  /** Most common filter label among the bundle's files (flats). */
  filter: string | null;
  capturedAt: string | null;
  isExpired: boolean;
  fileCount: number;
  bytes: number;
  /** From the header of one of the bundle's files, when it has one. */
  rig?: RigInfo | null;
  /** Camera offset (OFFSET / BLKLEVEL) from the same header. */
  offset?: number | null;
  /** Camera angle on a rotator, in degrees (flats). */
  cameraAngleDeg?: number | null;
}

export interface LightGroupInput {
  night: string;
  filter: string | null;
  exposureSec: number | null;
  gain: number | null;
  binning: number | null;
  /** Median of the group's frames. */
  sensorTempC: number | null;
  /** Telescope that captured the night, when known. */
  scope: string | null;
  /** Camera and telescope from the lights' headers, when known. */
  rig?: RigInfo | null;
  /** Camera offset (OFFSET / BLKLEVEL) of the lights. */
  offset?: number | null;
  /** Camera angle on a rotator, in degrees. */
  cameraAngleDeg?: number | null;
  /** The same camera on the other side of a meridian flip: the night's other lights' angle, 180° from this one's
   *  (see `flippedAngle`). Null when the night did not flip. */
  flippedAngleDeg?: number | null;
  /** The observing site's zone, which says when the night's noon was. The server's own zone is never right for this:
   *  a Docker host runs on UTC. */
  timeZone?: string | null;
}

export interface CalPick {
  candidate: CalCandidate;
  source: 'attached' | 'matched';
  /** Dark: |light − dark| temperature. */
  deltaTempC?: number;
  /** Flats / flat darks: days between the night and the bundle. */
  deltaDays?: number;
}

export type IssueCode =
  | 'no_dark'
  | 'dark_temp_far'
  | 'dark_expired'
  | 'no_flat'
  | 'flat_other_night'
  | 'flat_other_angle'
  | 'no_flat_calibration'
  | 'bias_expired'
  | 'unknown_settings'
  | 'dark_unknown_settings';

/** A setting a calibration set needs to share with the lights. */
export type SetField = 'camera' | 'telescope' | 'focalLength' | 'exposure' | 'gain' | 'offset' | 'binning' | 'temperature' | 'filter' | 'angle';

/** One way a set differs from the lights: what the lights have, and what the set has. */
export interface SetDifference {
  field: SetField;
  light: string | number | null;
  set: string | number | null;
}

/** The set that came closest when none fits, and why it does not. */
export interface NearestSet {
  bundle: string;
  differs: SetDifference[];
}

export interface MatchIssue {
  code: IssueCode;
  /** 'error' leaves a hole in the calibration; 'warning' is usable but worth a look. */
  severity: 'error' | 'warning';
  /** Values for the message (temperature gap, days, bundle name…). */
  params?: Record<string, string | number>;
  /** no_dark, no_flat: the closest set of that type in the library and what keeps it out. */
  nearest?: NearestSet;
}

export interface GroupMatch {
  dark: CalPick | null;
  flat: CalPick | null;
  flatDark: CalPick | null;
  bias: CalPick | null;
  issues: MatchIssue[];
}

export const DARK_TEMP_TOLERANCE_C = 2;
/** A rotator lands within a degree of where it is sent; past this, the dust in the flat no longer lines up. */
export const FLAT_ANGLE_TOLERANCE_DEG = 2;
/** Two focal lengths within this share are the same optics (an ASIAIR writes 609, 610 or 611 mm for one telescope). */
const FOCAL_LENGTH_TOLERANCE = 0.05;

const sameExposure = (a: number | null, b: number | null) =>
  a === null || b === null || Math.abs(a - b) <= Math.max(0.01, 0.005 * Math.max(a, b));
const sameSetting = (a: number | null, b: number | null) => a === null || b === null || a === b;
const sameOffset = (a: { offset?: number | null }, b: { offset?: number | null }) => sameSetting(a.offset ?? null, b.offset ?? null);
const normFilter = (f: string | null) => (f ?? '').trim().toLowerCase() || null;
// A DWARF's old and new firmware names are one device (dwarfDeviceName).
const normName = (s: string | null) => dwarfDeviceName(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '') || null;

/** Two header names for the same device: equal once punctuation is dropped,
 *  or one contains the other (`ZWO ASI585MC` / `ZWO ASI585MC Air`), since
 *  capture apps spell the same camera slightly differently. */
function sameName(a: string | null, b: string | null): boolean {
  const x = normName(a);
  const y = normName(b);
  return x === null || y === null || x.includes(y) || y.includes(x);
}

/** Same camera: model name, sensor size and pixel size agree wherever both
 *  sides know them. */
export function sameCamera(a: RigInfo | null | undefined, b: RigInfo | null | undefined): boolean {
  if (!a || !b) return true;
  if (!sameName(a.camera, b.camera)) return false;
  if (a.sensorPx && b.sensorPx
    && (Math.abs(a.sensorPx[0] - b.sensorPx[0]) > 2 || Math.abs(a.sensorPx[1] - b.sensorPx[1]) > 2)) return false;
  if (a.pixelUm !== null && b.pixelUm !== null && Math.abs(a.pixelUm - b.pixelUm) > 0.05 * Math.max(a.pixelUm, b.pixelUm)) return false;
  return true;
}

/** Same telescope name, for flats: the TELESCOP keyword agrees wherever both
 *  sides know it. The library's telescope folder is not a filter (a
 *  calibration library filed under another profile name still holds the
 *  right flats); it only ranks, see `otherFolder`. */
const sameTelescopeName = (group: LightGroupInput, c: CalCandidate) => sameName(group.rig?.telescope ?? null, c.rig?.telescope ?? null);

/** Same optical configuration, for flats: the focal lengths agree wherever both
 *  headers have one. A reducer or a Barlow changes the vignetting a flat
 *  holds, so flats shot with one never calibrate a night without it. It also
 *  tells two telescopes on one ASIAIR apart, since an ASIAIR writes the mount
 *  in TELESCOP. */
function sameFocalLength(group: LightGroupInput, c: CalCandidate): boolean {
  const x = group.rig?.focalLengthMm ?? null;
  const y = c.rig?.focalLengthMm ?? null;
  return x === null || y === null || Math.abs(x - y) <= FOCAL_LENGTH_TOLERANCE * Math.max(x, y);
}

const sameTelescope = (group: LightGroupInput, c: CalCandidate) => sameTelescopeName(group, c) && sameFocalLength(group, c);

/** Degrees between two camera angles, the short way round (359° and 1° are 2° apart). */
export function angleBetween(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * The angle each value belongs to, for splitting frames by rotation: angles
 * within FLAT_ANGLE_TOLERANCE_DEG of the smallest one of a set count as that
 * one. Null (no angle) stays null. The result follows the input's order.
 */
export function angleGroups(angles: readonly (number | null)[]): (number | null)[] {
  const reps: number[] = [];
  for (const a of [...new Set(angles.filter((v): v is number => v !== null))].sort((x, y) => x - y)) {
    if (!reps.some(r => angleBetween(r, a) <= FLAT_ANGLE_TOLERANCE_DEG)) reps.push(a);
  }
  return angles.map(a => (a === null ? null : reps.find(r => angleBetween(r, a) <= FLAT_ANGLE_TOLERANCE_DEG)!));
}

/**
 * The angle, among a night's lights, that `angle` turns into at a meridian flip: one within FLAT_ANGLE_TOLERANCE_DEG
 * of `angle` + 180°. An ASIAIR reads its angle against the sky, so a flip turns it by 180° while the camera stays on
 * the telescope, but a camera turned by hand during the night also leaves lights at both angles. It is therefore a
 * guess, only ever used to let the other side fill in when the lights' own side has no flat. Null when there is none.
 */
export function flippedAngle(angle: number | null | undefined, nightAngles: readonly (number | null)[]): number | null {
  if (angle === null || angle === undefined) return null;
  return nightAngles.find((a): a is number => a !== null && angleBetween(a, (angle + 180) % 360) <= FLAT_ANGLE_TOLERANCE_DEG) ?? null;
}

/** 1 when both the night and the bundle name a telescope folder and they differ. */
const otherFolder = (group: LightGroupInput, c: CalCandidate) => (group.scope && c.scope && group.scope !== c.scope ? 1 : 0);

/** Noon of the night's date to noon two days later, in the site's zone — covers dusk
 *  flats, dawn flats and flats shot the next afternoon. */
function nightWindow(night: string, timeZone?: string | null): [number, number] {
  const start = zonedDateTimeToUtc(night, { hour: 12 }, timeZone).getTime();
  return [start, start + 36 * 3600_000];
}

/**
 * A capture date after tomorrow is no date: a DWARF stamps its `CALI_FRAME` masters 2037-12-31, which put
 * factory flats eleven years from every night (nebulis-app/nebulis#139).
 */
function realCaptureTime(capturedAt: string | null, now = Date.now()): number | null {
  if (!capturedAt) return null;
  const t = new Date(capturedAt).getTime();
  if (Number.isNaN(t) || t > now + 86_400_000) return null;
  return t;
}

function daysFromNight(night: string, capturedAt: string | null, timeZone?: string | null): number | null {
  const t = realCaptureTime(capturedAt);
  if (t === null) return null;
  const [start, end] = nightWindow(night, timeZone);
  if (t >= start && t <= end) return 0;
  const gap = t < start ? start - t : t - end;
  return Math.max(1, Math.round(gap / 86_400_000));
}

/** Lower is better; compared lexicographically. */
type Score = number[];
function best<T>(items: T[], score: (t: T) => Score): T | null {
  let winner: T | null = null;
  let winnerScore: Score = [];
  for (const it of items) {
    const s = score(it);
    if (winner === null || compare(s, winnerScore) < 0) { winner = it; winnerScore = s; }
  }
  return winner;
}
function compare(a: Score, b: Score): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

const timeScore = (c: CalCandidate) => -(realCaptureTime(c.capturedAt) ?? 0);

/** The set of `type` that differs from the lights in the fewest settings, then the closest in temperature or angle,
 *  then the newest. Undefined when the library has no set of that type at all. */
function nearestSet(
  sets: CalCandidate[],
  differences: (c: CalCandidate) => SetDifference[],
  gap: (c: CalCandidate) => number,
): NearestSet | undefined {
  const scored = sets.map(c => ({ c, differs: differences(c) }));
  const chosen = best(scored, ({ c, differs }) => [differs.length, round1(gap(c)), timeScore(c)]);
  return chosen ? { bundle: chosen.c.name, differs: chosen.differs } : undefined;
}

/** The camera as a difference names it: its model, and its sensor size and pixel size when the models agree, since
 *  then that is what differs. */
function cameraDifference(light: RigInfo | null | undefined, set: RigInfo | null | undefined): SetDifference {
  const sensor = (r: RigInfo | null | undefined) => [
    r?.sensorPx ? `${r.sensorPx[0]}×${r.sensorPx[1]} px` : null,
    r?.pixelUm != null ? `${round1(r.pixelUm)} µm` : null,
  ].filter(Boolean).join(', ');
  const label = (r: RigInfo | null | undefined) => {
    if (!sameName(light?.camera ?? null, set?.camera ?? null)) return r?.camera ?? null;
    const s = sensor(r);
    return [r?.camera, s ? `(${s})` : null].filter(Boolean).join(' ') || null;
  };
  return { field: 'camera', light: label(light), set: label(set) };
}

/** What keeps a dark from these lights: camera, exposure, gain, offset, binning, then a temperature out of tolerance. */
function darkDifferences(group: LightGroupInput, c: CalCandidate): SetDifference[] {
  const out: SetDifference[] = [];
  if (!sameCamera(c.rig, group.rig)) out.push(cameraDifference(group.rig, c.rig));
  if (!sameExposure(c.exposureSec, group.exposureSec)) out.push({ field: 'exposure', light: group.exposureSec, set: c.exposureSec });
  if (!sameSetting(c.gain, group.gain)) out.push({ field: 'gain', light: group.gain, set: c.gain });
  if (!sameOffset(c, group)) out.push({ field: 'offset', light: group.offset ?? null, set: c.offset ?? null });
  if (!sameSetting(c.binning, group.binning)) out.push({ field: 'binning', light: group.binning, set: c.binning });
  if (c.sensorTempC !== null && group.sensorTempC !== null && Math.abs(c.sensorTempC - group.sensorTempC) > DARK_TEMP_TOLERANCE_C) {
    out.push({ field: 'temperature', light: group.sensorTempC, set: c.sensorTempC });
  }
  return out;
}

/** What keeps a flat from these lights: camera, telescope, focal length, binning, filter, then the camera angle. */
function flatDifferences(group: LightGroupInput, c: CalCandidate, nightFilterCount: number): SetDifference[] {
  const out: SetDifference[] = [];
  if (!sameCamera(c.rig, group.rig)) out.push(cameraDifference(group.rig, c.rig));
  if (!sameTelescopeName(group, c)) out.push({ field: 'telescope', light: group.rig?.telescope ?? null, set: c.rig?.telescope ?? null });
  if (!sameFocalLength(group, c)) out.push({ field: 'focalLength', light: group.rig?.focalLengthMm ?? null, set: c.rig?.focalLengthMm ?? null });
  if (!sameSetting(c.binning, group.binning)) out.push({ field: 'binning', light: group.binning, set: c.binning });
  if (!(normFilter(c.filter) === normFilter(group.filter) || (c.filter === null && nightFilterCount <= 1))) {
    out.push({ field: 'filter', light: group.filter, set: c.filter });
  }
  const a = group.cameraAngleDeg ?? null;
  const b = c.cameraAngleDeg ?? null;
  if (a !== null && b !== null && angleBetween(a, b) > FLAT_ANGLE_TOLERANCE_DEG) out.push({ field: 'angle', light: a, set: b });
  return out;
}

export function pickDark(group: LightGroupInput, all: CalCandidate[]): { pick: CalPick | null; issues: MatchIssue[] } {
  const settings = all.filter(c =>
    c.type === 'dark'
    && sameCamera(c.rig, group.rig)
    && sameExposure(c.exposureSec, group.exposureSec)
    && sameSetting(c.gain, group.gain)
    && sameOffset(c, group)
    && sameSetting(c.binning, group.binning));
  const delta = (c: CalCandidate) =>
    c.sensorTempC === null || group.sensorTempC === null ? 0 : Math.abs(c.sensorTempC - group.sensorTempC);
  const inTolerance = settings.filter(c => delta(c) <= DARK_TEMP_TOLERANCE_C);
  // What the lights record and the set does not: such a set passed the filter only because an unknown matches anything,
  // so a set known to fit always comes first, whatever its temperature within the tolerance (nebulis-app/nebulis#154).
  const unknown = (c: CalCandidate) => darkUnknowns(group, c);

  if (inTolerance.length === 0) {
    const nearest = best(settings, c => [delta(c)]);
    return {
      pick: null,
      issues: nearest
        ? [{ code: 'dark_temp_far', severity: 'error', params: { bundle: nearest.name, delta: round1(delta(nearest)) } }]
        : [{ code: 'no_dark', severity: 'error', ...withNearest(nearestSet(all.filter(c => c.type === 'dark'), c => darkDifferences(group, c), delta)) }],
    };
  }
  const chosen = best(inTolerance, c => [
    unknown(c).length,
    group.scope && c.scope !== group.scope ? 1 : 0,
    c.isExpired ? 1 : 0,
    round1(delta(c)),
    -c.fileCount,
    timeScore(c),
  ])!;
  const issues: MatchIssue[] = chosen.isExpired ? [{ code: 'dark_expired', severity: 'warning', params: { bundle: chosen.name } }] : [];
  if (unknown(chosen).length > 0) {
    issues.push({ code: 'dark_unknown_settings', severity: 'warning', params: { bundle: chosen.name } });
  }
  // A temperature the set does not record is not 0 °C away: no difference to report.
  const tempKnown = chosen.sensorTempC !== null && group.sensorTempC !== null;
  return { pick: { candidate: chosen, source: 'matched', ...(tempKnown ? { deltaTempC: round1(delta(chosen)) } : {}) }, issues };
}

/** The settings the lights record and the dark set does not, in the order they matter: exposure, gain, temperature. */
export function darkUnknowns(group: LightGroupInput, c: CalCandidate): Array<'exposure' | 'gain' | 'temperature'> {
  const out: Array<'exposure' | 'gain' | 'temperature'> = [];
  if (c.exposureSec === null && group.exposureSec !== null) out.push('exposure');
  if (c.gain === null && group.gain !== null) out.push('gain');
  if (c.sensorTempC === null && group.sensorTempC !== null) out.push('temperature');
  return out;
}

/**
 * Bias for the group. It is there to calibrate the flats, so a bias at the
 * picked flat's gain, offset and binning comes first: a DWARF 3 shoots its
 * flats and bias at gain 2 and its lights at 60, and a bias held to the
 * lights' settings never qualified (nebulis-app/nebulis#115). A setting the
 * flat does not record takes the lights' value. Without one, a bias at the
 * lights' settings, as before.
 */
function pickBias(group: LightGroupInput, all: CalCandidate[], flat: CalCandidate | null = null): CalPick | null {
  const fitsSettings = (c: CalCandidate, s: { gain: number | null; binning: number | null; offset?: number | null }) =>
    sameSetting(c.gain, s.gain) && sameOffset(c, s) && sameSetting(c.binning, s.binning);
  const flatSettings = flat && {
    gain: flat.gain ?? group.gain, binning: flat.binning ?? group.binning, offset: flat.offset ?? group.offset ?? null,
  };
  const forFlat = (c: CalCandidate) => flatSettings !== null && sameCamera(c.rig, flat?.rig) && fitsSettings(c, flatSettings);
  const chosen = best(
    all.filter(c => c.type === 'bias' && sameCamera(c.rig, group.rig) && (forFlat(c) || fitsSettings(c, group))),
    c => [forFlat(c) ? 0 : 1, group.scope && c.scope !== group.scope ? 1 : 0, c.isExpired ? 1 : 0, timeScore(c), -c.fileCount],
  );
  return chosen ? { candidate: chosen, source: 'matched' } : null;
}

/**
 * Flats for the group's filter. `attached` are the bundles attached to this
 * session (or the whole object); one without a filter label is taken when
 * the night has a single filter, since nothing else could tell them apart.
 * Flats at the lights' camera angle come first, attached or not; on a night
 * that flipped, the other side's angle counts as the lights' own. When none is
 * within the tolerance, the nearest angle is still used, with a
 * flat_other_angle warning: an ASIAIR's angle is read against the sky, so it
 * moves by 180° at a meridian flip while the camera stays put on the
 * telescope, and refusing would leave half of a flipped night without flats.
 */
export function pickFlat(
  group: LightGroupInput,
  all: CalCandidate[],
  attached: CalCandidate[],
  nightFilterCount: number,
): { pick: CalPick | null; issues: MatchIssue[] } {
  const filter = normFilter(group.filter);
  const angleGap = (c: CalCandidate) => {
    const a = group.cameraAngleDeg ?? null;
    const b = c.cameraAngleDeg ?? null;
    if (a === null || b === null) return 0;
    // On a night that flipped, the other side's angle is the same camera too.
    const flipped = group.flippedAngleDeg ?? null;
    return round1(Math.min(angleBetween(a, b), flipped === null ? Infinity : angleBetween(flipped, b)));
  };
  // Between two flats that fit, the one shot on the lights' own side of the flip.
  const otherSide = (c: CalCandidate) => {
    const a = group.cameraAngleDeg ?? null;
    const b = c.cameraAngleDeg ?? null;
    return a === null || b === null || angleBetween(a, b) <= FLAT_ANGLE_TOLERANCE_DEG ? 0 : 1;
  };
  const fitsBesidesAngle = (c: CalCandidate) => c.type === 'flat'
    && sameSetting(c.binning, group.binning)
    && sameCamera(c.rig, group.rig)
    && sameTelescope(group, c)
    && (normFilter(c.filter) === filter || (c.filter === null && nightFilterCount <= 1));
  const fits = (c: CalCandidate) => fitsBesidesAngle(c) && angleGap(c) <= FLAT_ANGLE_TOLERANCE_DEG;

  const att = best(attached.filter(fits), c => [normFilter(c.filter) === filter ? 0 : 1, otherSide(c), angleGap(c), otherFolder(group, c), timeScore(c)]);
  if (att) {
    return { pick: { candidate: att, source: 'attached', deltaDays: daysFromNight(group.night, att.capturedAt, group.timeZone) ?? undefined }, issues: [] };
  }

  // Unattached flats only match on an explicit filter label (or a lone
  // filter): guessing a filter for a mixed night would pair the wrong flats.
  const pool = all.filter(fits);
  const withDays = pool.map(c => ({ c, days: daysFromNight(group.night, c.capturedAt, group.timeZone) }));
  const chosen = best(withDays, ({ c, days }) => [days === null ? 1e6 : days, otherSide(c), angleGap(c), otherFolder(group, c), timeScore(c)]);
  if (!chosen) {
    const turned = best([...attached, ...all].filter(fitsBesidesAngle), c => [angleGap(c), timeScore(c)]);
    if (!turned) {
      const nearest = nearestSet([...attached, ...all].filter(c => c.type === 'flat'), c => flatDifferences(group, c, nightFilterCount), angleGap);
      return { pick: null, issues: [{ code: 'no_flat', severity: 'error', params: { filter: group.filter ?? '' }, ...withNearest(nearest) }] };
    }
    return {
      pick: {
        candidate: turned,
        source: attached.includes(turned) ? 'attached' : 'matched',
        deltaDays: daysFromNight(group.night, turned.capturedAt, group.timeZone) ?? undefined,
      },
      issues: [{ code: 'flat_other_angle', severity: 'warning', params: { bundle: turned.name, delta: angleGap(turned) } }],
    };
  }
  // A flat with no date may well be from this night: nothing says it is not, so nothing is said.
  const issues: MatchIssue[] = chosen.days === 0 || chosen.days === null
    ? []
    : [{ code: 'flat_other_night', severity: 'warning', params: { bundle: chosen.c.name, days: chosen.days ?? '?' } }];
  return { pick: { candidate: chosen.c, source: 'matched', deltaDays: chosen.days ?? undefined }, issues };
}

export function pickFlatDark(
  flat: CalCandidate,
  night: string,
  all: CalCandidate[],
  attached: CalCandidate[],
  lightRig: RigInfo | null = null,
  timeZone: string | null = null,
): CalPick | null {
  const fits = (c: CalCandidate) => c.type === 'flatDark'
    && sameCamera(c.rig, flat.rig)
    && sameCamera(c.rig, lightRig)
    && sameExposure(c.exposureSec, flat.exposureSec)
    && sameSetting(c.gain, flat.gain)
    && sameOffset(c, flat)
    && sameSetting(c.binning, flat.binning);
  const dist = (c: CalCandidate) => daysFromNight(night, c.capturedAt, timeZone) ?? 1e6;
  const att = best(attached.filter(fits), c => [dist(c), timeScore(c)]);
  if (att) return { candidate: att, source: 'attached', deltaDays: dist(att) };
  const chosen = best(all.filter(fits), c => [dist(c), timeScore(c)]);
  return chosen ? { candidate: chosen, source: 'matched', deltaDays: dist(chosen) } : null;
}

export function matchGroup(
  group: LightGroupInput,
  all: CalCandidate[],
  attached: CalCandidate[],
  nightFilterCount: number,
): GroupMatch {
  const issues: MatchIssue[] = [];
  if (group.exposureSec === null) issues.push({ code: 'unknown_settings', severity: 'warning' });

  const dark = pickDark(group, all);
  issues.push(...dark.issues);
  const flat = pickFlat(group, all, attached, nightFilterCount);
  issues.push(...flat.issues);
  const flatDark = flat.pick ? pickFlatDark(flat.pick.candidate, group.night, all, attached, group.rig ?? null, group.timeZone ?? null) : null;
  const bias = pickBias(group, all, flat.pick?.candidate ?? null);

  if (flat.pick && !flatDark && !bias) issues.push({ code: 'no_flat_calibration', severity: 'error' });
  if (bias?.candidate.isExpired && !flatDark) issues.push({ code: 'bias_expired', severity: 'warning', params: { bundle: bias.candidate.name } });

  return { dark: dark.pick, flat: flat.pick, flatDark, bias, issues };
}

const withNearest = (nearest: NearestSet | undefined): { nearest?: NearestSet } => (nearest ? { nearest } : {});

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

// Exported for tests.
export const _internal = { nightWindow, daysFromNight };