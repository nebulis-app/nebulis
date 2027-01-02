/**
 * Sub-frame analysis for a library night: measure each raw FITS frame once (cached in `frameMetrics`), then rank
 * the frames of the night against each other. The measuring is in `measure.ts`, the judging in `ranking.ts`.
 */
import fs from 'fs';
import db from '../db.js';
import { resolveLibraryFile } from '../library/fileResolver.js';
import { getLocalFiles } from '../library/observations.js';
import { indexedFileStats } from '../library/libraryIndex.js';
import { isRecord } from '../typeGuards.js';
import { getCatalogEntry } from '../catalogLookup.js';
import { parseDecToDegs, parseRaToDegs } from '../fitsWcs.js';
import { getLibraryObjectNames } from '../library/objects.js';
import { getLibraryFileRow, getLibraryFilesForObject, sessionDateForRow } from '../library/libraryFiles.js';
import { opticalConfigsByProfile, resolveFrameOptics, sessionTrainKey, type FrameOpticsHint } from '../library/sessionOptics.js';
import { isTelescopeRejectedFrame, normalizeCatalogId, parseFilename } from '../telescopeFiles.js';
import { FRAME_METRICS_VERSION, FrameDecodeError, type FrameMetrics, type FrameOptics, type FrameSky, type TargetSpec } from './measure.js';
import { coerceMetrics } from './metricsRecord.js';
import { bumpFrameAnalysisCache, forgetFrameRows, frameAnalysisGeneration } from './cache.js';
import { borrowedWcsFor, type PointingSolver } from './pointingWcs.js';
import { getSolverStatus, solve } from '../annotate/astap.js';
import { darkLevelFor } from './darkLevel.js';
import { magnitudesBrighter, median as medianOf, skyFromDark } from './skyBackground.js';
import { log } from '../logger.js';
import { measureOffThread } from './measureOffThread.js';
import { isUngradedObject } from '../ungradedObjects.js';
import { cameraAngleFromName, cameraAngleOf } from '../cameraAngle.js';
import { savedHeaderValues } from '../library/fitsHeaderCache.js';
import { getFilterAliasMap, normalizeFilterName } from '../library/integration.js';
import { rankNight, isFrameKept, type FrameReference, type FrameVerdict, type NightFrame } from './ranking.js';
import { framePanel } from '../mosaicPanel.js';

export class FrameFileError extends Error {
  constructor(readonly code: 'FORBIDDEN' | 'NOT_FOUND' | 'UNREADABLE', message: string) {
    super(message);
  }
}

// ─── Stored measurements ──────────────────────────────────────────────────

function readStored(relPath: string, size: number, mtimeMs: number): FrameMetrics | null {
  return storedMetricsOf(db.prepare('SELECT size, mtimeMs, version, metricsJson FROM frameMetrics WHERE relPath = ?').get(relPath), size, mtimeMs);
}

/** Every stored row for these paths in one read, keyed by relPath, for a caller that checks a whole night. */
function readStoredRows(relPaths: readonly string[]): Map<string, unknown> {
  const out = new Map<string, unknown>();
  const CHUNK = 500;
  for (let i = 0; i < relPaths.length; i += CHUNK) {
    const chunk = relPaths.slice(i, i + CHUNK);
    const rows = db.prepare(
      `SELECT relPath, size, mtimeMs, version, metricsJson FROM frameMetrics WHERE relPath IN (${chunk.map(() => '?').join(',')})`,
    ).all(...chunk);
    for (const row of rows) if (isRecord(row) && typeof row.relPath === 'string') out.set(row.relPath, row);
  }
  return out;
}

/** A stored row's measurement, if it was taken of this exact file (size and whole-millisecond time) by this analyzer. */
function storedMetricsOf(row: unknown, size: number, mtimeMs: number): FrameMetrics | null {
  if (!isRecord(row)) return null;
  if (row.size !== size || row.mtimeMs !== mtimeMs || row.version !== FRAME_METRICS_VERSION) return null;
  if (typeof row.metricsJson !== 'string') return null;
  let parsed: unknown;
  try { parsed = JSON.parse(row.metricsJson); } catch { return null; }
  return coerceMetrics(parsed);
}

function writeStored(relPath: string, size: number, mtimeMs: number, metrics: FrameMetrics): void {
  db.prepare(`
    INSERT INTO frameMetrics (relPath, size, mtimeMs, version, metricsJson, measuredAt)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(relPath) DO UPDATE SET size = excluded.size, mtimeMs = excluded.mtimeMs,
      version = excluded.version, metricsJson = excluded.metricsJson, measuredAt = excluded.measuredAt
  `).run(relPath, size, Math.round(mtimeMs), FRAME_METRICS_VERSION, JSON.stringify(metrics), new Date().toISOString());
  // A file back at a deleted frame's path is a frame of its own now: the deleted one's kept measurement goes.
  db.prepare('DELETE FROM frameMetricsDeleted WHERE relPath = ?').run(relPath);
  // A frame the worker just measured must show up on the next read, not in ten seconds.
  bumpFrameAnalysisCache();
}

