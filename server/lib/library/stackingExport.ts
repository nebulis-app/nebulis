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
 * Nothing is copied on disk: the plan carries absolute paths and the route
 * streams them into a ZIP.
 */
import fs from 'fs';
import path from 'path';
import { parseFitsHeader } from '../fitsParser.js';
import { parseFilename } from '../telescopeFiles.js';
import {
  angleGroups,
  matchGroup,
  type CalCandidate,
  type CalPick,
  type CalType,
  type LightGroupInput,
  type MatchIssue,
  type RigInfo,
} from '../stackingMatch.js';
import { listCalibrationLibrary, calibrationBundleName, resolveFrameType, type CalibrationFile } from './calibrationScan.js';
import { resolveAttachmentsForSession } from './calibrationAttachments.js';
import { buildSessionReport } from '../frameAnalysis/service.js';
import { resolveLibraryFile } from './fileResolver.js';
import { dominantTelescopeForSession } from './libraryFiles.js';
import { getFilterAliasMap, normalizeFilterName } from './integration.js';
import { indexedFileStats } from './libraryIndex.js';
import { headerValuesOf, type HeaderValues } from './fitsHeaderCache.js';

/** Canonical filter name (built-in and user aliases, as in the integration
 *  breakdown), so a light shot through "H" finds flats labeled "Ha" when the
 *  user aliased them. Null for no filter. */
type FilterNormalizer = (raw: string | null | undefined) => string | null;
function filterNormalizer(): FilterNormalizer {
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

/** Camera angle on a rotator: ROTATOR in the header (a ZWO CAA on an ASIAIR,
 *  NINA), else the ASIAIR name's `_<angle>deg` token. Null without a rotator. */
export function cameraAngleOf(values: HeaderValues, fileName: string): number | null {
  // Kept to a tenth of a degree: the ASIAIR stores ROTATOR as a float (16. comes back as 15.8000001907349), and the
  // angle is shown in the export dialog and written into flat folder names.
  const tenth = (v: number) => Math.round(v * 10) / 10;
  const fromHeader = num(values['ROTATOR']);
  if (fromHeader !== null) return tenth(fromHeader);
  const m = /_(-?\d+(?:[._]\d+)?)deg(?:_|\.)/i.exec(fileName);
  return m ? tenth(Number.parseFloat(m[1].replace('_', '.'))) : null;
}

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
  const headerFilter = values['FILTER'] === undefined ? '' : String(values['FILTER']).trim();
  const exposure = num(values['EXPTIME'] ?? values['EXPOSURE']) ?? exposureFromName();
  return {
    filter: headerFilter || parseFilename(fileName).filter || null,
    exposureSec: exposure !== null && exposure > 0 ? exposure : null,
    gain: num(values['GAIN']) ?? fromName(/_gain(\d+)/i),
    binning: num(values['XBINNING']) ?? fromName(/_Bin(\d+)/i),
    sensorTempC: num(values['CCD-TEMP'] ?? values['TEMPERAT']) ?? fromName(/_(-?\d+(?:[._]\d+)?)C(?:_|\.)/),
  };
}

/**
 * A night's raw lights with their settings and whether each is kept. Which frames exist and who is kept come from
 * Frame Analysis (`buildSessionReport`): the user's keep / reject wins, otherwise a frame is kept unless it was
 * graded bad, and a frame that has not been measured is kept. `unmeasured` says how many have no grade yet, so the
 * dialog can offer to measure them before exporting.
 */
async function nightLights(objectId: string, night: string, normalize: FilterNormalizer): Promise<{ lights: LightInfo[]; unmeasured: number }> {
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
}

/** One candidate: a Calibration Library bundle, or for flats one filter's
 *  and one camera angle's share of it (see listCalibrationCandidates). */
