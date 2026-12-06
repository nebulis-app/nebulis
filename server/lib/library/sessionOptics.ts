/**
 * Which optical train shot a session: the telescope plus, for a rig with
 * several configurations (an OTA used natively and through a reducer), which
 * one. The same target is often imaged through more than one, and their data
 * must not be mixed (different focal length, field and sampling), so the
 * object page and the observations list group nights by it.
 *
 * Same seam as sessionLocation.ts, with the same precedence:
 *
 *  1. An explicit `opticalConfigId` on the session (the user's choice on the
 *     observation page or in the folder import), as long as it belongs to the
 *     session's telescope. Retagging the telescope makes a choice for the old
 *     one moot rather than wrong.
 *  2. The focal length the session's FITS recorded (FOCALLEN), matched to the
 *     telescope's configurations within 5 %. ASIAIR, NINA and the smart
 *     scopes all write it, so most nights sort themselves, including old
 *     nights imported after the reducer went on.
 *  3. The telescope's only configuration, when it has exactly one.
 *
 * Otherwise no configuration, but the FITS focal length is still reported so
 * the UI can say "609 mm" for a rig with no configuration set up.
 *
 * The FITS focal length is cached on `librarySessions` (fileFocalMm /
 * focalResolved): one header read per session, ever, until new files arrive
 * (see invalidateSessionFocal). The configurations are NOT cached: editing a
 * configuration's focal length takes effect on the next read.
 */
import fs from 'fs';
import path from 'path';
import db from '../db.js';
import { parseFilename } from '../telescopeFiles.js';
import { parseFitsHeader } from '../fitsParser.js';
import { headerNumber } from '../fitsWcs.js';
import { getAllProfiles } from '../telescopes.js';
import { getOpticalConfigsForProfile, type TelescopeOpticalConfig } from '../telescopeOpticalConfigs.js';
import { resolveContainedObjectDir } from './objects.js';
import { getObjectLayout } from './libraryLayout.js';
import { listIndexedEntries, objectFolderPresent } from './libraryIndex.js';
import { resolverFor, getLibraryFilesForObject, sessionDateForRow, dominantTelescopeForSession } from './libraryFiles.js';
import { resolveLibraryFile } from './fileResolver.js';
import { forgetBorrowedScaleMetrics } from '../frameAnalysis/cache.js';

export type OpticsSource = 'manual' | 'fits' | 'only';

export interface SessionOptics {
  /** Null when no configuration applies. */
  configId: string | null;
  configName: string | null;
  /** The configuration's focal length, else the FITS one, else null. */
  focalLengthMm: number | null;
  source: OpticsSource | null;
  /** What the FITS recorded, reported even when a choice outranks it. */
  fileFocalMm: number | null;
  /** The camera the night's FITS named (INSTRUME), when known. */
  fileCamera?: string | null;
}

/** The facts on a session row this needs. */
export interface SessionOpticsRow {
  opticalConfigId: string | null;
  fileFocalMm: number | null;
  focalResolved: number;
  telescopeId: string | null;
}

const stmts = {
  read: db.prepare<[string, string], SessionOpticsRow>(
    'SELECT opticalConfigId, fileFocalMm, focalResolved, telescopeId FROM librarySessions WHERE objectId = ? AND date = ?',
  ),
  writeFocal: db.prepare<[number | null, string | null, string, string]>(
    'UPDATE librarySessions SET fileFocalMm = ?, fileCamera = ?, focalResolved = 1 WHERE objectId = ? AND date = ?',
  ),
  camera: db.prepare<[string, string], { fileCamera: string | null }>(
    'SELECT fileCamera FROM librarySessions WHERE objectId = ? AND date = ?',
  ),
  invalidate: db.prepare<[string, string]>(
    'UPDATE librarySessions SET focalResolved = 0 WHERE objectId = ? AND date = ?',
  ),
  setConfig: db.prepare<[string | null, string, string]>(
    'UPDATE librarySessions SET opticalConfigId = ? WHERE objectId = ? AND date = ?',
  ),
  /** Unresolved nights after a cursor, in a stable order, so a night that
   *  stays unresolved (offline) is passed over rather than fetched forever. */
  unresolvedAfter: db.prepare<[string, string, string, number], { objectId: string; date: string }>(
    `SELECT objectId, date FROM librarySessions
      WHERE focalResolved = 0 AND (objectId > ? OR (objectId = ? AND date > ?))
      ORDER BY objectId, date LIMIT ?`,
  ),
};