/** Adds the sky to a stored measurement. `measuredAt` stays: nothing was measured, and the poor-night alert goes by it. */
function addStoredSky(relPath: string, metrics: FrameMetrics): void {
  db.prepare('UPDATE frameMetrics SET metricsJson = ? WHERE relPath = ?').run(JSON.stringify(metrics), relPath);
  bumpFrameAnalysisCache();
}

// ─── Measuring ────────────────────────────────────────────────────────────

function statLibraryFile(relPath: string): { abs: string; size: number; mtimeMs: number } {
  const resolved = resolveLibraryFile(relPath);
  if (!resolved) throw new FrameFileError('FORBIDDEN', 'Invalid file path');
  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolved.abs);
  } catch {
    throw new FrameFileError('NOT_FOUND', 'File not found');
  }
  if (!stat.isFile()) throw new FrameFileError('NOT_FOUND', 'File not found');
  return { abs: resolved.abs, size: stat.size, mtimeMs: Math.round(stat.mtimeMs) };
}

/** `statLibraryFile` for background passes: the disk is asked without holding the server. */
async function statLibraryFileAsync(relPath: string): Promise<{ abs: string; size: number; mtimeMs: number }> {
  const resolved = resolveLibraryFile(relPath);
  if (!resolved) throw new FrameFileError('FORBIDDEN', 'Invalid file path');
  const stat = await fs.promises.stat(resolved.abs).catch(() => null);
  if (!stat?.isFile()) throw new FrameFileError('NOT_FOUND', 'File not found');
  return { abs: resolved.abs, size: stat.size, mtimeMs: Math.round(stat.mtimeMs) };
}

/**
 * The optics one frame was shot through, from the optical configuration of its own telescope (else its night's), as
 * `resolveFrameOptics` picks it. Null when no configuration applies.
 */
export function opticsForFile(relPath: string): FrameOptics | null {
  const row = getLibraryFileRow(relPath);
  const date = row ? sessionDateForRow(row) : null;
  if (!row || !date) return null;
  const configs = opticalConfigsByProfile();
  const resolved = resolveFrameOptics(row.objectId, date, { telescopeId: row.telescopeId }, configs);
  const config = resolved && configs.get(resolved.telescopeId)?.find(c => c.id === resolved.optics.configId);
  if (!config || !(config.focalLengthMm > 0)) return null;
  return { focalMm: config.focalLengthMm, pixelUm: config.pixelSizeUm && config.pixelSizeUm > 0 ? config.pixelSizeUm : null };
}

/**
 * Where the object a library file belongs to sits on the sky, from the catalog: the object is the one whose folder
 * holds the file. Null for an object the catalog does not place or size (a comet, a custom name), which then gets
 * no target measurement.
 */
export function targetForFile(relPath: string): TargetSpec | null {
  const norm = relPath.replace(/\\/g, '/');
  let best: { objectId: string; folderName: string } | null = null;
  for (const o of getLibraryObjectNames()) {
    const folder = o.folderName.replace(/\\/g, '/').replace(/\/+$/, '');
    if (folder && norm.startsWith(`${folder}/`) && (!best || folder.length > best.folderName.length)) best = { objectId: o.objectId, folderName: folder };
  }
  if (!best) return null;
  const entry = getCatalogEntry(normalizeCatalogId(best.objectId)) ?? getCatalogEntry(best.objectId);
  if (!entry?.ra || !entry.dec || !entry.majorAxisArcmin || !(entry.majorAxisArcmin > 0)) return null;
  const ra = parseRaToDegs(entry.ra, { decimalIsHours: true });
  const dec = parseDecToDegs(entry.dec);
  if (!Number.isFinite(ra) || !Number.isFinite(dec) || (ra === 0 && dec === 0)) return null;
  return { ra, dec, radiusArcmin: entry.majorAxisArcmin / 2 };
}

/** The absolute sky background of a just-measured frame, from a matching dark. Null when it cannot be had. */
async function skyFor(metrics: FrameMetrics, abs: string, relPath: string) {
  if (!metrics.sensor?.exposureSec) return null;
  try {
    const dark = await darkLevelFor(abs, relPath.split('/').pop() ?? relPath);
    return dark ? skyFromDark(metrics, dark.level, dark.bundle) : null;
  } catch (err) {
    log.warn({ err, relPath }, '[frame-analysis] sky background not worked out');
    return null;
  }
}

/** A frame that had no matching dark is looked at again after this long, matching how often the darks are rescanned. */
const SKY_RETRY_MS = 10 * 60_000;
const skyTriedAt = new Map<string, number>();
let skyFill: Promise<void> = Promise.resolve();