type CandidateRef = { scope: string | null; folderName: string; key: string; filter: string | null; cameraAngleDeg?: number | null };
const candidateId = (c: CandidateRef) => `${c.scope ?? ''}\u0000${c.folderName}\u0000${c.key}\u0000${c.filter ?? ''}`
  + (c.cameraAngleDeg === undefined || c.cameraAngleDeg === null ? '' : `\u0000${c.cameraAngleDeg}`);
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
        name: calibrationBundleName(group, set),
        exposureSec: set.exposureSec,
        gain: set.gain,
        binning: set.binning,
        sensorTempC: set.sensorTempC,
        capturedAt: set.capturedAt,
        isExpired: set.isExpired,
      };
      const byFilter = new Map<string, CalibrationFile[]>();
      for (const f of set.files) {
        const k = type === 'flat' ? normalize(f.info?.filterLabel) ?? '' : '';
        const list = byFilter.get(k);
        if (list) list.push(f); else byFilter.set(k, [f]);
      }
      const split = byFilter.size > 1;
      for (const [filter, filterFiles] of byFilter) {
        const byAngle = new Map<number | null, CalibrationFile[]>();
        const angles = type === 'flat' ? angleGroups(filterFiles.map(f => f.info?.cameraAngleDeg ?? null)) : filterFiles.map(() => null);
        filterFiles.forEach((f, i) => {
          const list = byAngle.get(angles[i]);
          if (list) list.push(f); else byAngle.set(angles[i], [f]);
        });
        const splitAngle = byAngle.size > 1;
        for (const [nameAngle, files] of byAngle) {
          const header = await bundleHeader(files);
          const name = split && filter ? `${base.name}_${filter}` : base.name;
          out.push({
            ...base,
            rig: rigFromHeader(header.values),
            offset: offsetFromHeader(header.values),
            ...(type === 'flat' ? { cameraAngleDeg: nameAngle ?? cameraAngleOf(header.values, header.name) } : {}),
            name: splitAngle && nameAngle !== null ? `${name}_${nameAngle}deg` : name,
            filter: filter || null,
            fileCount: files.length,
            bytes: sumBytes(files),
            files,
          });
        }
      }
    }
  }
  return out;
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
  totals: {
    lights: number;
    excluded: number;
    calibrationFrames: number;
    bytes: number;
    errors: number;
    warnings: number;
  };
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
 *  and camera angle when the headers say (each needs its own darks, or flats). */
const groupKey = (f: LightInfo) => [
  f.filter ?? '', f.exposureSec ?? '', f.gain ?? '', f.binning ?? '', f.rig?.camera ?? '',
  ...(f.offset !== null ? [`o${f.offset}`] : []),
  ...(f.cameraAngleDeg !== null ? [`${f.cameraAngleDeg}deg`] : []),
].join('|');

const median = (xs: number[]) => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return Math.round((s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) * 10) / 10;
};