const FITS_HEADER_BYTES = 28800;
/** Two focal lengths within this ratio are the same optical train: FOCALLEN
 *  is often the nominal value, a reducer is never within 5 % of native. */
const FOCAL_TOLERANCE = 0.05;

/** What a header read found. `unreadable` (open or read failed) is not the
 *  same fact as "no FOCALLEN": the file may just be on a drive that is
 *  offline right now. */
type FocalRead = { readable: true; focal: number | null; camera: string | null } | { readable: false };

/** FOCALLEN and INSTRUME from one header buffer; shared by the sync (request) and async (background) readers. */
function focalFromHeader(buf: Buffer, bytesRead: number): FocalRead {
  if (bytesRead < 80) return { readable: true, focal: null, camera: null };
  const header = parseFitsHeader(bytesRead === FITS_HEADER_BYTES ? buf : buf.subarray(0, bytesRead));
  const focal = headerNumber(header.values, 'FOCALLEN', 'FOCAL');
  // The camera, read in the same pass: it links the night to the camera of an optical configuration.
  const instrument = header.values['INSTRUME'];
  const camera = typeof instrument === 'string' && instrument.trim() !== '' ? instrument.trim().slice(0, 80) : null;
  return { readable: true, focal: focal !== undefined && focal > 0 && focal < 100_000 ? focal : null, camera };
}

function readFitsFocalChecked(fitsPath: string): FocalRead {
  let fd: number | null = null;
  try {
    fd = fs.openSync(fitsPath, 'r');
    const buf = Buffer.alloc(FITS_HEADER_BYTES);
    const read = fs.readSync(fd, buf, 0, FITS_HEADER_BYTES, 0);
    return focalFromHeader(buf, read);
  } catch {
    return { readable: false };
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch { /* best-effort */ }
    }
  }
}

/** The same read without blocking the event loop: the background fill runs next to live requests, and a network
 *  share answers in hundreds of milliseconds where a local disk answers in one. */
async function readFitsFocalCheckedAsync(fitsPath: string): Promise<FocalRead> {
  let handle: Awaited<ReturnType<typeof fs.promises.open>> | null = null;
  try {
    handle = await fs.promises.open(fitsPath, 'r');
    const buf = Buffer.alloc(FITS_HEADER_BYTES);
    const { bytesRead } = await handle.read(buf, 0, FITS_HEADER_BYTES, 0);
    return focalFromHeader(buf, bytesRead);
  } catch {
    return { readable: false };
  } finally {
    await handle?.close().catch(() => { /* already closed */ });
  }
}

/** FOCALLEN (mm) from a FITS header, or null. */
export function readFitsFocal(fitsPath: string): number | null {
  const r = readFitsFocalChecked(fitsPath);
  return r.readable ? r.focal : null;
}

const isFitsName = (name: string): boolean => /\.fits?$/i.test(name);

/** Where to read one night's focal length from, best candidate first. */
interface FocalCandidate {
  abs: string;
  /** Linked source that owns the file, null for the managed library. */
  sourceId: string | null;
}

/** One date's FITS candidates, as collected in a single pass over the object. */
interface DateCandidates {
  subs: FocalCandidate[];
  others: FocalCandidate[];
  /** A FITS row for this date is flagged missing, so "none found" is not an answer. */
  missing: boolean;
}