/**
 * Gives stored measurements the sky value they could not have when they were taken: darks are often added to the
 * Calibration Library after the lights were measured. Nothing is measured again. Runs one pass at a time.
 */
export function fillMissingSky(paths: readonly string[]): Promise<void> {
  const now = Date.now();
  const due = paths.filter(p => now - (skyTriedAt.get(p) ?? 0) >= SKY_RETRY_MS);
  if (due.length === 0) return skyFill;
  for (const p of due) skyTriedAt.set(p, now);
  skyFill = skyFill.then(async () => {
    // Hundreds of frames on a network share: every disk read here has to be async, or one pass holds the whole server.
    for (const relPath of due) {
      try {
        const file = await statLibraryFileAsync(relPath);
        const stored = readStored(relPath, file.size, file.mtimeMs);
        if (!stored || stored.sky) continue;
        const sky = await skyFor(stored, file.abs, relPath);
        if (!sky) continue;
        // Read again: the frame can have been measured anew while the dark was being read.
        const latest = readStored(relPath, file.size, file.mtimeMs);
        if (latest && !latest.sky) addStoredSky(relPath, { ...latest, sky });
      } catch (err) {
        log.warn({ err, relPath }, '[frame-analysis] sky background not filled in');
      }
    }
  });
  return skyFill;
}


/** ASTAP, when it is installed, to solve one frame of a field nothing else can place (see pointingWcs.ts). */
function astapSolver(): PointingSolver | null {
  if (!getSolverStatus().ready) return null;
  return async (abs, p) => {
    const longSideDeg = p.scale !== null ? (p.scale * Math.max(p.width, p.height)) / 3600 : undefined;
    const wcs = await solve({ kind: 'fits', abs, width: p.width, height: p.height }, { raDeg: p.ra, decDeg: p.dec, longSideDeg });
    return { crval1: wcs.crval1, crval2: wcs.crval2, crpix1: wcs.crpix1, crpix2: wcs.crpix2, cd: [wcs.cd.cd11, wcs.cd.cd12, wcs.cd.cd21, wcs.cd.cd22] };
  };
}
/**
 * The measurement of one library file, from the store when the file is unchanged, otherwise read and stored.
 * The reading and the star search run on a worker thread; this thread only touches the database.
 */
export async function measureLibraryFile(
  relPath: string,
  force = false,
  /** `solve` lets ASTAP run. Only for frames someone asked for: the background passes after an import never solve. */
  { solve: maySolve = false }: { solve?: boolean } = {},
): Promise<{ metrics: FrameMetrics; cached: boolean }> {
  const file = statLibraryFile(relPath);
  if (!force) {
    const hit = readStored(relPath, file.size, file.mtimeMs);
    if (hit) return { metrics: hit, cached: true };
  }
  let metrics: FrameMetrics;
  try {
    let target: TargetSpec | null = null;
    try { target = targetForFile(relPath); } catch { /* no catalog place: measured without a target */ }
    // A frame with no plate solution of its own borrows one from its night's frames of the same field, so the object
    // can be found off-center (pointingWcs.ts).
    let borrowed = null;
    try {
      borrowed = target ? await borrowedWcsFor(file.abs, target, maySolve ? astapSolver() : null) : null;
    } catch (err) {
      log.warn({ err, relPath }, '[frame-analysis] no plate solution borrowed');
    }
    let optics: FrameOptics | null = null;
    try {
      optics = opticsForFile(relPath);
    } catch (err) {
      log.warn({ err, relPath }, '[frame-analysis] optical configuration not read');
    }
    metrics = await measureOffThread(file.abs, target, borrowed, optics);
    metrics = { ...metrics, sky: await skyFor(metrics, file.abs, relPath) };
  } catch (err) {
    if (err instanceof FrameDecodeError) throw new FrameFileError('UNREADABLE', err.message);
    throw err;
  }
  writeStored(relPath, file.size, file.mtimeMs, metrics);
  return { metrics, cached: false };
}

// ─── Keep / reject overrides ──────────────────────────────────────────────

export type FrameReview = 'keep' | 'reject';

/**
 * The night's decisions in one query, not one per frame. A night is a few hundred frames, and the
 * object page opens every night at once.
 */
function readReviews(paths: string[]): Map<string, FrameReview> {
  const out = new Map<string, FrameReview>();
  if (paths.length === 0) return out;
  // SQLite's bound-variable limit is 999, and a night can be larger than that.
  const CHUNK = 500;
  const stmt = db.prepare('SELECT relPath, keep FROM frameReview WHERE relPath IN (SELECT value FROM json_each(?))');
  for (let i = 0; i < paths.length; i += CHUNK) {
    const chunk = paths.slice(i, i + CHUNK);
    for (const row of stmt.all(JSON.stringify(chunk))) {
      if (!isRecord(row) || typeof row.relPath !== 'string' || typeof row.keep !== 'number') continue;
      out.set(row.relPath, row.keep === 1 ? 'keep' : 'reject');
    }
  }
  return out;
}

