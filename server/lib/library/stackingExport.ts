/**
 * Library — a processing-ready export for one object: the lights kept for
 * the chosen nights plus the darks, flats, flat darks and bias that match
 * them, laid out for PixInsight WBPP or Siril.
 *
 * This file is the glue: it reads the lights (FITS header first, filename as
 * a fallback), flattens the Calibration Library (calibrationScan.ts) into
 * candidates, resolves the session's attached flats
 * (calibrationAttachments.ts), applies the Keep decisions from the sub-frame
 * quality report, and hands the actual matching to ../stackingMatch.ts.
 *
 * An object shot with several rigs or optical trains is exported as one set
 * per rig (see "Rigs" below): its own lights, the calibration matched to
 * them, its own folder, manifest and README, so frames from two focal lengths
 * or two cameras are never stacked together. With one rig the export is laid
 * out exactly as it always was.
 *
 * Nothing is copied on disk: the plan carries absolute paths and the route
 * streams them into a ZIP.
 */
import { lightExportName } from './exportNames.js';
import fs from 'fs';
import path from 'path';
import { parseFitsHeader } from '../fitsParser.js';
import { parseFilename } from '../telescopeFiles.js';
import { dwarfDeviceName, dwarfFilterName, isDwarfHeader } from '../dwarfFilters.js';
import type { FitsHeaderFix } from '../fitsHeaderFix.js';
import {
  angleGroups,
  flippedAngle,
  matchGroup,
  type CalCandidate,
  type CalPick,
  type CalType,
  type LightGroupInput,
  type MatchIssue,
  type RigInfo,
  sameCamera,
} from '../stackingMatch.js';
import { listCalibrationLibrary, calibrationBundleName, resolveFrameType, type CalibrationFile } from './calibrationScan.js';
import { isSensorTemperature } from './calibrationFolders.js';
import { resolveAttachmentsForSession } from './calibrationAttachments.js';
import { buildSessionReport } from '../frameAnalysis/service.js';
import { cameraAngleOf } from '../cameraAngle.js';
import { resolveLibraryFile } from './fileResolver.js';
import { dominantTelescopeForSession, getLibraryFilesForObject } from './libraryFiles.js';
import { opticalConfigsByProfile, resolveFrameOptics } from './sessionOptics.js';
import { getAllProfiles } from '../telescopes.js';
import { activeSiteTimeZone } from '../siteTimeZone.js';
import { getFilterAliasMap, normalizeFilterName } from './integration.js';
import { indexedFileStats } from './libraryIndex.js';
import { headerValuesOf, type HeaderValues } from './fitsHeaderCache.js';

/** Canonical filter name (built-in and user aliases, as in the integration
 *  breakdown), so a light shot through "H" finds flats labeled "Ha" when the
 *  user aliased them. Null for no filter. */
export type FilterNormalizer = (raw: string | null | undefined) => string | null;
export function filterNormalizer(): FilterNormalizer {
  const aliases = getFilterAliasMap();
  return raw => normalizeFilterName(raw, aliases) || null;
}

const HEADER_BYTES = 2880 * 10;

/** Headers read at once. Under the thread pool's size, so a plan does not starve other file work. */
const READ_AT_ONCE = 8;

/** `fn` over every item, a few at a time, results in the items' order. */
async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const at = next++;
      out[at] = await fn(items[at]);
    }
  }));
  return out;
}

// ─── Lights ─────────────────────────────────────────────────────────────────

export interface LightInfo {
  relPath: string;
  fileName: string;
  abs: string;
  bytes: number;
  night: string;
  filter: string | null;
  exposureSec: number | null;
  gain: number | null;
  binning: number | null;
  sensorTempC: number | null;
  kept: boolean;
  /** Camera and telescope from the header. */
  rig: RigInfo | null;
  /** Camera offset from the header (see offsetFromHeader). */
  offset: number | null;
  /** The camera angle of the night's lights this one is stacked with: its own
   *  (see cameraAngleOf), or the first of the night's within the flat
   *  tolerance of it, so a rotator landing a degree off does not split a group. */
  cameraAngleDeg: number | null;
  /** The header says the frame is already calibrated (see isPrecalibrated). */
  precalibrated: boolean;
  /** The telescope the file was imported for (`libraryFiles.telescopeId`), when recorded. */
  telescopeId?: string | null;
  /** The rig set the light belongs to (PlanRig.id); unset when the export has a single rig. */
  rigSet?: string;
  /** What Frame Analysis measured, for picking the frame a stack is lined up with; null when it has not. */
  measured?: { starCount: number; fwhm: number | null; elongation: number | null } | null;
}

const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : Number.parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : null;
};