/** Every date's candidates for one object, so a night does not re-walk the object. */
export interface FitsFocalCandidates {
  byDate: Map<string, DateCandidates>;
  folderPresent: boolean;
}

/**
 * Collect one object's FITS candidates, grouped by observing night, in one pass.
 * `getLocalSessions` asks about every night of the object, and the per-night
 * collector this replaces walked (and re-parsed) every file of the object once
 * per night: 62 nights × 12,060 files measured 2.7 s and ~744,000 filename
 * parses in the 2026-11 audit, on the first open of a busy object.
 */
export function collectFitsFocalCandidates(objectId: string): FitsFocalCandidates {
  const byDate = new Map<string, DateCandidates>();
  const bucket = (date: string): DateCandidates => {
    let b = byDate.get(date);
    if (!b) { b = { subs: [], others: [], missing: false }; byDate.set(date, b); }
    return b;
  };

  const seen = new Set<string>();
  for (const row of getLibraryFilesForObject(objectId)) {
    if (!isFitsName(row.fileName) || row.role === 'thumbnail' || row.role === 'preview') continue;
    const date = sessionDateForRow(row);
    if (!date) continue;
    const b = bucket(date);
    if (row.missingSince) { b.missing = true; continue; }
    const resolved = resolveLibraryFile(row.relPath);
    if (!resolved) continue;
    seen.add(row.relPath);
    (row.role === 'sub' ? b.subs : b.others).push({ abs: resolved.abs, sourceId: resolved.sourceId });
  }

  const objDir = resolveContainedObjectDir(objectId);
  const folderPresent = Boolean(objDir && objectFolderPresent(objectId, objDir));
  if (objDir && folderPresent) {
    const identity = resolverFor(objectId);
    const folderName = path.basename(objDir);
    for (const entry of listIndexedEntries(objectId, objDir, getObjectLayout(objectId))) {
      if (!isFitsName(entry.fileName)) continue;
      // Rows already answered for this file: skipping before the parse keeps a
      // fully indexed object from parsing every name again. (The old order read
      // the whole object's names once per night before discovering this.)
      if (seen.has(`${folderName}/${entry.relPath}`)) continue;
      const parsed = parseFilename(entry.fileName);
      if (parsed.isThumbnail) continue;
      const date = identity.session(entry.relPath);
      if (!date) continue;
      const cand = { abs: path.join(objDir, entry.relPath), sourceId: null };
      (identity.role(entry.relPath) === 'sub' || parsed.type === 'sub' ? bucket(date).subs : bucket(date).others).push(cand);
    }
  }
  return { byDate, folderPresent };
}

/**
 * The night's FITS files, sub-frames first, as absolute paths, taken from a
 * collection made once for the whole object.
 *
 * `complete` is false when a file that would have counted could not be
 * reached right now (a linked file flagged missing, an object folder that is
 * not there): the answer for that night is unknown, not "none".
 */
function candidatesForDate(collected: FitsFocalCandidates, date: string): { candidates: FocalCandidate[]; complete: boolean } {
  const b = collected.byDate.get(date);
  const candidates = b ? [...b.subs, ...b.others] : [];
  // No managed folder to look in: only an answer if the table gave one.
  const complete = !(b?.missing ?? false) && (collected.folderPresent || candidates.length > 0);
  return { candidates, complete };
}

/** Single-date convenience. Prefer {@link collectFitsFocalCandidates} for more than one night. */
function focalCandidates(objectId: string, date: string): { candidates: FocalCandidate[]; complete: boolean } {
  return candidatesForDate(collectFitsFocalCandidates(objectId), date);
}

/**
 * The focal length this session's own FITS recorded, or null. Cache-first:
 * only the first look at a session opens a file. Sub-frames are preferred
 * (a stacked FITS from some software drops the capture keywords).
 *
 * "Looked and found nothing" is cached; "could not look" (library or linked
 * folder offline, file unreadable) is not, so the night is tried again.
 * `skipSources` lets a batch stop asking a linked source that already failed.
 * `precomputed` is an object-wide collection from {@link collectFitsFocalCandidates},
 * so a caller listing many nights walks the object's files once, not once per night.
 */