/** One decision: `keep`, `reject`, or `null` to follow the grade again. */
export interface FrameReviewEntry {
  path: string;
  review: FrameReview | null;
}

/**
 * Records a set of decisions in one transaction.
 *
 * Every path is checked first, so a path that is not in the library fails on its own and the rest
 * still save: the person marked a selection and one bad row must not throw the others away. What is
 * written is written all at once, so a failure part way through leaves no half-applied batch.
 */
export function setFrameReviews(entries: FrameReviewEntry[]): { updated: string[]; failures: Array<{ path: string; message: string }> } {
  // A selection cannot repeat a path, but a caller can: last entry wins, and the path is reported once.
  const byPath = new Map<string, FrameReviewEntry>();
  for (const entry of entries) byPath.set(entry.path, entry);
  const valid: FrameReviewEntry[] = [];
  const failures: Array<{ path: string; message: string }> = [];
  for (const entry of byPath.values()) {
    try {
      statLibraryFile(entry.path);
      valid.push(entry);
    } catch (err) {
      failures.push({ path: entry.path, message: err instanceof Error ? err.message : 'Failed to save review' });
    }
  }
  if (valid.length > 0) {
    const upsert = db.prepare(`
      INSERT INTO frameReview (relPath, keep, decidedAt) VALUES (?, ?, ?)
      ON CONFLICT(relPath) DO UPDATE SET keep = excluded.keep, decidedAt = excluded.decidedAt
    `);
    const clear = db.prepare('DELETE FROM frameReview WHERE relPath = ?');
    const at = new Date().toISOString();
    db.transaction(() => {
      for (const entry of valid) {
        if (entry.review === null) clear.run(entry.path);
        else upsert.run(entry.path, entry.review === 'keep' ? 1 : 0, at);
      }
    })();
  }
  return { updated: valid.map(e => e.path), failures };
}

/**
 * Drops what was stored about a frame that no longer exists. Without this, deleting a sub-frame left
 * its measurement and its decision behind, keyed by a path nothing could ever name again.
 */
export function forgetFrameAnalysis(relPath: string): void {
  forgetFrameRows(relPath);
}

/** Records the user's call on a frame, or clears it (`null`) so the frame follows its grade again. */
export function setFrameReview(relPath: string, review: FrameReview | null): void {
  statLibraryFile(relPath); // same path checks as measuring: inside the library, a real file
  if (review === null) {
    db.prepare('DELETE FROM frameReview WHERE relPath = ?').run(relPath);
    return;
  }
  db.prepare(`
    INSERT INTO frameReview (relPath, keep, decidedAt) VALUES (?, ?, ?)
    ON CONFLICT(relPath) DO UPDATE SET keep = excluded.keep, decidedAt = excluded.decidedAt
  `).run(relPath, review === 'keep' ? 1 : 0, new Date().toISOString());
}

// ─── A night's report ─────────────────────────────────────────────────────

type SessionFileRecord = ReturnType<typeof getLocalFiles>[number];

export interface FrameAnalysisRow {
  path: string;
  name: string;
  timestamp: string | null;
  /** Server-rendered preview and the raw download, for the list's thumbnail. */
  thumbUrl: string | null;
  downloadUrl: string;
  /** The library's own record of the file, so a viewer can open it without a second lookup. */
  file: SessionFileRecord;
  /** Null until the frame has been measured. */
  metrics: FrameMetrics | null;
  verdict: FrameVerdict | null;
  /** The set the frame was judged in: frames sharing it were compared with each other. Null until measured. */
  comparisonSet: string | null;
  /** The mosaic panel the frame was shot for (`1-2`), null outside a mosaic. */
  panel: string | null;
  /** The user's own call, or null to follow the grade. */
  review: FrameReview | null;
  /** The telescope would not stack this frame, and named it so. Out of a stack unless the user keeps it. */
  telescopeRejected: boolean;
  /** Whether the frame belongs in a stack: the review if there is one, else neither refused by the telescope nor graded bad. */
  kept: boolean;
  /** Camera angle on a rotator, when the frame says: its saved header's ROTATOR, else the ASIAIR name's angle. */
  cameraAngleDeg: number | null;
}

/** A frame's camera angle without opening it: the header the stacking export already saved, else its name. */
function frameCameraAngle(relPath: string, name: string): number | null {
  const abs = resolveLibraryFile(relPath)?.abs;
  const saved = abs ? savedHeaderValues(abs) : null;
  return saved ? cameraAngleOf(saved, name) : cameraAngleFromName(name);
}