/** The primary header's keywords; empty when the file has none or cannot be read. */
export function readHeaderValues(abs: string): HeaderValues {
  try {
    const fd = fs.openSync(abs, 'r');
    try {
      const buf = Buffer.alloc(HEADER_BYTES);
      const read = fs.readSync(fd, buf, 0, HEADER_BYTES, 0);
      return parseFitsHeader(buf.subarray(0, read)).values;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return {};
  }
}

/** `readHeaderValues` without holding the server while a slow share answers, for work nobody is waiting on. */
export async function readHeaderValuesAsync(abs: string): Promise<HeaderValues> {
  try {
    const handle = await fs.promises.open(abs, 'r');
    try {
      const buf = Buffer.alloc(HEADER_BYTES);
      const { bytesRead } = await handle.read(buf, 0, HEADER_BYTES, 0);
      return parseFitsHeader(buf.subarray(0, bytesRead)).values;
    } finally {
      await handle.close();
    }
  } catch {
    return {};
  }
}

const text = (v: unknown): string | null => (v === undefined || v === null ? null : String(v).trim() || null);

/** A frame an ASIAIR wrote: it signs CREATOR with the camera (`ZWO 585AIR`). */
const isAsiairHeader = (values: HeaderValues) => /^(zwo\b|asiair)/i.test(text(values['CREATOR']) ?? '');

/** Camera and telescope from a header: INSTRUME, TELESCOP, the full sensor
 *  size (NAXIS1/2 × binning), the unbinned pixel size and FOCALLEN. An ASIAIR
 *  writes the mount in TELESCOP, so there it is the mount and the telescope
 *  is unknown. Null with none. */
export function rigFromHeader(values: HeaderValues): RigInfo | null {
  const bin = num(values['XBINNING']) ?? 1;
  const w = num(values['NAXIS1']);
  const h = num(values['NAXIS2']);
  const pixel = num(values['XPIXSZ'] ?? values['PIXSIZE1']);
  const focal = num(values['FOCALLEN']);
  const telescop = text(values['TELESCOP']);
  const asiair = isAsiairHeader(values);
  const rig: RigInfo = {
    camera: text(values['INSTRUME']),
    telescope: asiair ? null : telescop,
    sensorPx: w && h ? [Math.max(w, h) * bin, Math.min(w, h) * bin] : null,
    pixelUm: pixel && pixel > 0 ? pixel / bin : null,
    ...(asiair && telescop ? { mount: telescop } : {}),
    ...(focal !== null && focal > 0 ? { focalLengthMm: focal } : {}),
  };
  return rig.camera || rig.telescope || rig.sensorPx || rig.pixelUm || rig.mount || rig.focalLengthMm ? rig : null;
}

/** Camera offset: OFFSET (ZWO cameras, NINA, ASIAIR), or BLKLEVEL, which some
 *  capture apps write instead. Null when the header has neither. */
export function offsetFromHeader(values: HeaderValues): number | null {
  return num(values['OFFSET'] ?? values['BLKLEVEL']);
}

export { cameraAngleOf } from '../cameraAngle.js';

/** Lights already calibrated by a pipeline: Telescope.live and other remote
 *  observatories write PROC = 'True'; PixInsight and others write CALSTAT
 *  (the steps applied, e.g. 'BDF'). Such lights need no calibration frames. */
export function isPrecalibrated(values: HeaderValues): boolean {
  const proc = values['PROC'];
  if (proc === true || /^(t|true|y|yes|1)$/i.test(String(proc ?? '').trim())) return true;
  return /[bdf]/i.test(String(values['CALSTAT'] ?? ''));
}

/** Settings of one light: FITS header first (EXPTIME, GAIN, XBINNING,
 *  CCD-TEMP, FILTER), the ASIAIR-style filename for anything it lacks. */
export function readLightSettings(
  abs: string,
  fileName: string,
  values: HeaderValues = readHeaderValues(abs),
): Pick<LightInfo, 'filter' | 'exposureSec' | 'gain' | 'binning' | 'sensorTempC'> {
  // ASIAIR names write a decimal point as an underscore on some firmware (`120_0s`,
  // `-8_0C`): read either, or the fallback takes the digits after the underscore alone.
  const fromName = (re: RegExp) => {
    const m = re.exec(fileName);
    return m ? Number.parseFloat(m[1].replace('_', '.')) : null;
  };
  const exposureFromName = (): number | null => {
    const m = /_(\d+(?:[._]\d+)?)(m?s)_/i.exec(fileName);
    if (!m) return null;
    const value = Number.parseFloat(m[1].replace('_', '.'));
    return m[2].toLowerCase() === 'ms' ? value / 1000 : value;
  };
  const rawHeaderFilter = values['FILTER'] === undefined ? '' : String(values['FILTER']).trim();
  // A DWARF's renamed filter ("Duo-Band", now "HO") under its current name, as everywhere else.
  const headerFilter = rawHeaderFilter && isDwarfHeader(values) ? dwarfFilterName(rawHeaderFilter) : rawHeaderFilter;
  const exposure = num(values['EXPTIME'] ?? values['EXPOSURE']) ?? exposureFromName();
  return {
    filter: headerFilter || parseFilename(fileName).filter || null,
    exposureSec: exposure !== null && exposure > 0 ? exposure : null,
    gain: num(values['GAIN']) ?? fromName(/_gain(\d+)/i),
    binning: num(values['XBINNING']) ?? fromName(/_Bin(\d+)/i),
    sensorTempC: [num(values['CCD-TEMP'] ?? values['TEMPERAT']), fromName(/_(-?\d+(?:[._]\d+)?)C(?:_|\.)/)]
      .find((t): t is number => t !== null && isSensorTemperature(t)) ?? null,
  };
}

/**
 * A night's raw lights with their settings and whether each is kept. Which frames exist and who is kept come from
 * Frame Analysis (`buildSessionReport`): the user's keep / reject wins, otherwise a frame is kept unless it was
 * graded bad, and a frame that has not been measured is kept. `unmeasured` says how many have no grade yet, so the
 * dialog can offer to measure them before exporting.
 */
async function nightLights(
  objectId: string,
  night: string,
  normalize: FilterNormalizer,
  fileTelescopes: Map<string, string>,
): Promise<{ lights: LightInfo[]; unmeasured: number }> {
  const report = buildSessionReport([objectId], night);
  // Size and date come from the library index where it has them, so a saved header costs no disk call at all.
  const indexed = indexedFileStats(report.frames.map(row => row.path));
  const read = await mapLimit(report.frames, READ_AT_ONCE, async (row): Promise<LightInfo | null> => {
    const resolved = resolveLibraryFile(row.path);
    if (!resolved) return null; // outside the library or gone: nothing to export
    // Listed but gone: zero bytes, still listed.
    const stamp = indexed.get(row.path) ?? await fs.promises.stat(resolved.abs).catch(() => ({ size: 0, mtimeMs: 0 }));
    const header = await headerValuesOf(resolved.abs, stamp);
    const settings = readLightSettings(resolved.abs, row.name, header);
    return {
      relPath: row.path,
      fileName: row.name,
      telescopeId: fileTelescopes.get(row.path) ?? null,
      abs: resolved.abs,
      bytes: stamp.size,
      night,
      ...settings,
      filter: normalize(settings.filter),
      kept: row.kept,
      rig: rigFromHeader(header),
      offset: offsetFromHeader(header),
      cameraAngleDeg: cameraAngleOf(header, row.name),
      precalibrated: isPrecalibrated(header),
      measured: row.metrics && { starCount: row.metrics.starCount, fwhm: row.metrics.fwhm, elongation: row.metrics.elongation },
    };
  });
  const lights = read.filter((light): light is LightInfo => light !== null);
  // One night can hold two rotations (a meridian flip turns the camera by 180°): each gets its own group and flats.
  angleGroups(lights.map(light => light.cameraAngleDeg)).forEach((angle, i) => { lights[i].cameraAngleDeg = angle; });
  return { lights, unmeasured: report.graded ? report.total - report.measured : 0 };
}

// ─── Calibration candidates ─────────────────────────────────────────────────

export interface CandidateWithFiles extends CalCandidate {
  files: CalibrationFile[];
  /** The bundle's key from before flats were split by angle (CalibrationSettingsGroup.legacyKey). */
  legacyKey?: string;
}

/** One candidate: a Calibration Library bundle, or for flats one filter's
 *  and one camera angle's share of it (see listCalibrationCandidates). */
type CandidateRef = { scope: string | null; folderName: string; key: string; filter: string | null; cameraAngleDeg?: number | null };
const candidateId = (c: CandidateRef) => `${c.scope ?? ''}\u0000${c.folderName}\u0000${c.key}\u0000${c.filter ?? ''}`
  + (c.cameraAngleDeg === undefined || c.cameraAngleDeg === null ? '' : `\u0000${c.cameraAngleDeg}`);
/**
 * One filter's and camera angle's share of a Calibration Library bundle, as the stacking plan picked it (its
 * `filter` and `cameraAngleDeg`), with its files: what a calibration download sends when it is asked for that
 * share and not the whole bundle. A key from before flats were split by angle still finds it. Null when the
 * library no longer has it.
 */
export async function findCalibrationShare(ref: CandidateRef): Promise<CandidateWithFiles | null> {
  const id = candidateId(ref);
  const candidates = await listCalibrationCandidates();
  for (const c of candidates) {
    if (candidateId(c) === id) return c;
    if (c.legacyKey && candidateId({ ...c, key: c.legacyKey }) === id) return c;
  }
  // A share asked for by its filter alone (the Calibration Library list knows no angle a FITS header gives):
  // the one share of that filter, when there is only one.
  if (ref.cameraAngleDeg === undefined || ref.cameraAngleDeg === null) {
    const plain = candidateId({ ...ref, cameraAngleDeg: null });
    const same = candidates.filter(c => candidateId({ ...c, cameraAngleDeg: null }) === plain);
    if (same.length === 1) return same[0];
  }
  return null;
}

/** The bundle a candidate came from, which is what attachments point at. */
const bundleId = (scope: string | null, folderName: string, key: string) => `${scope ?? ''}\u0000${folderName}\u0000${key}`;

/** The header of a bundle's first FITS file, which stands for the bundle: its
 *  rig, offset and camera angle, none of which every name carries. Empty
 *  without one. */
async function bundleHeader(files: CalibrationFile[]): Promise<{ values: HeaderValues; name: string }> {
  const fits = files.find(f => /\.(fits?|fts)$/i.test(f.name));
  if (!fits) return { values: {}, name: files[0]?.name ?? '' };
  return { values: await headerValuesOf(fits.path, { size: fits.size, mtimeMs: Date.parse(fits.modifiedAt) || 0 }), name: fits.name };
}

function sumBytes(files: CalibrationFile[]): number {
  return files.reduce((n, f) => n + f.size, 0);
}

/**
 * Every bundle of the Calibration Library as a matching candidate.
 *
 * The library groups frames by exposure, gain, binning and temperature, not
 * by filter, so flats of two filters shot at the same exposure share one
 * bundle there. Each filter's flats are split into a candidate of their own
 * here (named `<bundle>_<filter>`), or every filter would be calibrated with
 * all of them. Filter labels go through the same aliases as the integration
 * breakdown. Flats are split by camera angle the same way (named
 * `<bundle>_<angle>deg`), from the angle in their names: the library does not
 * group by it, and a night's flats before and after a meridian flip are 180°
 * apart.
 */
/** One filter's and camera angle's files of a bundle, and whether the bundle is split that way at all. */
export interface BundleShare {
  /** The filter as the stacking plan names it ('' when the files carry none). */
  filter: string;
  /** The camera angle the file names give, or null. */
  angle: number | null;
  files: CalibrationFile[];
  byFilter: boolean;
  byAngle: boolean;
}

/**
 * A bundle's files the way the stacking plan splits them: flats by filter (through the filter aliases), then by
 * the camera angle in their names. Any other type stays whole. listCalibrationCandidates and the Calibration
 * Library list both use it, so a share named in one is found in the other.
 */
export function splitBundleFiles(type: string, files: CalibrationFile[], normalize: FilterNormalizer): BundleShare[] {
  const byFilter = new Map<string, CalibrationFile[]>();
  for (const f of files) {
    const k = type === 'flat' ? normalize(f.info?.filterLabel) ?? '' : '';
    const list = byFilter.get(k);
    if (list) list.push(f); else byFilter.set(k, [f]);
  }
  const out: BundleShare[] = [];
  for (const [filter, filterFiles] of byFilter) {
    const byAngle = new Map<number | null, CalibrationFile[]>();
    const angles = type === 'flat' ? angleGroups(filterFiles.map(f => f.info?.cameraAngleDeg ?? null)) : filterFiles.map(() => null);
    filterFiles.forEach((f, i) => {
      const list = byAngle.get(angles[i]);
      if (list) list.push(f); else byAngle.set(angles[i], [f]);
    });
    for (const [angle, list] of byAngle) {
      out.push({ filter, angle, files: list, byFilter: byFilter.size > 1, byAngle: byAngle.size > 1 });
    }
  }
  return out;
}

/** A share's name: the bundle's, then `_<filter>` and `_<angle>deg` when the bundle is split that way. */
export function shareName(bundleName: string, share: BundleShare): string {
  const name = share.byFilter && share.filter ? `${bundleName}_${share.filter}` : bundleName;
  return share.byAngle && share.angle !== null ? `${name}_${share.angle}deg` : name;
}

export async function listCalibrationCandidates(normalize: FilterNormalizer = filterNormalizer()): Promise<CandidateWithFiles[]> {
  const out: CandidateWithFiles[] = [];
  for (const group of listCalibrationLibrary()) {
    for (const set of group.settingsGroups) {
      const type = resolveFrameType(group.type, set.frameType);
      if (type === 'mixed') continue;
      const base = {
        type: type as CalType,
        scope: group.scope,
        folderName: group.folderName,
        key: set.key,
        ...(set.legacyKey ? { legacyKey: set.legacyKey } : {}),
        name: calibrationBundleName(group, set),
        exposureSec: set.exposureSec,
        gain: set.gain,
        binning: set.binning,
        sensorTempC: set.sensorTempC,
        capturedAt: set.capturedAt,
        isExpired: set.isExpired,
      };
      for (const share of splitBundleFiles(type, set.files, normalize)) {
        const header = await bundleHeader(share.files);
        out.push({
          ...base,
          rig: rigFromHeader(header.values),
          offset: offsetFromHeader(header.values),
          ...(type === 'flat' ? { cameraAngleDeg: share.angle ?? cameraAngleOf(header.values, header.name) } : {}),
          name: shareName(base.name, share),
          filter: share.filter || null,
          fileCount: share.files.length,
          bytes: sumBytes(share.files),
          files: share.files,
        });
      }
    }
  }
  return out;
}

// ─── Rigs ───────────────────────────────────────────────────────────────────

/**
 * The rig or optical train one light was shot with. Lights of two trains are
 * never stacked together: a reducer changes the focal length, field and
 * sampling, another camera the sensor, and their calibration differs too.
 */
export interface LightTrain {
  /** 'session': the telescope the night (or the file) was imported for, with
   *  its optical configuration as the object page resolves it (sessionOptics.ts).
   *  'header': no telescope recorded, so the FITS header says what it can. */
  source: 'session' | 'header';
  telescopeId: string | null;
  /** The telescope's name, or TELESCOP from the header (the mount on an ASIAIR). */
  name: string | null;
  configId: string | null;
  configName: string | null;
  focalLengthMm: number | null;
  /** INSTRUME, when the header says. */
  camera: string | null;
  /** The sensor, from the header: full size in unbinned pixels and pixel size. Tells a shortened INSTRUME
   *  ("FLI") from another camera: see assignRigSets. */
  sensor?: Sensor | null;
}

type Sensor = { px: [number, number]; pixelUm: number | null };

/** Two focal lengths within this share are one train: FOCALLEN is often the
 *  nominal value and an ASIAIR writes 609, 610 or 611 mm for one telescope,
 *  while a reducer is never within 5 % of native (as in sessionOptics.ts). */
const RIG_FOCAL_TOLERANCE = 0.05;

const normRigName = (s: string | null) => dwarfDeviceName(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const rigWords = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** The same sensor as the calibration matcher sees it (`sameCamera`), the names left out. */
const sameSensor = (a: Sensor, b: Sensor) => sameCamera(
  { camera: null, telescope: null, sensorPx: a.px, pixelUm: a.pixelUm },
  { camera: null, telescope: null, sensorPx: b.px, pixelUm: b.pixelUm },
);

type CameraNames = Map<string, { raw: string; sensors: Sensor[] }>;

/**
 * Capture software does not always write the camera's full name: Telescope.live's FLI PL16803 is `FLI PL16803` in
 * some years and `FLI` in others. Within one train, a name that is the start of another, word for word, is that
 * camera when every sensor it was seen with is one the longer name was seen with too. Two cameras that only share a
 * brand keep their own sets, and so does a name whose sensor is unknown. Maps each shortened name to the full one.
 */
function cameraAliases(names: CameraNames): Map<string, string> {
  const out = new Map<string, string>();
  for (const [norm, short] of names) {
    if (short.sensors.length === 0) continue;
    const words = rigWords(short.raw);
    const fits = [...names].filter(([other, full]) => {
      if (other === norm) return false;
      const longer = rigWords(full.raw);
      return longer.length > words.length && words.every((w, i) => longer[i] === w)
        && short.sensors.every(a => full.sensors.some(b => sameSensor(a, b)));
    });
    // Two longer names it could be: leave it alone.
    if (fits.length === 1) out.set(norm, fits[0][0]);
  }
  return out;
}

/**
 * The train of each light, resolved as Frame Analysis resolves it (`resolveFrameOptics`): the telescope its file was
 * imported for, else the night's, with that telescope's optical configuration. Without any telescope recorded, the
 * header: TELESCOP (or the ASIAIR's mount) and FOCALLEN.
 */
function trainResolver(objectId: string): (light: LightInfo) => LightTrain {
  const names = new Map(getAllProfiles().map(p => [p.id, p.name]));
  const configs = opticalConfigsByProfile();
  return light => {
    // A DWARF under its current firmware's name, so the set's label and folder read the same for old and new nights.
    const camera = dwarfDeviceName(light.rig?.camera ?? null);
    const sensor = light.rig?.sensorPx ? { px: light.rig.sensorPx, pixelUm: light.rig.pixelUm ?? null } : null;
    const resolved = resolveFrameOptics(
      objectId, light.night, { telescopeId: light.telescopeId, focalMm: light.rig?.focalLengthMm ?? null }, configs,
    );
    if (!resolved) {
      return {
        source: 'header', telescopeId: null, name: dwarfDeviceName(light.rig?.telescope ?? light.rig?.mount ?? null),
        configId: null, configName: null, focalLengthMm: light.rig?.focalLengthMm ?? null, camera, sensor,
      };
    }
    const { telescopeId, optics } = resolved;
    return {
      source: 'session', telescopeId, name: names.get(telescopeId) ?? null,
      configId: optics.configId, configName: optics.configName, focalLengthMm: optics.focalLengthMm, camera, sensor,
    };
  };
}

/** One rig set as the export sees it, before its plan totals. */
export interface RigSet {
  id: string;
  train: LightTrain;
}

/**
 * Sort lights into rig sets from their trains. A detail one light lacks never
 * makes a set of its own when there is only one it can belong to: a light
 * with no INSTRUME joins its train's only camera, a shortened INSTRUME is its
 * full name when the sensor agrees (cameraAliases), a focal length within
 * RIG_FOCAL_TOLERANCE (or a missing one, with a single candidate) joins the
 * same train, and a light nothing is known about joins the only other set.
 * Lights with no telescope recorded join the one recorded set that has their
 * camera and focal length, so one telescope is not split by an unrecorded night.
 * Returns each light's set id, in the input's order, and the sets.
 */
export function assignRigSets(trains: readonly LightTrain[]): { ids: string[]; sets: Map<string, RigSet> } {
  const baseOf = (t: LightTrain) => `${t.source}|${t.telescopeId ?? normRigName(t.name)}|${t.configId ?? ''}`;
  const bases = trains.map(baseOf);

  // Each train's camera names with the sensors seen under them, to fold a shortened name into the full one.
  const namesByBase = new Map<string, CameraNames>();
  trains.forEach((t, i) => {
    const cam = normRigName(t.camera);
    if (!cam) return;
    const names: CameraNames = namesByBase.get(bases[i]) ?? new Map();
    const entry = names.get(cam) ?? { raw: t.camera!, sensors: [] };
    if (t.sensor && !entry.sensors.some(known => sameSensor(known, t.sensor!))) entry.sensors.push(t.sensor);
    names.set(cam, entry);
    namesByBase.set(bases[i], names);
  });
  const aliasesByBase = new Map([...namesByBase].map(([base, names]) => [base, cameraAliases(names)]));
  const canonicalCam = (base: string, cam: string) => aliasesByBase.get(base)?.get(cam) ?? cam;

  const camerasByBase = new Map<string, Set<string>>();
  trains.forEach((t, i) => {
    const cam = normRigName(t.camera);
    if (!cam) return;
    const set = camerasByBase.get(bases[i]) ?? new Set<string>();
    set.add(canonicalCam(bases[i], cam));
    camerasByBase.set(bases[i], set);
  });
  const cams = trains.map((t, i) => {
    const cam = normRigName(t.camera);
    if (cam) return canonicalCam(bases[i], cam);
    const known = camerasByBase.get(bases[i]);
    return known && known.size === 1 ? [...known][0] : '';
  });

  // A configuration fixes the focal length; without one, nearby FOCALLEN values are one train.
  const focalsByKey = new Map<string, number[]>();
  trains.forEach((t, i) => {
    if (t.configId || t.focalLengthMm === null) return;
    const k = `${bases[i]}|${cams[i]}`;
    focalsByKey.set(k, [...(focalsByKey.get(k) ?? []), t.focalLengthMm]);
  });
  const clustersByKey = new Map<string, number[]>();
  for (const [k, focals] of focalsByKey) {
    const reps: number[] = [];
    for (const f of [...focals].sort((a, b) => a - b)) {
      const last = reps[reps.length - 1];
      if (last === undefined || Math.abs(f - last) > RIG_FOCAL_TOLERANCE * last) reps.push(f);
    }
    clustersByKey.set(k, reps);
  }
  const focalOf = (t: LightTrain, i: number): number | null => {
    if (t.configId) return t.focalLengthMm;
    const reps = clustersByKey.get(`${bases[i]}|${cams[i]}`) ?? [];
    if (t.focalLengthMm === null) return reps.length === 1 ? reps[0] : null;
    return [...reps].reverse().find(r => t.focalLengthMm! >= r) ?? reps[0] ?? t.focalLengthMm;
  };

  let ids = trains.map((t, i) => {
    const focal = focalOf(t, i);
    return `${bases[i]}|${cams[i]}|${t.configId || focal === null ? '' : Math.round(focal)}`;
  });
  const sets = new Map<string, RigSet>();
  trains.forEach((t, i) => {
    const existing = sets.get(ids[i]);
    if (!existing) {
      // A set's camera is the full name, even when its first light carried the shortened one.
      const camera = cams[i] ? namesByBase.get(bases[i])?.get(cams[i])?.raw ?? t.camera : t.camera;
      sets.set(ids[i], { id: ids[i], train: { ...t, camera, focalLengthMm: focalOf(t, i) } });
    } else if (!existing.train.camera && t.camera) {
      existing.train = { ...existing.train, camera: t.camera };
    }
  });

  // A night with no telescope recorded, shot with the same camera at the same focal length as one recorded set, is
  // that telescope. With two such sets there is no telling which, so it stays apart.
  const recorded = [...sets.values()].filter(s => s.train.source === 'session');
  for (const set of [...sets.values()]) {
    const { source, camera, focalLengthMm } = set.train;
    if (source !== 'header' || !camera || focalLengthMm === null) continue;
    const matches = recorded.filter(r => r.train.focalLengthMm !== null && normRigName(r.train.camera) === normRigName(camera)
      && Math.abs(r.train.focalLengthMm - focalLengthMm) <= RIG_FOCAL_TOLERANCE * r.train.focalLengthMm);
    if (matches.length !== 1) continue;
    ids = ids.map(id => (id === set.id ? matches[0].id : id));
    sets.delete(set.id);
  }

  // Nothing known about these lights at all (no telescope, unreadable header): the only other set is theirs.
  const unknown = (s: RigSet) => s.train.source === 'header' && !s.train.name && !s.train.camera && s.train.focalLengthMm === null;
  const known = [...sets.values()].filter(s => !unknown(s));
  if (known.length === 1 && known.length < sets.size) {
    const into = known[0].id;
    ids = ids.map(() => into);
    for (const id of [...sets.keys()]) if (id !== into) sets.delete(id);
  }
  return { ids, sets };
}

/** What a set is called: the telescope and its configuration (or focal
 *  length), and the camera when two sets would read the same without it.
 *  Null when nothing is known. */
export function rigLabels(sets: RigSet[]): Map<string, string | null> {
  const optics = (t: LightTrain) => t.configName ?? (t.focalLengthMm !== null ? `${Math.round(t.focalLengthMm)} mm` : null);
  const base = new Map(sets.map(s => {
    const o = optics(s.train);
    const label = s.train.name ? (o ? `${s.train.name} (${o})` : s.train.name) : o;
    return [s.id, label] as const;
  }));
  const count = new Map<string | null, number>();
  for (const label of base.values()) count.set(label, (count.get(label) ?? 0) + 1);
  return new Map(sets.map(s => {
    const label = base.get(s.id) ?? null;
    if (label !== null && (count.get(label) ?? 0) <= 1) return [s.id, label];
    const camera = s.train.camera;
    return [s.id, label && camera ? `${label} · ${camera}` : label ?? camera];
  }));
}

/** A set's folder: `RIG_<label>` with only letters, digits and dashes, so it
 *  reads as a WBPP grouping keyword (RIG) from the path like NIGHT_ and
 *  FILTER_ do, and is a safe name on every file system. */
export function rigFolder(label: string | null): string {
  const slug = (label ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `RIG_${slug || 'unknown'}`;
}

// ─── Plan ───────────────────────────────────────────────────────────────────

export interface PlanCalibration {
  type: CalType;
  name: string;
  scope: string | null;
  folderName: string;
  key: string;
  source: 'attached' | 'matched';
  fileCount: number;
  bytes: number;
  exposureSec: number | null;
  gain: number | null;
  binning: number | null;
  sensorTempC: number | null;
  filter: string | null;
  capturedAt: string | null;
  isExpired: boolean;
  /** Flats: the camera angle they were shot at, when known. */
  cameraAngleDeg?: number | null;
  deltaTempC?: number;
  deltaDays?: number;
}

export interface PlanGroup {
  id: string;
  night: string;
  filter: string | null;
  exposureSec: number | null;
  gain: number | null;
  binning: number | null;
  sensorTempC: number | null;
  /** INSTRUME / TELESCOP of the lights, when the headers say. */
  camera: string | null;
  telescope: string | null;
  /** The mount, for ASIAIR lights, whose TELESCOP names it (`telescope` is then null). */
  mount?: string;
  /** FOCALLEN of the lights, in mm, when the headers say: flats must share it. */
  focalLengthMm?: number;
  /** Camera offset and camera angle of the lights, when known. */
  offset: number | null;
  cameraAngleDeg: number | null;
  /** The lights are already calibrated (header, or asked for): no calibration frames are matched or exported. */
  precalibrated: boolean;
  frames: number;
  kept: number;
  bytes: number;
  dark: PlanCalibration | null;
  flat: PlanCalibration | null;
  flatDark: PlanCalibration | null;
  bias: PlanCalibration | null;
  issues: MatchIssue[];
  /** The rig set (PlanRig.id) the group belongs to. Only set when the plan has several. */
  rig?: string;
}

type PlanTotals = StackingPlan['totals'];

/** One rig or optical train's set of an export with several (see LightTrain). */
export interface PlanRig {
  id: string;
  /** e.g. "Elendil (Reducer 0.75x)", "ZWO AM5 (360 mm)"; null when nothing is known. */
  label: string | null;
  /** The set's folder in the ZIP, e.g. `RIG_Elendil-Reducer-0-75x`. */
  folder: string;
  source: LightTrain['source'];
  telescopeId: string | null;
  telescope: string | null;
  opticalConfig: string | null;
  focalLengthMm: number | null;
  camera: string | null;
  nights: string[];
  totals: PlanTotals;
}

export interface StackingPlan {
  objectId: string;
  nights: string[];
  includeNotKept: boolean;
  /** Asked to treat every light as already calibrated. */
  precalibrated: boolean;
  groups: PlanGroup[];
  /** Nights with raw frames that have no analysis yet; an unmeasured frame counts as kept, so the dialog offers
   *  to measure these before exporting. Nights with none are left out. */
  unmeasuredByNight: Record<string, number>;
  /** Present only when the lights come from several rigs or optical trains: one set each, exported apart. */
  rigs?: PlanRig[];
  /** In a set's own manifest: which set it is. */
  rig?: PlanRig;
  totals: {
    lights: number;
    excluded: number;
    calibrationFrames: number;
    bytes: number;
    errors: number;
    warnings: number;
  };
  /** Only for a request that named its lights: where each one found goes in the export. */
  lightFiles?: PlanLightFile[];
}

/** One light and its place under the export's root folder. */
export interface PlanLightFile {
  name: string;
  night: string;
  /** The filter as the plan names it, for the copy's FILTER card. */
  filter: string | null;
  path: string;
}

/** The plan plus everything the export needs and the client must not see
 *  (absolute paths). */
export interface StackingPlanWithFiles {
  plan: StackingPlan;
  lights: LightInfo[];
  candidates: Map<string, CandidateWithFiles>;
}

function toPlanCalibration(pick: CalPick | null): PlanCalibration | null {
  if (!pick) return null;
  const c = pick.candidate;
  return {
    type: c.type, name: c.name, scope: c.scope, folderName: c.folderName, key: c.key, source: pick.source,
    fileCount: c.fileCount, bytes: c.bytes, exposureSec: c.exposureSec, gain: c.gain, binning: c.binning,
    sensorTempC: c.sensorTempC, filter: c.filter, capturedAt: c.capturedAt, isExpired: c.isExpired,
    ...(c.cameraAngleDeg !== undefined ? { cameraAngleDeg: c.cameraAngleDeg } : {}),
    ...(pick.deltaTempC !== undefined ? { deltaTempC: pick.deltaTempC } : {}),
    ...(pick.deltaDays !== undefined ? { deltaDays: pick.deltaDays } : {}),
  };
}

/** Lights that are stacked together: same night, filter, exposure, gain, binning and camera, and the same offset
 *  and camera angle when the headers say (each needs its own darks, or flats), and the same rig set when there
 *  are several. */
const groupKey = (f: LightInfo) => [
  f.filter ?? '', f.exposureSec ?? '', f.gain ?? '', f.binning ?? '', f.rig?.camera ?? '',
  ...(f.offset !== null ? [`o${f.offset}`] : []),
  ...(f.cameraAngleDeg !== null ? [`${f.cameraAngleDeg}deg`] : []),
  ...(f.rigSet ? [`rig:${f.rigSet}`] : []),
].join('|');

/** The plan group (PlanGroup.id) a light belongs to. */
export const groupIdOf = (light: LightInfo): string => `${light.night}|${groupKey(light)}`;

/** The files behind a calibration the plan picked. */
export const calibrationFiles = (data: Pick<StackingPlanWithFiles, 'candidates'>, pick: PlanCalibration | null): CalibrationFile[] =>
  (pick ? data.candidates.get(candidateId(pick))?.files ?? [] : []);

const median = (xs: number[]) => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return Math.round((s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) * 10) / 10;
};

/** Totals of some groups and their lights. Each calibration bundle is counted once, however many groups share it. */
function planTotals(groups: PlanGroup[], lights: LightInfo[], includeNotKept: boolean): PlanTotals {
  const used = new Map<string, PlanCalibration>();
  for (const g of groups) {
    for (const c of [g.dark, g.flat, g.flatDark, g.bias]) if (c) used.set(candidateId(c), c);
  }
  const included = lights.filter(f => includeNotKept || f.kept);
  return {
    lights: included.length,
    excluded: lights.length - included.length,
    calibrationFrames: [...used.values()].reduce((s, c) => s + c.fileCount, 0),
    bytes: included.reduce((s, f) => s + f.bytes, 0) + [...used.values()].reduce((s, c) => s + c.bytes, 0),
    errors: groups.reduce((s, g) => s + g.issues.filter(i => i.severity === 'error').length, 0),
    warnings: groups.reduce((s, g) => s + g.issues.filter(i => i.severity === 'warning').length, 0),
  };
}

export async function buildStackingPlan(
  objectId: string,
  nights: string[],
  opts: { includeNotKept?: boolean; precalibrated?: boolean; candidates?: CandidateWithFiles[]; lightFiles?: readonly string[] } = {},
): Promise<StackingPlanWithFiles> {
  const includeNotKept = !!opts.includeNotKept;
  const allPrecalibrated = !!opts.precalibrated;
  const sortedNights = [...new Set(nights)].sort();
  const unmeasuredByNight: Record<string, number> = {};
  const normalize = filterNormalizer();
  // Read once by a caller planning many objects (calibrationNeeds.ts): every bundle's header is opened to list them.
  const candidateList = opts.candidates ?? await listCalibrationCandidates(normalize);
  const candidates = new Map(candidateList.map(c => [candidateId(c), c]));
  const byBundle = new Map<string, CandidateWithFiles[]>();
  for (const c of candidateList) {
    // A flat attached before bundles were split by angle is stored under its old key: it reaches every angle's bundle.
    for (const key of c.legacyKey ? [c.key, c.legacyKey] : [c.key]) {
      const id = bundleId(c.scope, c.folderName, key);
      byBundle.set(id, [...(byBundle.get(id) ?? []), c]);
    }
  }
  const fileTelescopes = new Map<string, string>();
  for (const row of getLibraryFilesForObject(objectId)) if (row.telescopeId) fileTelescopes.set(row.relPath, row.telescopeId);

  // Every night's lights first: which rig sets there are is only known once all of them are read.
  let lights: LightInfo[] = [];
  const wantedNames = opts.lightFiles ? new Set(opts.lightFiles) : null;
  const wanted = (f: LightInfo) => !wantedNames || wantedNames.has(f.fileName);
  const lightsByNight = new Map<string, LightInfo[]>();
  for (const night of sortedNights) {
    const { lights: nightFrames, unmeasured } = await nightLights(objectId, night, normalize, fileTelescopes);
    unmeasuredByNight[night] = unmeasured;
    lights.push(...nightFrames);
    lightsByNight.set(night, nightFrames);
  }
  const trainOf = trainResolver(objectId);
  const { ids: setIds, sets } = assignRigSets(lights.map(trainOf));
  // One rig: no set at all, so the groups, the manifest and the ZIP stay as they were.
  const multiRig = sets.size > 1;
  if (multiRig) lights.forEach((f, i) => { f.rigSet = setIds[i]; });
  // Lights are grouped by camera name, so each takes its set's: two spellings of one camera on one night would
  // otherwise be two groups sharing a Siril folder, with their calibration frames in it twice.
  lights.forEach((f, i) => {
    const camera = sets.get(setIds[i])?.train.camera;
    if (f.rig?.camera && camera) f.rig = { ...f.rig, camera };
  });

  const groups: PlanGroup[] = [];
  for (const night of sortedNights) {
    const nightFrames = lightsByNight.get(night) ?? [];
    const dominant = dominantTelescopeForSession(objectId, night);
    const attached = resolveAttachmentsForSession(objectId, night)
      .flatMap(a => byBundle.get(bundleId(a.scope, a.folderName, a.settingsKey)) ?? []);
    // Filters shot that night by the same rig: another rig's filters say nothing about this one's flats.
    const filtersBySet = new Map<string, Set<string>>();
    for (const f of nightFrames) {
      const set = filtersBySet.get(f.rigSet ?? '') ?? new Set<string>();
      set.add(f.filter ?? '');
      filtersBySet.set(f.rigSet ?? '', set);
    }

    const byKey = new Map<string, LightInfo[]>();
    for (const f of nightFrames) {
      const k = groupKey(f);
      const list = byKey.get(k);
      if (list) list.push(f); else byKey.set(k, [f]);
    }
    for (const [k, allFrames] of byKey) {
      // A request that names its lights is still matched on the whole night, so it gets the same calibration.
      const frames = allFrames.filter(wanted);
      if (frames.length === 0) continue;
      const first = frames[0];
      const input: LightGroupInput = {
        night,
        filter: first.filter,
        exposureSec: first.exposureSec,
        gain: first.gain,
        binning: first.binning,
        sensorTempC: median(frames.map(f => f.sensorTempC).filter((t): t is number => t !== null)),
        // The telescope the files were imported for ranks the library's telescope folders, else the night's.
        scope: first.telescopeId ?? dominant,
        rig: first.rig,
        offset: first.offset,
        cameraAngleDeg: first.cameraAngleDeg,
        // The same rig's lights at the angle a meridian flip turns this one into: the night flipped.
        flippedAngleDeg: flippedAngle(first.cameraAngleDeg, nightFrames.filter(f => f.rigSet === first.rigSet).map(f => f.cameraAngleDeg)),
        timeZone: activeSiteTimeZone(),
      };
      const precalibrated = allPrecalibrated || frames.every(f => f.precalibrated);
      const match = precalibrated
        ? { dark: null, flat: null, flatDark: null, bias: null, issues: [] }
        : matchGroup(input, candidateList, attached, filtersBySet.get(first.rigSet ?? '')?.size ?? 0);
      const included = frames.filter(f => includeNotKept || f.kept);
      const { rig, ...settings } = input;
      delete settings.timeZone; // an input to the match, not part of the group the client gets
      delete settings.flippedAngleDeg;
      groups.push({
        id: `${night}|${k}`,
        ...settings,
        camera: rig?.camera ?? null,
        telescope: rig?.telescope ?? null,
        ...(rig?.mount ? { mount: rig.mount } : {}),
        ...(rig?.focalLengthMm ? { focalLengthMm: rig.focalLengthMm } : {}),
        offset: input.offset ?? null,
        cameraAngleDeg: input.cameraAngleDeg ?? null,
        precalibrated,
        frames: frames.length,
        kept: frames.filter(f => f.kept).length,
        bytes: included.reduce((s, f) => s + f.bytes, 0),
        dark: toPlanCalibration(match.dark),
        flat: toPlanCalibration(match.flat),
        flatDark: toPlanCalibration(match.flatDark),
        bias: toPlanCalibration(match.bias),
        issues: match.issues,
        ...(first.rigSet ? { rig: first.rigSet } : {}),
      });
    }
  }

  lights = lights.filter(wanted);

  let rigs: PlanRig[] | undefined;
  if (multiRig) {
    const firstNight = new Map<string, string>();
    lights.forEach(f => { if (f.rigSet && !firstNight.has(f.rigSet)) firstNight.set(f.rigSet, f.night); });
    const labels = rigLabels([...sets.values()]);
    const folders = new Set<string>();
    const setsWithLights = new Set(lights.map(f => f.rigSet));
    rigs = [...sets.values()]
      .filter(s => setsWithLights.has(s.id))
      .map(({ id, train }) => {
        const setLights = lights.filter(f => f.rigSet === id);
        let folder = rigFolder(labels.get(id) ?? null);
        for (let n = 2; folders.has(folder); n++) folder = `${rigFolder(labels.get(id) ?? null)}-${n}`;
        folders.add(folder);
        return {
          id,
          label: labels.get(id) ?? null,
          folder,
          source: train.source,
          telescopeId: train.telescopeId,
          telescope: train.name,
          opticalConfig: train.configName,
          focalLengthMm: train.focalLengthMm,
          camera: train.camera,
          nights: [...new Set(setLights.map(f => f.night))].sort(),
          totals: planTotals(groups.filter(g => g.rig === id), setLights, includeNotKept),
        };
      })
      .sort((a, b) => (firstNight.get(a.id) ?? '').localeCompare(firstNight.get(b.id) ?? '') || (a.label ?? '').localeCompare(b.label ?? ''));
  }
  const rigOrder = new Map((rigs ?? []).map((r, i) => [r.id, i]));
  groups.sort((a, b) => (rigOrder.get(a.rig ?? '') ?? 0) - (rigOrder.get(b.rig ?? '') ?? 0)
    || a.night.localeCompare(b.night) || (a.filter ?? '').localeCompare(b.filter ?? '') || (a.exposureSec ?? 0) - (b.exposureSec ?? 0));

  const totals = planTotals(groups, lights, includeNotKept);
  if (rigs && rigs.length > 1) {
    // Each set carries its own copy of a dark or bias two rigs share, so the ZIP holds the sum of the sets.
    totals.calibrationFrames = rigs.reduce((s, r) => s + r.totals.calibrationFrames, 0);
    totals.bytes = rigs.reduce((s, r) => s + r.totals.bytes, 0);
  }
  const plan: StackingPlan = {
    objectId,
    nights: sortedNights,
    includeNotKept,
    precalibrated: allPrecalibrated,
    groups,
    unmeasuredByNight: Object.fromEntries(Object.entries(unmeasuredByNight).filter(([, n]) => n > 0)),
    ...(rigs && rigs.length > 1 ? { rigs } : {}),
    totals,
  };
  return { plan, lights, candidates };
}

// ─── ZIP layout ─────────────────────────────────────────────────────────────

export type StackingLayout = 'wbpp' | 'siril';

export interface ExportEntry {
  /** Path inside the ZIP. */
  name: string;
  /** File on disk, or inline text content. */
  abs?: string;
  content?: string;
  /** For a FITS frame: FILTER and IMAGETYP as the plan names them, in the copy only (fitsHeaderFix.ts). */
  fits?: FitsHeaderFix;
}

const safe = (s: string) => s.replace(/[^\w.+-]+/g, '_').replace(/^_+|_+$/g, '') || 'unknown';
const fmtExp = (e: number | null) => (e === null ? 'unk' : `${e}s`);

/** Each light's set folder (`RIG_<label>`) by library path, when the plan has several rigs; null with one. The
 *  PixInsight connector downloads file by file and puts each light in its set's folder, as the export does. */
export function rigFolderByPath(data: StackingPlanWithFiles): Map<string, string> | null {
  const rigs = data.plan.rigs;
  if (!rigs || rigs.length < 2) return null;
  const folderOf = new Map(rigs.map(r => [r.id, r.folder]));
  const out = new Map<string, string>();
  for (const light of data.lights) {
    const folder = light.rigSet ? folderOf.get(light.rigSet) : undefined;
    if (folder) out.set(light.relPath, folder);
  }
  return out;
}

/**
 * The same, for a pick that also takes the object's variants (`M31_mosaic`…), as the PixInsight connector's does.
 * A variant's lights are not in the base object's plan, so its sets are worked out with the base's lights in one
 * `assignRigSets`: a light shot through one of the base plan's rigs goes to that rig's folder, beside its
 * calibrations, and a rig only a variant used gets a folder of its own. Null when everything is one rig.
 */
export async function rigFolderByPathWithVariants(
  base: StackingPlanWithFiles,
  objectId: string,
  variantIds: readonly string[],
  nights: string[],
): Promise<Map<string, string> | null> {
  const others = variantIds.filter(id => id !== objectId);
  if (others.length === 0) return rigFolderByPath(base);
  const normalize = filterNormalizer();
  const sortedNights = [...new Set(nights)].sort();
  const baseTrain = trainResolver(objectId);
  const entries: { light: LightInfo; train: LightTrain }[] = base.lights.map(light => ({ light, train: baseTrain(light) }));
  for (const id of others) {
    const fileTelescopes = new Map<string, string>();
    for (const row of getLibraryFilesForObject(id)) if (row.telescopeId) fileTelescopes.set(row.relPath, row.telescopeId);
    const trainOf = trainResolver(id);
    for (const night of sortedNights) {
      const { lights } = await nightLights(id, night, normalize, fileTelescopes);
      for (const light of lights) entries.push({ light, train: trainOf(light) });
    }
  }
  const { ids, sets } = assignRigSets(entries.map(e => e.train));
  if (sets.size < 2) return null;
  // The base plan's folder for a set it has, so lights and calibrations meet; a new one, never a taken name, otherwise.
  const baseFolders = new Map((base.plan.rigs ?? []).map(r => [r.id, r.folder]));
  const labels = rigLabels([...sets.values()]);
  const taken = new Set(baseFolders.values());
  const folderOf = new Map<string, string>();
  for (const set of sets.values()) {
    let folder = baseFolders.get(set.id);
    if (!folder) {
      const plain = rigFolder(labels.get(set.id) ?? null);
      folder = plain;
      for (let n = 2; taken.has(folder); n++) folder = `${plain}-${n}`;
      taken.add(folder);
    }
    folderOf.set(set.id, folder);
  }
  const out = new Map<string, string>();
  entries.forEach((e, i) => out.set(e.light.relPath, folderOf.get(ids[i])!));
  return out;
}

/**
 * WBPP: one tree, `NIGHT_<date>` folders for anything per night (lights,
 * flats, flat darks) and shared darks/bias once, so a multi-night export
 * calibrates each night with its own flats when NIGHT is used as a grouping
 * keyword. WBPP classifies frames by IMAGETYP / FILTER / EXPTIME itself.
 *
 * Siril: one folder per night × filter × exposure with the four folders its
 * preprocessing scripts expect (`lights`, `darks`, `flats`, `biases`). Flat
 * darks go in `biases` when there are any, since that folder is what the
 * scripts calibrate flats with. Shared darks are repeated per folder.
 *
 * Several rigs: each set is that same layout in its own `RIG_<label>` folder,
 * with its own manifest and README, and a dark or bias two rigs share is
 * copied into both, so every set stands on its own. The root keeps a README
 * listing the sets and the whole plan as manifest.json.
 */
export function buildExportEntries(
  data: StackingPlanWithFiles,
  layout: StackingLayout,
  rootName: string,
  opts: { nameTemplate?: string | null } = {},
): ExportEntry[] {
  const { plan, lights, candidates } = data;
  const entries: ExportEntry[] = [];
  const used = new Set<string>();
  const add = (name: string, entry: Omit<ExportEntry, 'name'>) => {
    let unique = name;
    if (used.has(unique)) {
      const ext = path.extname(name);
      const stem = name.slice(0, name.length - ext.length);
      let n = 2;
      while (used.has(`${stem}-${n}${ext}`)) n++;
      unique = `${stem}-${n}${ext}`;
    }
    used.add(unique);
    entries.push({ name: unique, ...entry });
  };
  const root = safe(rootName);

  if (!plan.rigs || plan.rigs.length < 2) {
    addSetEntries(add, root, plan, lights, candidates, layout, opts.nameTemplate);
    return entries;
  }
  for (const rig of plan.rigs) {
    const groups = plan.groups.filter(g => g.rig === rig.id);
    // A set's manifest is a plan of its own: its nights, groups and totals, and which rig it is instead of the list.
    const setPlan: StackingPlan = {
      ...plan,
      rigs: undefined,
      nights: rig.nights,
      groups,
      unmeasuredByNight: Object.fromEntries(Object.entries(plan.unmeasuredByNight).filter(([night]) => rig.nights.includes(night))),
      rig,
      totals: rig.totals,
    };
    addSetEntries(add, `${root}/${rig.folder}`, setPlan, lights.filter(f => f.rigSet === rig.id), candidates, layout, opts.nameTemplate);
  }
  add(`${root}/manifest.json`, { content: `${JSON.stringify(plan, null, 2)}\n` });
  add(`${root}/README.txt`, { content: rigsReadme(plan, layout) });
  return entries;
}

/** Where each of the plan's lights goes, under the export's root folder. */
export function planLightFiles(data: StackingPlanWithFiles, layout: StackingLayout, nameTemplate?: string | null): PlanLightFile[] {
  const byPath = new Map(data.lights.map(f => [f.abs, f]));
  const root = 'root';
  return buildExportEntries(data, layout, root, { nameTemplate }).flatMap(e => {
    const light = e.fits?.frameType === 'light' && e.abs ? byPath.get(e.abs) : undefined;
    return light ? [{ name: light.fileName, night: light.night, filter: light.filter, path: e.name.slice(root.length + 1) }] : [];
  });
}

/** One self-contained set under `base`: its lights, their calibration, not-kept.txt, manifest.json and README.txt. */
function addSetEntries(
  add: (name: string, entry: Omit<ExportEntry, 'name'>) => void,
  root: string,
  plan: StackingPlan,
  lights: LightInfo[],
  candidates: Map<string, CandidateWithFiles>,
  layout: StackingLayout,
  nameTemplate?: string | null,
): void {
  // The name each light gets in the copies: its own, or the user's template (exportNames.ts), numbered within its group.
  const lightName = (g: PlanGroup, f: LightInfo, i: number) => lightExportName(nameTemplate, {
    object: plan.objectId, night: g.night, filter: g.filter, exposureSec: f.exposureSec ?? g.exposureSec,
    gain: f.gain ?? g.gain, binning: f.binning ?? g.binning, sensorTempC: f.sensorTempC ?? g.sensorTempC,
    index: i + 1, fileName: f.fileName,
  });
  const filesOf = (c: PlanCalibration | null) => calibrationFiles({ candidates }, c);
  const calName = (f: CalibrationFile) => f.name.split(/[/\\]/).join('_');
  const lightsByGroup = new Map<string, LightInfo[]>();
  for (const f of lights) {
    if (!plan.includeNotKept && !f.kept) continue;
    const k = groupIdOf(f);
    const list = lightsByGroup.get(k);
    if (list) list.push(f); else lightsByGroup.set(k, [f]);
  }
  if (layout === 'wbpp') {
    const shared = new Set<string>();
    for (const g of plan.groups) {
      const nightDir = `NIGHT_${g.night}`;
      const filterDir = `FILTER_${safe(g.filter ?? 'none')}`;
      (lightsByGroup.get(g.id) ?? []).forEach((f, i) => {
        add(`${root}/Lights/${nightDir}/${filterDir}/${lightName(g, f, i)}`, { abs: f.abs, fits: { frameType: 'light', filter: g.filter } });
      });
      for (const [kind, folder, c] of [['dark', 'Darks', g.dark], ['bias', 'Bias', g.bias]] as const) {
        if (!c) continue;
        const id = `${kind}\u0000${candidateId(c)}`;
        if (shared.has(id)) continue;
        shared.add(id);
        for (const f of filesOf(c)) add(`${root}/${folder}/${safe(c.name)}/${calName(f)}`, { abs: f.path, fits: { frameType: kind } });
      }
      for (const [folder, c, frameType] of [['Flats', g.flat, 'flat'], ['FlatDarks', g.flatDark, 'flatDark']] as const) {
        if (!c) continue;
        const id = `${folder}\u0000${g.night}\u0000${candidateId(c)}`;
        if (shared.has(id)) continue;
        shared.add(id);
        for (const f of filesOf(c)) add(`${root}/${folder}/${nightDir}/${filterDir}/${calName(f)}`, { abs: f.path, fits: { frameType, filter: g.filter } });
      }
    }
  } else {
    const multiExposure = new Map<string, number>();
    for (const g of plan.groups) {
      const k = `${g.night}|${g.filter ?? ''}`;
      multiExposure.set(k, (multiExposure.get(k) ?? 0) + 1);
    }
    for (const g of plan.groups) {
      const dir = [g.night, safe(g.filter ?? 'none'), ...((multiExposure.get(`${g.night}|${g.filter ?? ''}`) ?? 0) > 1 ? [fmtExp(g.exposureSec)] : [])].join('_');
      const base = `${root}/${dir}`;
      (lightsByGroup.get(g.id) ?? []).forEach((f, i) => add(`${base}/lights/${lightName(g, f, i)}`, { abs: f.abs, fits: { frameType: 'light', filter: g.filter } }));
      for (const f of filesOf(g.dark)) add(`${base}/darks/${calName(f)}`, { abs: f.path, fits: { frameType: 'dark' } });
      for (const f of filesOf(g.flat)) add(`${base}/flats/${calName(f)}`, { abs: f.path, fits: { frameType: 'flat', filter: g.filter } });
      for (const f of filesOf(g.flatDark ?? g.bias)) add(`${base}/biases/${calName(f)}`, { abs: f.path, fits: { frameType: g.flatDark ? 'flatDark' : 'bias' } });
    }
  }

  const excluded = lights.filter(f => !plan.includeNotKept && !f.kept);
  if (excluded.length > 0) {
    add(`${root}/not-kept.txt`, { content: `${excluded.map(f => `${f.night}\t${f.fileName}`).join('\n')}\n` });
  }
  add(`${root}/manifest.json`, { content: `${JSON.stringify(plan, null, 2)}\n` });
  add(`${root}/README.txt`, { content: readme(plan, layout) });
}

function readme(plan: StackingPlan, layout: StackingLayout): string {
  const lines: string[] = [];
  lines.push(`${plan.objectId} — stacking export (${layout === 'wbpp' ? 'PixInsight WBPP' : 'Siril'})`);
  if (plan.rig) {
    lines.push(`Rig: ${rigDescription(plan.rig)}`);
    lines.push('Stack this folder on its own: the other RIG_ folders next to it hold another');
    lines.push('rig\'s or optical train\'s lights, with their own calibration.');
  }
  lines.push(`Nights: ${plan.nights.join(', ')}`);
  lines.push(`Lights: ${plan.totals.lights}${plan.totals.excluded ? ` (${plan.totals.excluded} not kept, listed in not-kept.txt)` : ''}`);
  lines.push('');
  for (const g of plan.groups) {
    lines.push(`${g.night} · ${g.filter ?? 'no filter'} · ${fmtExp(g.exposureSec)} · gain ${g.gain ?? '?'} · bin ${g.binning ?? '?'} · ${g.sensorTempC ?? '?'}°C${g.cameraAngleDeg !== null ? ` · ${g.cameraAngleDeg}°` : ''}${g.camera ? ` · ${g.camera}` : ''} — ${plan.includeNotKept ? g.frames : g.kept} lights`);
    if (g.precalibrated) {
      lines.push('  already calibrated: no calibration frames');
      continue;
    }
    for (const [label, c] of [['dark', g.dark], ['flat', g.flat], ['flat dark', g.flatDark], ['bias', g.bias]] as const) {
      lines.push(`  ${label.padEnd(9)} ${c ? `${c.name} (${c.fileCount}${c.source === 'attached' ? ', attached' : ''}${c.deltaDays ? `, ${c.deltaDays} d from the night` : ''})` : '—'}`);
    }
    for (const i of g.issues) lines.push(`  ! ${i.severity}: ${i.code}${i.params ? ` ${JSON.stringify(i.params)}` : ''}`);
  }
  lines.push('');
  if (layout === 'wbpp') {
    lines.push('PixInsight: open WeightedBatchPreprocessing, "+ Directory" on this folder.');
    lines.push('WBPP sorts frames by IMAGETYP, FILTER and EXPTIME from the headers.');
    if (plan.nights.length > 1) {
      lines.push('Several nights: lights and flats sit in NIGHT_<date> folders. Add NIGHT as a');
      lines.push('grouping keyword (pre-processing) so each night is calibrated with its own flats.');
    }
  } else {
    lines.push('Siril: each folder holds lights/ darks/ flats/ biases/ as the preprocessing');
    lines.push('scripts expect. Set it as the working directory and run the script for your');
    lines.push('camera (e.g. OSC_Preprocessing). biases/ holds flat darks when there are any.');
  }
  lines.push('');
  return lines.join('\n');
}

/** A set's label, with what it was told apart by when the label leaves it out. */
function rigDescription(rig: PlanRig): string {
  const facts = [
    rig.camera && !(rig.label ?? '').includes(rig.camera) ? rig.camera : null,
    rig.source === 'header' ? 'from the FITS headers' : null,
  ].filter(Boolean);
  return `${rig.label ?? 'unknown rig'}${facts.length ? ` (${facts.join(', ')})` : ''}`;
}

/** The root README of an export with several rigs: which set is which, and that they are stacked apart. */
function rigsReadme(plan: StackingPlan, layout: StackingLayout): string {
  const lines: string[] = [];
  lines.push(`${plan.objectId} — stacking export (${layout === 'wbpp' ? 'PixInsight WBPP' : 'Siril'})`);
  lines.push(`Nights: ${plan.nights.join(', ')}`);
  lines.push(`Lights: ${plan.totals.lights}${plan.totals.excluded ? ` (${plan.totals.excluded} not kept)` : ''}`);
  lines.push('');
  lines.push(`These lights were shot with ${plan.rigs?.length ?? 0} rigs or optical trains. Each has its own folder`);
  lines.push('with its lights, the calibration matched to them, a manifest and a README.');
  lines.push('Stack each folder on its own, then register and combine the results if you');
  lines.push('want one image: a different focal length or camera does not stack frame by frame.');
  lines.push('');
  for (const rig of plan.rigs ?? []) {
    lines.push(`${rig.folder}/  ${rigDescription(rig)}`);
    lines.push(`  ${rig.nights.join(', ')} — ${rig.totals.lights} lights, ${rig.totals.calibrationFrames} calibration frames${rig.totals.errors ? `, ${rig.totals.errors} problems` : ''}`);
  }
  lines.push('');
  if (layout === 'wbpp') {
    lines.push('PixInsight: open WeightedBatchPreprocessing and "+ Directory" on one RIG_ folder.');
    lines.push('Loading the whole export at once, add RIG as a grouping keyword (pre- and');
    lines.push('post-processing) so WBPP keeps the rigs apart.');
  }
  lines.push('');
  return lines.join('\n');
}

/** ZIP base name, e.g. `NGC6888_2026-09-05_wbpp` or `NGC6888_3-nights_siril`. */
export function exportFileName(objectId: string, nights: string[], layout: StackingLayout): string {
  const span = nights.length === 1 ? nights[0] : `${nights.length}-nights`;
  return `${safe(objectId)}_${span}_${layout}`;
}