export function fitsFocalForSession(
  objectId: string,
  date: string,
  cached?: SessionOpticsRow,
  skipSources?: Set<string>,
  precomputed?: FitsFocalCandidates,
): number | null {
  const row = cached ?? stmts.read.get(objectId, date);
  if (row && row.focalResolved === 1) return row.fileFocalMm;

  const { candidates, complete } = precomputed
    ? candidatesForDate(precomputed, date)
    : focalCandidates(objectId, date);
  // Settled = we learned something true about the night's files: a header was
  // read (FOCALLEN present or not), or there are no FITS to read and the
  // folders were all reachable. Anything else is "unknown" and not cached.
  let settled = candidates.length === 0 && complete;
  let focal: number | null = null;
  let camera: string | null = null;
  for (const c of candidates) {
    if (c.sourceId && skipSources?.has(c.sourceId)) continue;
    const r = readFitsFocalChecked(c.abs);
    if (!r.readable) {
      if (c.sourceId) skipSources?.add(c.sourceId);
      continue;
    }
    settled = true;
    focal = r.focal;
    camera = r.camera;
    break;
  }
  if (settled) {
    try { stmts.writeFocal.run(focal, camera, objectId, date); } catch { /* best-effort */ }
  }
  return focal;
}

/**
 * Re-read the nights an import just touched, awaited, without holding the event loop: the run ends with its
 * sessions' optical train known, and a network share answering slowly delays this promise, not every request.
 * A night that cannot be read stays unresolved for the background fill, so nothing here throws.
 */
export async function refreshSessionFocals(
  sessions: Iterable<{ objectId: string; date: string }>,
): Promise<void> {
  const skipSources = new Set<string>();
  let objectId = '';
  let precomputed: FitsFocalCandidates | undefined;
  for (const s of sessions) {
    invalidateSessionFocal(s.objectId, s.date);
    if (s.objectId !== objectId) {
      objectId = s.objectId;
      try { precomputed = collectFitsFocalCandidates(objectId); } catch { precomputed = undefined; }
    }
    try { await fitsFocalForSessionAsync(s.objectId, s.date, skipSources, precomputed); } catch { /* retried by the fill */ }
  }
}

/** {@link fitsFocalForSession} with the header read awaited, for the background fill. Same answer and same cache
 *  write; the difference is that a slow share delays only the caller between files, not every other request. */
async function fitsFocalForSessionAsync(
  objectId: string,
  date: string,
  skipSources?: Set<string>,
  precomputed?: FitsFocalCandidates,
): Promise<number | null> {
  const row = stmts.read.get(objectId, date);
  if (row && row.focalResolved === 1) return row.fileFocalMm;

  // One walk of the object's files per batch object, not one per night (see collectFitsFocalCandidates).
  const { candidates, complete } = precomputed
    ? candidatesForDate(precomputed, date)
    : focalCandidates(objectId, date);
  let settled = candidates.length === 0 && complete;
  let focal: number | null = null;
  let camera: string | null = null;
  for (const c of candidates) {
    if (c.sourceId && skipSources?.has(c.sourceId)) continue;
    const r = await readFitsFocalCheckedAsync(c.abs);
    if (!r.readable) {
      if (c.sourceId) skipSources?.add(c.sourceId);
      continue;
    }
    settled = true;
    focal = r.focal;
    camera = r.camera;
    break;
  }
  if (settled) {
    try { stmts.writeFocal.run(focal, camera, objectId, date); } catch { /* best-effort */ }
  }
  return focal;
}

/** New files on a session may carry a focal length the old ones did not. */
/** The camera this session's FITS named (INSTRUME), read with its focal length; null until then or when none. */
export function fileCameraForSession(objectId: string, date: string): string | null {
  return stmts.camera.get(objectId, date)?.fileCamera ?? null;
}