/** The sky background of the night's main set, against the other nights of the same set (same filter, exposure, rig). */
export interface NightSky {
  /** Median ADU per second per pixel tonight; in electrons, and per square arcsecond, when they are known. */
  aduPerSecond: number;
  electronsPerSecond: number | null;
  electronsPerSecondPerArcsec2: number | null;
  frames: number;
  /** The darkest other night of the same set, by its median ADU rate (same camera and settings, so comparable). */
  darkest: { night: string; aduPerSecond: number } | null;
  /** How much brighter tonight's sky is than that night's, in magnitudes (0 when tonight is the darkest). */
  magnitudesBrighter: number | null;
}

export interface FrameAnalysisReport {
  objectId: string;
  /** The objects (the base and any variant asked for) that hold at least one frame this night, in the order asked.
   *  A night-wide action on the object page (sync again, delete all, zip) acts on each of these. */
  objectIds: string[];
  date: string;
  frames: FrameAnalysisRow[];
  reference: FrameReference | null;
  /** Null when no frame of the main set has an absolute sky value (no matching dark, or no EGAIN). */
  sky: NightSky | null;
  measured: number;
  total: number;
  /** False for objects that are not graded (`ungradedObjects.ts`): their frames are listed with no measurement and no verdict. */
  graded: boolean;
}

/** A measured frame from another night. `path` exists only so the cache can exclude a whole night. */
type OtherNightFrame = NightFrame & { path: string; night: string | null };

/**
 * Short-lived caches. The object page opens every night of an object at once, and each of those
 * requests used to redo the other-nights measurement scan, which is identical for every night of one
 * object; that is the read this removes. A night's own report core is cached per night as well, so
 * revisiting a night is free, but it does not collapse the first page opening. Ten seconds is long
 * enough to cover a page opening and short enough that a new import shows up by the time anyone
 * scrolls.
 *
 * A measurement bumps the generation, so during a measuring sweep the cache is cleared per frame and
 * simply does not help; that is the price of never showing a stale measurement.
 *
 * Decisions are deliberately NOT cached: they are overlaid at read time, so a keep or a reject is
 * visible on the next read with no invalidation to forget.
 */
const CACHE_TTL_MS = 10_000;
const otherNightsCache = new Map<string, { generation: number; at: number; rows: OtherNightFrame[] }>();
const reportCache = new Map<string, { generation: number; at: number; core: ReportCore }>();

/** Drop the entries that expired while nobody was asking for them, so the maps cannot grow forever. */
function prune<T extends { at: number }>(cache: Map<string, T>, now: number): void {
  for (const [key, entry] of cache) if (now - entry.at >= CACHE_TTL_MS) cache.delete(key);
}

/** Re-exported so a caller that changes the measured set from outside this module has one door. */
export { bumpFrameAnalysisCache } from './cache.js';

/**
 * The train of each frame a report touches, from the telescope that frame was imported for: a night shot with two rigs
 * holds two trains. Looked up once per object, night, telescope and focal length.
 */
export function trainLookup(): (objectId: string, date: string | null, frame: FrameOpticsHint) => string | null {
  const configs = opticalConfigsByProfile();
  const cache = new Map<string, string | null>();
  return (objectId, date, frame) => {
    if (!date) return null;
    const key = `${objectId}|${date}|${frame.telescopeId ?? ''}|${frame.focalMm ?? ''}`;
    if (!cache.has(key)) cache.set(key, sessionTrainKey(objectId, date, configs, frame));
    return cache.get(key) ?? null;
  };
}

/**
 * The stored measurements of the objects' frames from other nights, read straight from the store (no file is
 * opened). A frame measured by an older analyzer is left out, as it would be re-measured.
 */
function otherNightsMetrics(objectIds: string[], exclude: Set<string>): OtherNightFrame[] {
  const key = [...objectIds].sort().join('|');
  const now = Date.now();
  const cached = otherNightsCache.get(key);
  const rows = cached && cached.generation === frameAnalysisGeneration() && now - cached.at < CACHE_TTL_MS
    ? cached.rows
    : (() => {
      prune(otherNightsCache, now);
      const fresh = readOtherNights(objectIds);
      otherNightsCache.set(key, { generation: frameAnalysisGeneration(), at: now, rows: fresh });
      return fresh;
    })();
  if (exclude.size === 0) return rows;
  return rows.filter(row => !exclude.has(row.path));
}

/** A sub's filter as the library names it (built-in and user aliases, as in the integration breakdown), so a set is
 *  not split by a renamed filter: the DWARF 3's "Duo-Band", later "HO". Null for no filter. */
export function filterNamer(): (raw: string | null | undefined) => string | null {
  const aliases = getFilterAliasMap();
  return raw => normalizeFilterName(raw, aliases) || null;
}

/** What a deleted frame leaves behind for its night: read before the file goes, kept after (`keepDeletedFrame`). */
export interface DeletedFrame {
  relPath: string;
  objectId: string;
  night: string;
  telescopeId: string | null;
  metricsJson: string;
}