export async function buildStackingPlan(
  objectId: string,
  nights: string[],
  opts: { includeNotKept?: boolean; precalibrated?: boolean } = {},
): Promise<StackingPlanWithFiles> {
  const includeNotKept = !!opts.includeNotKept;
  const allPrecalibrated = !!opts.precalibrated;
  const sortedNights = [...new Set(nights)].sort();
  const unmeasuredByNight: Record<string, number> = {};
  const normalize = filterNormalizer();
  const candidateList = await listCalibrationCandidates(normalize);
  const candidates = new Map(candidateList.map(c => [candidateId(c), c]));
  const byBundle = new Map<string, CandidateWithFiles[]>();
  for (const c of candidateList) {
    const id = bundleId(c.scope, c.folderName, c.key);
    byBundle.set(id, [...(byBundle.get(id) ?? []), c]);
  }

  const lights: LightInfo[] = [];
  const groups: PlanGroup[] = [];
  for (const night of sortedNights) {
    const { lights: nightFrames, unmeasured } = await nightLights(objectId, night, normalize);
    unmeasuredByNight[night] = unmeasured;
    lights.push(...nightFrames);
    const scope = dominantTelescopeForSession(objectId, night);
    const attached = resolveAttachmentsForSession(objectId, night)
      .flatMap(a => byBundle.get(bundleId(a.scope, a.folderName, a.settingsKey)) ?? []);
    const nightFilterCount = new Set(nightFrames.map(f => f.filter ?? '')).size;

    const byKey = new Map<string, LightInfo[]>();
    for (const f of nightFrames) {
      const k = groupKey(f);
      const list = byKey.get(k);
      if (list) list.push(f); else byKey.set(k, [f]);
    }
    for (const [k, frames] of byKey) {
      const first = frames[0];
      const input: LightGroupInput = {
        night,
        filter: first.filter,
        exposureSec: first.exposureSec,
        gain: first.gain,
        binning: first.binning,
        sensorTempC: median(frames.map(f => f.sensorTempC).filter((t): t is number => t !== null)),
        scope,
        rig: first.rig,
        offset: first.offset,
        cameraAngleDeg: first.cameraAngleDeg,
      };
      const precalibrated = allPrecalibrated || frames.every(f => f.precalibrated);
      const match = precalibrated
        ? { dark: null, flat: null, flatDark: null, bias: null, issues: [] }
        : matchGroup(input, candidateList, attached, nightFilterCount);
      const included = frames.filter(f => includeNotKept || f.kept);
      const { rig, ...settings } = input;
      groups.push({
        id: `${night}|${k}`,
        ...settings,
        camera: rig?.camera ?? null,
        telescope: rig?.telescope ?? null,
        ...(rig?.mount ? { mount: rig.mount } : {}),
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
      });
    }
  }
  groups.sort((a, b) => a.night.localeCompare(b.night) || (a.filter ?? '').localeCompare(b.filter ?? '') || (a.exposureSec ?? 0) - (b.exposureSec ?? 0));

  // Each bundle counted once, however many groups share it.
  const used = new Map<string, PlanCalibration>();
  for (const g of groups) {
    for (const c of [g.dark, g.flat, g.flatDark, g.bias]) if (c) used.set(candidateId(c), c);
  }
  const included = lights.filter(f => includeNotKept || f.kept);
  const calibrationFrames = [...used.values()].reduce((s, c) => s + c.fileCount, 0);
  const plan: StackingPlan = {
    objectId,
    nights: sortedNights,
    includeNotKept,
    precalibrated: allPrecalibrated,
    groups,
    unmeasuredByNight: Object.fromEntries(Object.entries(unmeasuredByNight).filter(([, n]) => n > 0)),
    totals: {
      lights: included.length,
      excluded: lights.length - included.length,
      calibrationFrames,
      bytes: included.reduce((s, f) => s + f.bytes, 0) + [...used.values()].reduce((s, c) => s + c.bytes, 0),
      errors: groups.reduce((s, g) => s + g.issues.filter(i => i.severity === 'error').length, 0),
      warnings: groups.reduce((s, g) => s + g.issues.filter(i => i.severity === 'warning').length, 0),
    },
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
}

const safe = (s: string) => s.replace(/[^\w.+-]+/g, '_').replace(/^_+|_+$/g, '') || 'unknown';
const fmtExp = (e: number | null) => (e === null ? 'unk' : `${e}s`);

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
 */
export function buildExportEntries(
  data: StackingPlanWithFiles,
  layout: StackingLayout,
  rootName: string,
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
  const filesOf = (c: PlanCalibration | null) =>
    c ? candidates.get(candidateId(c))?.files ?? [] : [];
  const calName = (f: CalibrationFile) => f.name.split(/[/\\]/).join('_');
  const root = safe(rootName);
  const lightsByGroup = new Map<string, LightInfo[]>();
  for (const f of lights) {
    if (!plan.includeNotKept && !f.kept) continue;
    const k = `${f.night}|${groupKey(f)}`;
    const list = lightsByGroup.get(k);
    if (list) list.push(f); else lightsByGroup.set(k, [f]);
  }

  if (layout === 'wbpp') {
    const shared = new Set<string>();
    for (const g of plan.groups) {
      const nightDir = `NIGHT_${g.night}`;
      const filterDir = `FILTER_${safe(g.filter ?? 'none')}`;
      for (const f of lightsByGroup.get(g.id) ?? []) {
        add(`${root}/Lights/${nightDir}/${filterDir}/${f.fileName}`, { abs: f.abs });
      }
      for (const [kind, folder, c] of [['dark', 'Darks', g.dark], ['bias', 'Bias', g.bias]] as const) {
        if (!c) continue;
        const id = `${kind}\u0000${candidateId(c)}`;
        if (shared.has(id)) continue;
        shared.add(id);
        for (const f of filesOf(c)) add(`${root}/${folder}/${safe(c.name)}/${calName(f)}`, { abs: f.path });
      }
      for (const [folder, c] of [['Flats', g.flat], ['FlatDarks', g.flatDark]] as const) {
        if (!c) continue;
        const id = `${folder}\u0000${g.night}\u0000${candidateId(c)}`;
        if (shared.has(id)) continue;
        shared.add(id);
        for (const f of filesOf(c)) add(`${root}/${folder}/${nightDir}/${filterDir}/${calName(f)}`, { abs: f.path });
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
      for (const f of lightsByGroup.get(g.id) ?? []) add(`${base}/lights/${f.fileName}`, { abs: f.abs });
      for (const f of filesOf(g.dark)) add(`${base}/darks/${calName(f)}`, { abs: f.path });
      for (const f of filesOf(g.flat)) add(`${base}/flats/${calName(f)}`, { abs: f.path });
      for (const f of filesOf(g.flatDark ?? g.bias)) add(`${base}/biases/${calName(f)}`, { abs: f.path });
    }
  }

  const excluded = lights.filter(f => !plan.includeNotKept && !f.kept);
  if (excluded.length > 0) {
    add(`${root}/not-kept.txt`, { content: `${excluded.map(f => `${f.night}\t${f.fileName}`).join('\n')}\n` });
  }
  add(`${root}/manifest.json`, { content: `${JSON.stringify(plan, null, 2)}\n` });
  add(`${root}/README.txt`, { content: readme(plan, layout) });
  return entries;
}

function readme(plan: StackingPlan, layout: StackingLayout): string {
  const lines: string[] = [];
  lines.push(`${plan.objectId} — stacking export (${layout === 'wbpp' ? 'PixInsight WBPP' : 'Siril'})`);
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

/** ZIP base name, e.g. `NGC6888_2026-09-05_wbpp` or `NGC6888_3-nights_siril`. */
export function exportFileName(objectId: string, nights: string[], layout: StackingLayout): string {
  const span = nights.length === 1 ? nights[0] : `${nights.length}-nights`;
  return `${safe(objectId)}_${span}_${layout}`;
}