export function invalidateSessionFocal(objectId: string, date: string): void {
  try { stmts.invalidate.run(objectId, date); } catch { /* best-effort */ }
}

/** The configuration a focal length belongs to, or null when none is within
 *  tolerance or two are equally close. */
export function matchConfigByFocal(configs: TelescopeOpticalConfig[], focal: number | null): TelescopeOpticalConfig | null {
  if (focal === null || configs.length === 0) return null;
  let best: TelescopeOpticalConfig | null = null;
  let bestDiff = Infinity;
  let tie = false;
  for (const c of configs) {
    const diff = Math.abs(c.focalLengthMm - focal) / c.focalLengthMm;
    if (diff < bestDiff - 1e-9) {
      best = c;
      bestDiff = diff;
      tie = false;
    } else if (Math.abs(diff - bestDiff) <= 1e-9) {
      tie = true;
    }
  }
  return best && !tie && bestDiff <= FOCAL_TOLERANCE ? best : null;
}

/** Configurations by telescope id, built once for a list. */
export function opticalConfigsByProfile(): Map<string, TelescopeOpticalConfig[]> {
  return new Map(getAllProfiles().map(p => [p.id, getOpticalConfigsForProfile(p.id)]));
}

/**
 * Resolve a session's optics from its row (see the module doc). Pure given
 * the configurations, so list views resolve every night from one lookup;
 * `fileFocalMm` is whatever the caller has (cached or freshly read).
 */
export function resolveSessionOptics(
  telescopeId: string | null,
  row: { opticalConfigId: string | null; fileFocalMm: number | null; fileCamera?: string | null } | null,
  configsByProfile: Map<string, TelescopeOpticalConfig[]>,
): SessionOptics {
  const fileFocalMm = row?.fileFocalMm ?? null;
  const fileCamera = row?.fileCamera ?? null;
  const configs = telescopeId ? configsByProfile.get(telescopeId) ?? [] : [];
  const pick = (c: TelescopeOpticalConfig, source: OpticsSource): SessionOptics => ({
    configId: c.id, configName: c.name, focalLengthMm: c.focalLengthMm, source, fileFocalMm, fileCamera,
  });

  const chosen = row?.opticalConfigId ? configs.find(c => c.id === row.opticalConfigId) : undefined;
  if (chosen) return pick(chosen, 'manual');
  const byFocal = matchConfigByFocal(configs, fileFocalMm);
  if (byFocal) return pick(byFocal, 'fits');
  if (configs.length === 1) return pick(configs[0]!, 'only');
  return { configId: null, configName: null, focalLengthMm: fileFocalMm, source: null, fileFocalMm, fileCamera };
}

/**
 * Key that groups sessions shot through the same optical train: the
 * telescope plus the configuration, or the rounded FITS focal length when no
 * configuration applies (two unconfigured focal lengths must not merge).
 */
export function rigKey(telescopeId: string | null, optics: SessionOptics): string {
  const train = optics.configId ?? (optics.fileFocalMm !== null ? `${Math.round(optics.fileFocalMm)}mm` : '-');
  return `${telescopeId ?? '-'}|${train}`;
}

/** What is known about one file of a night: the telescope it was imported for and its own FOCALLEN. */
export interface FrameOpticsHint {
  telescopeId?: string | null;
  focalMm?: number | null;
}

/**
 * The telescope and optics of one file of a night. The telescope is the file's own, else the night's (the one with
 * most of its files, else the session row's). The night's chosen configuration and cached FITS focal length describe
 * the night's telescope only: a file from another telescope (a night shot with two rigs) is matched by its own focal
 * length. Null when no telescope is known. Reads at most one FITS header per session, ever.
 */