/**
 * The measurement of a raw frame about to be deleted, with its object and night, or null when there is nothing worth
 * keeping (not a sub-frame, not measured, measured by an older analyzer, or not in the library index).
 */
export function deletedFrameOf(relPath: string): DeletedFrame | null {
  if (parseFilename(relPath.split('/').pop() ?? '').type !== 'sub') return null;
  const row = db.prepare('SELECT version, metricsJson FROM frameMetrics WHERE relPath = ?').get(relPath);
  if (!isRecord(row) || row.version !== FRAME_METRICS_VERSION || typeof row.metricsJson !== 'string') return null;
  const fileRow = getLibraryFileRow(relPath);
  const night = fileRow ? sessionDateForRow(fileRow) : null;
  if (!fileRow || !night) return null;
  return { relPath, objectId: fileRow.objectId, night, telescopeId: fileRow.telescopeId ?? null, metricsJson: row.metricsJson };
}

/**
 * Keeps a deleted frame's measurement, so the frames left in its night are still judged against the set they were
 * judged in: deleting the flagged frames must not flag new ones (nebulis-app/nebulis#186).
 */
export function keepDeletedFrame(frame: DeletedFrame): void {
  db.prepare(`
    INSERT OR REPLACE INTO frameMetricsDeleted (relPath, objectId, night, telescopeId, version, metricsJson, deletedAt)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(frame.relPath, frame.objectId, frame.night, frame.telescopeId, FRAME_METRICS_VERSION, frame.metricsJson, new Date().toISOString());
  bumpFrameAnalysisCache();
}

/** The kept measurements of the objects' deleted frames, of one night or of all, as frames to rank against. */
export function readDeletedFrames(objectIds: string[], night?: string): OtherNightFrame[] {
  if (objectIds.length === 0) return [];
  const trainOf = trainLookup();
  const filterOf = filterNamer();
  const marks = objectIds.map(() => '?').join(', ');
  const rows = db.prepare(`
    SELECT relPath, objectId, night, telescopeId, metricsJson FROM frameMetricsDeleted
    WHERE version = ? AND objectId IN (${marks})${night === undefined ? '' : ' AND night = ?'}
  `).all(FRAME_METRICS_VERSION, ...objectIds, ...(night === undefined ? [] : [night]));
  const out: OtherNightFrame[] = [];
  for (const row of rows) {
    if (!isRecord(row) || typeof row.relPath !== 'string' || typeof row.objectId !== 'string' || typeof row.night !== 'string' || typeof row.metricsJson !== 'string') continue;
    let metrics: FrameMetrics | null = null;
    try { metrics = coerceMetrics(JSON.parse(row.metricsJson)); } catch { metrics = null; }
    if (!metrics) continue;
    const name = row.relPath.split('/').pop() ?? '';
    const parsed = parseFilename(name);
    const telescopeId = typeof row.telescopeId === 'string' ? row.telescopeId : null;
    out.push({
      filter: filterOf(parsed.filter),
      exposure: parsed.exposure || null,
      metrics,
      train: trainOf(row.objectId, row.night, { telescopeId, focalMm: metrics.rig.focal }),
      panel: framePanel(row.objectId, name),
      night: row.night,
      path: row.relPath,
    });
  }
  return out;
}

/** The uncached read behind `otherNightsMetrics`. */
function readOtherNights(objectIds: string[]): OtherNightFrame[] {
  const trainOf = trainLookup();
  const filterOf = filterNamer();
  const out: OtherNightFrame[] = [];
  const folders = new Set<string>();
  const wanted = new Set(objectIds);
  for (const o of getLibraryObjectNames()) if (wanted.has(o.objectId) && o.folderName) folders.add(o.folderName.replace(/\\/g, '/').replace(/\/+$/, ''));
  // Everything under `<folder>/`: '0' is the character after '/'. A LIKE cannot use the path index and read every measurement.
  const stmt = db.prepare('SELECT relPath, version, metricsJson FROM frameMetrics WHERE relPath > ? AND relPath < ?');
  for (const folder of folders) {
    for (const row of stmt.all(`${folder}/`, `${folder}0`)) {
      if (!isRecord(row) || typeof row.relPath !== 'string' || row.version !== FRAME_METRICS_VERSION || typeof row.metricsJson !== 'string') continue;
      const parsed = parseFilename(row.relPath.split('/').pop() ?? '');
      if (parsed.type !== 'sub') continue;
      let metrics: FrameMetrics | null = null;
      try { metrics = coerceMetrics(JSON.parse(row.metricsJson)); } catch { metrics = null; }
      if (!metrics) continue;
      // `path` rides along so a caller can exclude the night it is building; ranking ignores it. The train is the
      // one recorded for the frame's own night (null when there is none, or the frame has no library row).
      const fileRow = getLibraryFileRow(row.relPath);
      const night = fileRow ? sessionDateForRow(fileRow) : null;
      const train = fileRow ? trainOf(fileRow.objectId, night, { telescopeId: fileRow.telescopeId, focalMm: metrics.rig.focal }) : null;
      // `night` is for the sky comparison.
      const panel = fileRow ? framePanel(fileRow.objectId, row.relPath.split('/').pop() ?? '') : null;
      out.push({ filter: filterOf(parsed.filter), exposure: parsed.exposure || null, metrics, train, panel, night, path: row.relPath });
    }
  }
  // Frames deleted from those nights still count there, so deleting frames of one night does not move another's grades.
  out.push(...readDeletedFrames(objectIds));
  return out;
}

/** The expensive half of a report: what was measured and how the night ranked. Decisions are added per read. */
interface ReportCore {
  objectIds: string[];
  frames: FrameAnalysisRow[];
  reference: FrameReference | null;
  sky: NightSky | null;
  measured: number;
  total: number;
  graded: boolean;
}

/**
 * Every raw FITS sub-frame of a night in capture order, with whatever has been measured so far and a verdict for
 * each measured frame. Nothing is measured here: the caller asks for the missing ones one at a time.
 */
export function buildSessionReport(objectIds: string[], date: string): FrameAnalysisReport {
  // Keyed on the order the caller passed: the frames and the returned object id follow it.
  const key = `${objectIds.join('|')}|${date}`;
  const now = Date.now();
  const cached = reportCache.get(key);
  const core = cached && cached.generation === frameAnalysisGeneration() && now - cached.at < CACHE_TTL_MS
    ? cached.core
    : (() => {
      prune(reportCache, now);
      const fresh = buildReportCore(objectIds, date);
      reportCache.set(key, { generation: frameAnalysisGeneration(), at: now, core: fresh });
      return fresh;
    })();

  // Decisions are cheap (one query) and always read fresh, so a new one shows without a cache bump.
  const reviews = readReviews(core.frames.map(r => r.path));
  const frames = core.frames.map(row => {
    const review = reviews.get(row.path) ?? null;
    return { ...row, review, kept: isFrameKept(review, row.verdict, row.telescopeRejected) };
  });
  return { objectId: objectIds[0] ?? '', objectIds: core.objectIds, date, frames, reference: core.reference, sky: core.sky, measured: core.measured, total: core.total, graded: core.graded };
}

/** One frame as the object page's night list needs it: enough to count the queue and reject the bad ones. */
export interface NightQueueFrame {
  path: string;
  review: FrameReview | null;
  telescopeRejected: boolean;
  verdict: Pick<FrameVerdict, 'grade' | 'flags'> | null;
}

/** A night's counts and slim frames, for the night list, which shows every night of an object at once. */
export interface NightQueueReport {
  date: string;
  total: number;
  measured: number;
  frames: NightQueueFrame[];
  graded: boolean;
}

/**
 * Every asked night of the objects in one call, from the same reports a night's own list reads (and their cache), with
 * each frame cut down to its path, decision and grade. The full report per night was ~600 KB on a 340-frame night,
 * fetched once per night just to count it.
 */
export function buildNightQueues(objectIds: string[], dates: readonly string[]): NightQueueReport[] {
  return dates.map(date => {
    const report = buildSessionReport(objectIds, date);
    return {
      date,
      total: report.total,
      measured: report.measured,
      graded: report.graded,
      frames: report.frames.map(f => ({
        path: f.path,
        review: f.review,
        telescopeRejected: f.telescopeRejected,
        verdict: f.verdict ? { grade: f.verdict.grade, flags: f.verdict.flags } : null,
      })),
    };
  });
}

/** The uncached build behind `buildSessionReport`. */
function buildReportCore(objectIds: string[], date: string): ReportCore {
  const isFrame = (f: { fileType: string; type: string; isThumbnail: boolean }) => f.fileType === 'sub' && f.type === 'fits' && !f.isThumbnail;
  const perObject = objectIds.map(id => ({ id, files: getLocalFiles(id, date).filter(isFrame) }));
  const holding = perObject.filter(o => o.files.length > 0).map(o => o.id);
  const files = perObject.flatMap(o => o.files)
    .sort((a, b) => (a.timestamp ?? a.name).localeCompare(b.timestamp ?? b.name));

  // Whether a stored measurement still fits its file is checked against the library index, which already holds every
  // file's size and time; only a file the index does not know (a linked folder, an object not indexed yet) is stat'ed.
  // On a network library the per-file stat was nearly all of this report's cost.
  const paths = files.map(f => f.path);
  // A night of an ungraded object (`ungradedObjects.ts`) is only listed. Reading nothing stored also hides grades saved earlier.
  const graded = !(holding.length > 0 ? holding : objectIds).every(isUngradedObject);
  const indexed = indexedFileStats(paths);
  const storedRows = graded ? readStoredRows(paths) : new Map<string, unknown>();
  const objectOfFile = new Map(perObject.flatMap(o => o.files.map(f => [f.path, o.id] as const)));
  const frames: FrameAnalysisRow[] = files.map(f => {
    let metrics: FrameMetrics | null = null;
    const row = storedRows.get(f.path);
    if (row !== undefined) {
      const known = indexed.get(f.path);
      try {
        const file = known ? { size: known.size, mtimeMs: Math.round(known.mtimeMs) } : statLibraryFile(f.path);
        metrics = storedMetricsOf(row, file.size, file.mtimeMs);
      } catch {
        // A file that cannot be read has nothing to show; it stays unmeasured and the measure call explains why.
      }
    }
    return { path: f.path, name: f.name, timestamp: f.timestamp, thumbUrl: f.thumbUrl ?? null, downloadUrl: f.downloadUrl, file: f, metrics, verdict: null, comparisonSet: null, panel: framePanel(objectOfFile.get(f.path), f.name), review: null, telescopeRejected: isTelescopeRejectedFrame(f.name), kept: true, cameraAngleDeg: frameCameraAngle(f.path, f.name) };
  });

  const measuredRows = frames.filter(r => r.metrics !== null);
  const withoutSky = measuredRows.filter(r => !r.metrics!.sky && r.metrics!.sensor?.exposureSec).map(r => r.path);
  if (withoutSky.length > 0) void fillMissingSky(withoutSky);
  // The night's deleted frames are ranked against, never graded. A file back at the same path takes over once it is
  // measured (measuring it drops the kept row); until then the deleted frame still counts.
  const measuredPaths = new Set(measuredRows.map(r => r.path));
  const deleted = graded ? readDeletedFrames(objectIds, date).filter(d => !measuredPaths.has(d.path)) : [];
  const otherNights = otherNightsMetrics(objectIds, new Set([...paths, ...deleted.map(d => d.path)]));
  const trainOf = trainLookup();
  const filterOf = filterNamer();
  const objectOfPath = new Map(perObject.flatMap(o => o.files.map(f => [f.path, o.id] as const)));
  const telescopeOfPath = new Map(holding.flatMap(id => getLibraryFilesForObject(id).map(f => [f.relPath, f.telescopeId] as const)));
  const ranked = rankNight(measuredRows.map(r => ({
    filter: filterOf(r.file.filter),
    exposure: r.file.exposure,
    metrics: r.metrics!,
    train: trainOf(objectOfPath.get(r.path) ?? objectIds[0] ?? '', date, { telescopeId: telescopeOfPath.get(r.path), focalMm: r.metrics!.rig.focal }),
    panel: r.panel,
  })), otherNights, deleted);
  measuredRows.forEach((row, i) => { row.verdict = ranked.verdicts[i]; row.comparisonSet = ranked.keys[i]; });
  const reference: FrameReference | null = ranked.reference;
  // The sky line describes the night's main set, against the other nights of that same set.
  const main = ranked.mainSet;
  const sky = main
    ? nightSky(main.frames.flatMap(i => (measuredRows[i].metrics?.sky ? [measuredRows[i].metrics!.sky!] : [])), main.other.map(i => otherNights[i]))
    : null;
  return { objectIds: holding, frames, reference, sky, measured: measuredRows.length, total: frames.length, graded };
}

/** Tonight's sky, and how it compares with the darkest other night of the same set. */
export function nightSky(tonight: FrameSky[], others: { night: string | null; metrics: Pick<FrameMetrics, 'sky'> }[]): NightSky | null {
  const adu = medianOf(tonight.map(s => s.aduPerSecond));
  if (adu === null) return null;
  const electrons = medianOf(tonight.flatMap(s => (s.electronsPerSecond !== null ? [s.electronsPerSecond] : [])));
  const perArcsec = medianOf(tonight.flatMap(s => (s.electronsPerSecondPerArcsec2 !== null ? [s.electronsPerSecondPerArcsec2] : [])));
  const byNight = new Map<string, number[]>();
  for (const o of others) {
    if (!o.night || !o.metrics.sky) continue;
    const list = byNight.get(o.night);
    if (list) list.push(o.metrics.sky.aduPerSecond); else byNight.set(o.night, [o.metrics.sky.aduPerSecond]);
  }
  let darkest: NightSky['darkest'] = null;
  for (const [night, values] of byNight) {
    const m = medianOf(values);
    if (m !== null && m > 0 && (!darkest || m < darkest.aduPerSecond)) darkest = { night, aduPerSecond: m };
  }
  // Tonight is the darkest when no other night is darker.
  const brighter = darkest ? Math.max(0, magnitudesBrighter(adu, darkest.aduPerSecond) ?? 0) : null;
  return {
    aduPerSecond: adu,
    electronsPerSecond: electrons,
    electronsPerSecondPerArcsec2: perArcsec,
    frames: tonight.length,
    darkest,
    magnitudesBrighter: brighter,
  };
}