export function resolveFrameOptics(
  objectId: string,
  date: string,
  frame: FrameOpticsHint = {},
  configsByProfile: Map<string, TelescopeOpticalConfig[]> = opticalConfigsByProfile(),
): { telescopeId: string; optics: SessionOptics } | null {
  const row = stmts.read.get(objectId, date);
  const nightTelescope = dominantTelescopeForSession(objectId, date) ?? row?.telescopeId ?? null;
  const telescopeId = frame.telescopeId ?? nightTelescope;
  if (!telescopeId) return null;
  const own = telescopeId === nightTelescope;
  const nightFocal = own && row && (configsByProfile.get(telescopeId)?.length ?? 0) > 0 ? fitsFocalForSession(objectId, date, row) : null;
  const optics = resolveSessionOptics(
    telescopeId,
    {
      opticalConfigId: own ? row?.opticalConfigId ?? null : null,
      fileFocalMm: own ? nightFocal ?? frame.focalMm ?? null : frame.focalMm ?? null,
    },
    configsByProfile,
  );
  return { telescopeId, optics };
}

/**
 * The optical train a file was shot through, as a key, when one is known: its telescope plus the configuration it
 * resolves to (chosen for the night, matched by focal length, or the telescope's only one). Null when no
 * configuration applies, so the caller keeps its own way of telling trains apart.
 */
export function sessionTrainKey(
  objectId: string,
  date: string,
  configsByProfile: Map<string, TelescopeOpticalConfig[]> = opticalConfigsByProfile(),
  frame: FrameOpticsHint = {},
): string | null {
  const resolved = resolveFrameOptics(objectId, date, frame, configsByProfile);
  return resolved?.optics.configId ? `${resolved.telescopeId}|${resolved.optics.configId}` : null;
}

/**
 * Set (or clear, with null) the optical configuration of a session. Returns
 * false when the session does not exist. The caller checks the config
 * belongs to the session's telescope.
 */
export function setSessionOpticalConfig(objectId: string, date: string, configId: string | null): boolean {
  const changed = stmts.setConfig.run(configId, objectId, date).changes > 0;
  // Frame Analysis compares a night's frames per train, so a cached report would group them the old way, and a
  // frame that took its scale from the old configuration has to be measured again.
  if (changed) forgetBorrowedScaleMetrics(objectId);
  return changed;
}

// ─── Background fill ────────────────────────────────────────────────────────

let backfillRunning = false;

/**
 * Read the FITS focal length of every session not looked at yet, a batch at a
 * time between other work, so the observations list can group the whole
 * library without each night waiting for its object page to be opened.
 * Each session costs one header read, once. The read is async: the pass runs
 * beside live requests, and on a network share it must not hold them while a
 * file is opened. Nights that could not be looked at (offline library,
 * unreachable linked folder) stay unresolved and are tried again on the next
 * start, not in a loop: the walk moves forward with a cursor, and a linked
 * source that fails is skipped for the rest of the pass.
 */
export function backfillSessionFocals(batch = 25): void {
  if (backfillRunning) return;
  backfillRunning = true;
  const skipSources = new Set<string>();
  let cursor: { objectId: string; date: string } = { objectId: '', date: '' };
  const step = async () => {
    let rows: { objectId: string; date: string }[] = [];
    try {
      rows = stmts.unresolvedAfter.all(cursor.objectId, cursor.objectId, cursor.date, batch);
      // Awaited one file at a time: the pass is a background job, and on a network share a synchronous read here
      // would hold every other request for as long as the share takes to answer. The rows are ordered by object,
      // so the batch's files are walked once per object instead of once per night.
      let objectId = '';
      let precomputed: FitsFocalCandidates | undefined;
      for (const r of rows) {
        if (r.objectId !== objectId) {
          objectId = r.objectId;
          precomputed = collectFitsFocalCandidates(objectId);
        }
        await fitsFocalForSessionAsync(r.objectId, r.date, skipSources, precomputed);
      }
      if (rows.length > 0) cursor = rows[rows.length - 1]!;
    } catch {
      rows = [];
    }
    if (rows.length === batch) setTimeout(() => void step(), 50);
    else backfillRunning = false;
  };
  setTimeout(() => void step(), 0);
}
