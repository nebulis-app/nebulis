/**
 * Library — integration per filter, and per-filter integration goals.
 *
 * Multi-night campaigns are planned per filter ("10 h Ha, 6 h OIII"), but the
 * existing integration stats (`getLocalIntegrationStats`, the reports route)
 * sum exposure per night only and never group by the FITS `FILTER` keyword.
 * This module adds the missing axis:
 *
 *   object → filter → night  (frames, exposure seconds)
 *
 * plus a goal per filter, so the object page can show done / goal.
 *
 * ── Where the numbers come from ─────────────────────────────────────────────
 * The authority on which files belong to an object, and to which night, is the
 * `libraryFiles` table (`role = 'sub'`), resolved through `fileResolver` so
 * linked-folder files (`@src/<id>/…`) count the same as managed ones. For each
 * sub, the FITS header gives FILTER and EXPTIME. Fallbacks, in order:
 *
 *   filter:   FITS FILTER → the night's `captureInfo.filter` when every
 *             capture run that night agrees → "no filter" bucket ('')
 *   exposure: FITS EXPTIME / EXPOSURE → the night's `captureInfo.exposureSec`
 *             when unambiguous → DEFAULT_EXPOSURE_SEC (same default the
 *             existing stats use)
 *
 * Headers are read up to MAX_HEADER_BLOCKS blocks (not just the first 2880
 * bytes) because capture software that writes many cards can push FILTER past
 * the first block. Results are cached per file in `subFrameHeaderCache`,
 * invalidated by size/mtime, with the filter stored RAW so alias edits apply
 * immediately without re-reading anything.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import db from '../db.js';
import { parseFitsHeader } from '../fitsParser.js';
import { dwarfFilterName, isDwarfHeader } from '../dwarfFilters.js';
import { getLibraryFilesForObject, getLibraryFileRow, sessionDateForRow, resolverFor } from './libraryFiles.js';
import { getObjectLayout } from './libraryLayout.js';
import { indexedFolderExists, isObjectIndexed, listIndexedEntries, objectFolderPresent, rowStat, type IndexedEntry } from './libraryIndex.js';
import { getLibraryDir } from '../libraryPath.js';
import { parseFilename, exposureSeconds, sessionNightFor, observingNightGroupingEnabled, FITS_EXTENSIONS } from '../telescopeFiles.js';
import { creditStacks, longerRecord } from './stackCredit.js';
import { picturedNights } from './observations.js';
import { resolveLibraryFile } from './fileResolver.js';
import { getCaptureInfoForObject, summarizeSessionCapture } from './captureInfo.js';

/** FITS headers are 2880-byte blocks; 10 blocks = 360 cards, far beyond any
 *  capture app's header, while keeping a single bounded read per file. */
export const MAX_HEADER_BLOCKS = 10;
const FITS_BLOCK = 2880;

/** Used when neither the header nor the capture sidecar gives an exposure —
 *  kept identical to the existing integration stats so totals agree. */
export const DEFAULT_EXPOSURE_SEC = 10;

/** Upper bound for a goal: 1000 hours. Anything above is a typo. */
export const MAX_GOAL_SEC = 1000 * 3600;
/** Filter names are short labels; this only stops abuse. */
export const MAX_FILTER_NAME_LENGTH = 64;

/** The "no filter" bucket: OSC cameras without a wheel, or frames whose header
 *  and sidecar carry no filter at all. Stored as '' in the database; exposed
 *  as `null` by the API. */
export const NO_FILTER = '';

// ─── Filter names ────────────────────────────────────────────────────────────

/** Built-in aliases, matched on a key with case, spaces, hyphens and
 *  underscores removed. Deliberately conservative: only spellings that cannot
 *  mean two different filters. Bandwidth variants ("Ha 3nm" vs "Ha 7nm") are
 *  left alone on purpose — merging them is the user's call, via a user alias. */
const BUILTIN_ALIASES: Record<string, string> = {
  ha: 'Ha', halpha: 'Ha', 'hα': 'Ha', hydrogenalpha: 'Ha',
  hb: 'Hb', hbeta: 'Hb', 'hβ': 'Hb',
  oiii: 'OIII', o3: 'OIII',
  sii: 'SII', s2: 'SII',
  l: 'L', lum: 'L', luminance: 'L',
  r: 'R', red: 'R',
  g: 'G', green: 'G',
  b: 'B', blue: 'B',
};

/** Raw values that mean "no filter". */
const NO_FILTER_KEYS = new Set(['', 'none', 'nofilter', 'na', 'n/a', 'null']);

function aliasKey(name: string): string {
  return name.toLowerCase().replace(/[\s\-_]+/g, '');
}

/** Collapse whitespace and trim, without changing case. */
function cleanFilterName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

/**
 * Canonical filter name for a raw FITS/sidecar value, or NO_FILTER.
 * User aliases win over built-ins; unknown names come back cleaned but
 * otherwise as written.
 */
export function normalizeFilterName(
  raw: string | null | undefined,
  userAliases: ReadonlyMap<string, string> = new Map(),
): string {
  if (raw === null || raw === undefined) return NO_FILTER;
  const cleaned = cleanFilterName(String(raw));
  const key = aliasKey(cleaned);
  if (NO_FILTER_KEYS.has(key)) return NO_FILTER;

  const user = userAliases.get(cleaned.toLowerCase());
  if (user !== undefined) return cleanFilterName(user);

  return BUILTIN_ALIASES[key] ?? cleaned;
}

export interface FilterAlias {
  alias: string;
  canonical: string;
}

const aliasStmts = {
  all: db.prepare<[], FilterAlias>('SELECT alias, canonical FROM filterAliases ORDER BY alias COLLATE NOCASE'),
  clear: db.prepare('DELETE FROM filterAliases'),
  insert: db.prepare('INSERT OR REPLACE INTO filterAliases (alias, canonical) VALUES (?, ?)'),
};

export function getFilterAliases(): FilterAlias[] {
  return aliasStmts.all.all();
}

/** Lower-cased alias → canonical, the shape normalizeFilterName expects. */
export function getFilterAliasMap(): Map<string, string> {
  return new Map(getFilterAliases().map(a => [a.alias.toLowerCase(), a.canonical]));
}

/** Replace the whole alias list. Entries are cleaned; empty or self-mapping
 *  entries are dropped. Throws on names over MAX_FILTER_NAME_LENGTH. */
export function setFilterAliases(aliases: FilterAlias[]): FilterAlias[] {
  const cleaned: FilterAlias[] = [];
  for (const a of aliases) {
    const alias = cleanFilterName(a.alias);
    const canonical = cleanFilterName(a.canonical);
    if (!alias || !canonical) continue;
    if (alias.length > MAX_FILTER_NAME_LENGTH || canonical.length > MAX_FILTER_NAME_LENGTH) {
      throw new RangeError(`Filter names are limited to ${MAX_FILTER_NAME_LENGTH} characters`);
    }
    if (alias.toLowerCase() === canonical.toLowerCase()) continue;
    cleaned.push({ alias, canonical });
  }
  db.transaction(() => {
    aliasStmts.clear.run();
    for (const a of cleaned) aliasStmts.insert.run(a.alias, a.canonical);
  })();
  invalidateIntegrationProgress();
  return getFilterAliases();
}

// ─── Header reading + cache ──────────────────────────────────────────────────

export interface SubFrameHeaderValues {
  rawFilter: string | null;
  exposureSec: number | null;
}

type FitsValues = ReturnType<typeof parseFitsHeader>['values'];

function headerValuesOf(buf: Buffer, bytesRead: number): FitsValues | null {
  // Only whole cards: parseFitsHeader bails on a short tail, and a file
  // shorter than one block is not a FITS file worth counting.
  if (bytesRead < FITS_BLOCK) return null;
  return parseFitsHeader(buf.subarray(0, bytesRead - (bytesRead % 80))).values;
}

function subFrameValuesOf(values: FitsValues): SubFrameHeaderValues {
  const filter = values['FILTER'];
  const exp = values['EXPTIME'] ?? values['EXPOSURE'];
  const expNum = typeof exp === 'number' ? exp : Number.parseFloat(String(exp ?? ''));
  // A DWARF's renamed filter ("Duo-Band", now "HO") is read under its current name.
  const rawFilter = filter === undefined || filter === null ? null : String(filter);
  return {
    rawFilter: rawFilter !== null && isDwarfHeader(values) ? dwarfFilterName(rawFilter) : rawFilter,
    exposureSec: Number.isFinite(expNum) && expNum > 0 ? expNum : null,
  };
}

/** Every header value of one FITS file, read without blocking the server. Null when it can't be read. */
export async function readFitsValues(absPath: string): Promise<FitsValues | null> {
  let file: fs.promises.FileHandle | null = null;
  try {
    file = await fs.promises.open(absPath, 'r');
    const buf = Buffer.alloc(FITS_BLOCK * MAX_HEADER_BLOCKS);
    const { bytesRead } = await file.read(buf, 0, buf.length, 0);
    return headerValuesOf(buf, bytesRead);
  } catch {
    return null;
  } finally {
    await file?.close().catch(() => { /* already closed */ });
  }
}

/** Read FILTER and exposure from a FITS file, across up to MAX_HEADER_BLOCKS
 *  header blocks. Returns null when the file can't be read. */
export function readSubFrameHeader(absPath: string): SubFrameHeaderValues | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(absPath, 'r');
    const buf = Buffer.alloc(FITS_BLOCK * MAX_HEADER_BLOCKS);
    const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
    const values = headerValuesOf(buf, bytesRead);
    return values && subFrameValuesOf(values);
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch { /* already closed */ }
    }
  }
}

interface HeaderCacheRow extends SubFrameHeaderValues {
  relPath: string;
  bytes: number;
  mtimeMs: number;
}

const cacheStmts = {
  get: db.prepare<[string], HeaderCacheRow>(
    'SELECT relPath, bytes, mtimeMs, rawFilter, exposureSec FROM subFrameHeaderCache WHERE relPath = ?',
  ),
  put: db.prepare(
    `INSERT OR REPLACE INTO subFrameHeaderCache (relPath, bytes, mtimeMs, rawFilter, exposureSec, cachedAt)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ),
};

/** Header values for a library file, from the cache when size and mtime still
 *  match, otherwise read from disk and cached. Null when the file is gone or
 *  unreadable. */
export function getSubFrameHeader(relPath: string): SubFrameHeaderValues | null {
  const resolved = resolveLibraryFile(relPath);
  if (!resolved) return null;
  // The index row answers for size and time when it has them, so a cached header costs no disk call at all.
  const row = getLibraryFileRow(relPath);
  let stat: { size: number; mtimeMs: number } | undefined = row && row.missingSince === null ? rowStat(row) : undefined;
  if (!stat) {
    try {
      stat = fs.statSync(resolved.abs);
    } catch {
      return null;
    }
  }
  const mtimeMs = Math.floor(stat.mtimeMs);
  const cached = cacheStmts.get.get(relPath);
  if (cached && cached.bytes === stat.size && cached.mtimeMs === mtimeMs) {
    return { rawFilter: cached.rawFilter, exposureSec: cached.exposureSec };
  }
  const values = readSubFrameHeader(resolved.abs);
  if (!values) return null;
  cacheStmts.put.run(relPath, stat.size, mtimeMs, values.rawFilter, values.exposureSec, new Date().toISOString());
  return values;
}

/** Longest stretch of cache lookups before other requests get a turn. */
const HEADER_LOOKUP_SLICE_MS = 15;

/**
 * `getSubFrameHeader` for many files, and the only form to use for a whole
 * object or night: a header the cache lacks is read with async I/O, so a slow
 * network share delays this caller and nobody else. Null for a file that is
 * gone or unreadable.
 */
export async function readSubFrameHeaders(relPaths: Iterable<string>): Promise<Map<string, SubFrameHeaderValues | null>> {
  const out = new Map<string, SubFrameHeaderValues | null>();
  let sliceStart = performance.now();
  for (const relPath of relPaths) {
    if (performance.now() - sliceStart >= HEADER_LOOKUP_SLICE_MS) {
      await new Promise<void>(resolve => setImmediate(resolve));
      sliceStart = performance.now();
    }
    out.set(relPath, await subFrameHeaderAsync(relPath));
  }
  return out;
}

async function subFrameHeaderAsync(relPath: string): Promise<SubFrameHeaderValues | null> {
  const resolved = resolveLibraryFile(relPath);
  if (!resolved) return null;
  const row = getLibraryFileRow(relPath);
  const stat = (row && row.missingSince === null ? rowStat(row) : undefined)
    ?? await fs.promises.stat(resolved.abs).catch(() => null);
  if (!stat) return null;
  const mtimeMs = Math.floor(stat.mtimeMs);
  const cached = cacheStmts.get.get(relPath);
  if (cached && cached.bytes === stat.size && cached.mtimeMs === mtimeMs) {
    return { rawFilter: cached.rawFilter, exposureSec: cached.exposureSec };
  }
  const fits = await readFitsValues(resolved.abs);
  if (!fits) return null;
  const values = subFrameValuesOf(fits);
  cacheStmts.put.run(relPath, stat.size, mtimeMs, values.rawFilter, values.exposureSec, new Date().toISOString());
  return values;
}

// ─── Goals ───────────────────────────────────────────────────────────────────

export interface IntegrationGoal {
  /** Canonical filter name, or null for the "no filter" bucket. */
  filter: string | null;
  goalSec: number;
}

const goalStmts = {
  forObject: db.prepare<[string], { filter: string; goalSec: number }>(
    'SELECT filter, goalSec FROM objectIntegrationGoals WHERE objectId = ? ORDER BY filter',
  ),
  clear: db.prepare('DELETE FROM objectIntegrationGoals WHERE objectId = ?'),
  insert: db.prepare(
    'INSERT OR REPLACE INTO objectIntegrationGoals (objectId, filter, goalSec, updatedAt) VALUES (?, ?, ?, ?)',
  ),
};

export function getIntegrationGoals(objectId: string): IntegrationGoal[] {
  return goalStmts.forObject.all(objectId).map(r => ({
    filter: r.filter === NO_FILTER ? null : r.filter,
    goalSec: r.goalSec,
  }));
}

/**
 * Replace every goal on an object. Filter names go through the same
 * normalization as frames, so a goal set on "H-alpha" lands on "Ha". A goal of
 * 0 removes that filter's goal. Throws RangeError on invalid input.
 */
export function setIntegrationGoals(objectId: string, goals: IntegrationGoal[]): IntegrationGoal[] {
  const aliases = getFilterAliasMap();
  const byFilter = new Map<string, number>();
  for (const g of goals) {
    if (g.filter !== null && String(g.filter).length > MAX_FILTER_NAME_LENGTH) {
      throw new RangeError(`Filter names are limited to ${MAX_FILTER_NAME_LENGTH} characters`);
    }
    if (!Number.isFinite(g.goalSec) || g.goalSec < 0 || g.goalSec > MAX_GOAL_SEC) {
      throw new RangeError(`goalSec must be between 0 and ${MAX_GOAL_SEC}`);
    }
    const filter = normalizeFilterName(g.filter, aliases);
    const sec = Math.round(g.goalSec);
    if (sec === 0) byFilter.delete(filter);
    else byFilter.set(filter, sec);
  }
  const now = new Date().toISOString();
  db.transaction(() => {
    goalStmts.clear.run(objectId);
    for (const [filter, sec] of byFilter) goalStmts.insert.run(objectId, filter, sec, now);
  })();
  invalidateIntegrationProgress();
  return getIntegrationGoals(objectId);
}

// ─── Breakdown ───────────────────────────────────────────────────────────────

export interface NightIntegration {
  /** Observing night (YYYY-MM-DD), or 'unknown' for subs with no capture date. */
  date: string;
  frames: number;
  exposureSec: number;
}

export interface FilterIntegration {
  /** Canonical filter name, or null for the "no filter" bucket. */
  filter: string | null;
  frames: number;
  exposureSec: number;
  /** Goal for this filter, or null when none is set. */
  goalSec: number | null;
  nights: NightIntegration[];
}

export interface IntegrationBreakdown {
  objectId: string;
  totalFrames: number;
  totalExposureSec: number;
  /** Subs listed in the library but unreadable right now (missing linked
   *  file, permission error). Not counted in the totals. */
  unreadableFrames: number;
  /** Filters with frames, then filters that only have a goal; each group
   *  sorted by name with the "no filter" bucket last. */
  filters: FilterIntegration[];
}

function isFits(fileName: string): boolean {
  return FITS_EXTENSIONS.has(path.extname(fileName).toLowerCase());
}

const objectStmts = {
  folder: db.prepare<[string], { folderName: string }>('SELECT folderName FROM libraryObjects WHERE objectId = ?'),
  allIds: db.prepare<[], { objectId: string }>('SELECT objectId FROM libraryObjects'),
  deletedSessions: db.prepare<[string], { date: string }>('SELECT date FROM libraryDeletedSessions WHERE objectId = ?'),
};

export interface SubFrameRef {
  /** Library-relative path (`<folder>/…` or `@src/<id>/…`), as fileResolver expects. */
  relPath: string;
  night: string;
}

/**
 * The light subs of an object, enumerated exactly like the observation cards
 * count them (getLocalObservations): managed files are walked off disk and
 * attributed through resolverFor (libraryFiles row when there is one, else
 * the filename), linked files come from their libraryFiles rows. Reading only
 * libraryFiles would miss managed subs that have no row (objects imported
 * before the per-file table, or files dropped in by hand), which made the
 * integration total disagree with the object's sub-frame count.
 */
export function listSubFrames(objectId: string): SubFrameRef[] {
  const out: SubFrameRef[] = [];
  for (const { relPath, fileName, night, role } of listObjectFiles(objectId)) {
    if (!isFits(fileName)) continue;
    if (role() !== 'sub' && parseFilename(fileName).type !== 'sub') continue;
    out.push({ relPath, night: night ?? 'unknown' });
  }
  return out;
}

/** Every file of an object, managed and linked, with its night. Files of a deleted night are left out. */
function* listObjectFiles(
  objectId: string,
): Generator<{ relPath: string; fileName: string; night: string | null; role: () => string | null }> {
  const deleted = new Set(objectStmts.deletedSessions.all(objectId).map(r => r.date));
  const kept = (night: string | null) => !deleted.has(night ?? 'unknown');

  const folderName = objectStmts.folder.get(objectId)?.folderName;
  if (folderName) {
    const objDir = path.join(getLibraryDir(), folderName);
    if (objectFolderPresent(objectId, objDir)) {
      const identity = resolverFor(objectId);
      for (const entry of listIndexedEntries(objectId, objDir, getObjectLayout(objectId))) {
        const night = identity.session(entry.relPath);
        if (kept(night)) {
          yield { relPath: `${folderName}/${entry.relPath}`, fileName: entry.fileName, night, role: () => identity.role(entry.relPath) };
        }
      }
    }
  }

  for (const row of getLibraryFilesForObject(objectId)) {
    if (!row.sourceId || row.missingSince) continue;
    const night = sessionDateForRow(row);
    if (kept(night)) yield { relPath: row.relPath, fileName: row.fileName, night, role: () => row.role };
  }
}

/** What the device's stacked files say went into each night, by filter: `Stacked_120_M31_10.0s_IRCUT_…`. The JPEG,
 *  FITS and thumbnail of one stack count once, as in the nights list (objectMedia.ts `stackTotals`). */
function stacksByNight(
  objectId: string,
  aliases: ReturnType<typeof getFilterAliasMap>,
): Map<string, Map<string, { frames: number; exposureSec: number }>> {
  const telescopes = new Map(getLibraryFilesForObject(objectId).map(r => [r.relPath, r.telescopeId]));
  const stacks = new Map<string, { night: string; fileName: string; filter: string; frames: number; exposureSec: number; telescopeId: string | null }>();
  for (const { relPath, fileName, night } of listObjectFiles(objectId)) {
    if (!night || night === 'unknown') continue;
    const parsed = parseFilename(fileName);
    if (parsed.type === 'sub' || parsed.isThumbnail || !parsed.frameCount) continue;
    const sec = exposureSeconds(parsed.exposure);
    if (sec === null) continue;
    stacks.set(relPath.slice(0, relPath.length - path.extname(relPath).length), {
      night, fileName, filter: normalizeFilterName(parsed.filter ?? null, aliases), frames: parsed.frameCount, exposureSec: sec,
      telescopeId: telescopes.get(relPath) ?? null,
    });
  }

  const out = new Map<string, Map<string, { frames: number; exposureSec: number }>>();
  for (const [s, frames] of creditStacks([...stacks.values()], stack => stack)) {
    let byName = out.get(s.night);
    if (!byName) out.set(s.night, byName = new Map());
    const total = byName.get(s.filter) ?? { frames: 0, exposureSec: 0 };
    total.frames += frames;
    total.exposureSec += frames * s.exposureSec;
    byName.set(s.filter, total);
  }
  return out;
}

/** A capture-sidecar value for a night, only when every run that night agrees. */
function unanimous<T>(values: (T | null)[]): T | null {
  const present = values.filter((v): v is T => v !== null && v !== undefined);
  if (present.length === 0) return null;
  return present.every(v => v === present[0]) ? present[0] : null;
}

function compareFilters(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
}

/** One breakdown for an object and its variants (a mosaic, a filter run). Goals are the ones set on `objectId`,
 *  which is where the object page saves them. */
function mergeBreakdowns(objectId: string, parts: IntegrationBreakdown[]): IntegrationBreakdown {
  const goals = new Map(getIntegrationGoals(objectId).map(g => [g.filter ?? NO_FILTER, g.goalSec]));
  const byFilter = new Map<string, Map<string, NightIntegration>>();
  for (const part of parts) {
    for (const f of part.filters) {
      const key = f.filter ?? NO_FILTER;
      const nights = byFilter.get(key) ?? new Map<string, NightIntegration>();
      byFilter.set(key, nights);
      for (const n of f.nights) {
        const sum = nights.get(n.date) ?? { date: n.date, frames: 0, exposureSec: 0 };
        nights.set(n.date, { date: n.date, frames: sum.frames + n.frames, exposureSec: sum.exposureSec + n.exposureSec });
      }
    }
  }
  for (const key of goals.keys()) if (!byFilter.has(key)) byFilter.set(key, new Map());

  const filters: FilterIntegration[] = [...byFilter].map(([key, nights]) => {
    const list = [...nights.values()].sort((a, b) => a.date.localeCompare(b.date));
    return {
      filter: key === NO_FILTER ? null : key,
      frames: list.reduce((s, n) => s + n.frames, 0),
      exposureSec: list.reduce((s, n) => s + n.exposureSec, 0),
      goalSec: goals.get(key) ?? null,
      nights: list,
    };
  });
  // Filters with frames first, then the ones that only have a goal, as for a single object.
  filters.sort((a, b) => Number(a.frames === 0) - Number(b.frames === 0) || compareFilters(a.filter, b.filter));
  return {
    objectId,
    totalFrames: parts.reduce((s, p) => s + p.totalFrames, 0),
    totalExposureSec: parts.reduce((s, p) => s + p.totalExposureSec, 0),
    unreadableFrames: parts.reduce((s, p) => s + p.unreadableFrames, 0),
    filters,
  };
}

/** Frames between event-loop yields in the async variant, which has every header in memory by then. */
const BREAKDOWN_YIELD_EVERY = 100;

/** Synchronous form, for callers that already run off the request path. */
export function getIntegrationBreakdown(objectId: string): IntegrationBreakdown {
  const steps = breakdownSteps(objectId);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/**
 * Same result without blocking the server: headers come from
 * `readSubFrameHeaders`, and the sums yield every BREAKDOWN_YIELD_EVERY frames. A big object with a cold header cache (3,000+ subs) used to block
 * every other request for 20+ seconds, which left the whole page unloadable.
 */
export async function getIntegrationBreakdownAsync(
  objectId: string,
  variantIds: readonly string[] = [objectId],
): Promise<IntegrationBreakdown> {
  if (variantIds.length > 1) {
    const parts: IntegrationBreakdown[] = [];
    for (const id of variantIds) parts.push(await getIntegrationBreakdownAsync(id));
    return mergeBreakdowns(objectId, parts);
  }
  // Taken before adding up, so a change made meanwhile leaves a fingerprint the next call does not match.
  const fingerprint = filterTotalsFingerprint(objectId);
  if (fingerprint) {
    const stored = storedTotals(objectId, 'filters', fingerprint);
    if (isBreakdown(stored, objectId)) return stored;
  }
  const headers = await readSubFrameHeaders(listSubFrames(objectId).map(f => f.relPath));
  // A file that arrived since then is left for the next call, not read here.
  const steps = breakdownSteps(objectId, relPath => headers.get(relPath) ?? null);
  for (;;) {
    const step = steps.next();
    if (step.done) {
      // Not with an unreadable header: the next call tries it again.
      if (fingerprint && step.value.unreadableFrames === 0) storeTotals(objectId, 'filters', fingerprint, step.value);
      return step.value;
    }
    await new Promise<void>(resolve => setImmediate(resolve));
  }
}

// ─── Integration per night (managed sub-frames only, GET /objects/:id/integration) ────────────────────────────────────

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

/** The object's folder (its saved folder name, else its id, as objects.ts
 *  `resolveContainedObjectDir`), or null when that would leave the library. */
function containedObjectDir(objectId: string): string | null {
  const root = path.resolve(getLibraryDir());
  const folderName = objectStmts.folder.get(objectId)?.folderName ?? objectId;
  if (!folderName || folderName === '.' || folderName === '..') return null;
  if (folderName.includes('/') || folderName.includes('\\') || path.basename(folderName) !== folderName) return null;
  const dir = path.resolve(root, folderName);
  return dir !== root && dir.startsWith(root + path.sep) ? dir : null;
}

type NightTotals = { date: string; frames: number; exposureSec: number };

// ─── Stored totals ───────────────────────────────────────────────────────────
// Both kinds of totals are kept in `objectIntegrationTotals` with a fingerprint of everything they were added up from,
// taken from the database alone. A read whose fingerprint matches is answered from the row; any change to the inputs
// changes the fingerprint, so nothing that changes files, sidecars, aliases or goals has to clear a row. A fingerprint
// is null when an input cannot be known without the disk (an object the index has not walked, a file whose size and
// time the index has not read), and then nothing is stored.

/** Raise when the way a kind of totals is added up changes, so every stored row of it is added up again. */
// 2: a DWARF's "Duo-Band" filter is read as "HO" (dwarfFilters.ts), so totals saved before add up again.
// 3: a `ms` exposure in a file name is thousandths of a second, not seconds.
const TOTALS_VERSION = { nights: 3, filters: 3 } as const;
type TotalsKind = keyof typeof TOTALS_VERSION;

const totalsStmts = {
  get: db.prepare<[string, string], { fingerprint: string; totals: string }>(
    'SELECT fingerprint, totals FROM objectIntegrationTotals WHERE objectId = ? AND kind = ?',
  ),
  put: db.prepare<[string, string, string, string, string]>(
    `INSERT INTO objectIntegrationTotals (objectId, kind, fingerprint, totals, computedAt) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(objectId, kind) DO UPDATE SET
       fingerprint = excluded.fingerprint, totals = excluded.totals, computedAt = excluded.computedAt`,
  ),
};

function storedTotals(objectId: string, kind: TotalsKind, fingerprint: string): unknown {
  const row = totalsStmts.get.get(objectId, kind);
  if (!row || row.fingerprint !== fingerprint) return null;
  try {
    return JSON.parse(row.totals) as unknown;
  } catch {
    return null;
  }
}

function storeTotals(objectId: string, kind: TotalsKind, fingerprint: string, totals: unknown): void {
  totalsStmts.put.run(objectId, kind, fingerprint, JSON.stringify(totals), new Date().toISOString());
}

function newFingerprint(kind: TotalsKind): crypto.Hash {
  return crypto.createHash('sha1').update(`${kind}\n${TOTALS_VERSION[kind]}\n${observingNightGroupingEnabled() ? 1 : 0}\n`);
}

const byPath = (a: { relPath: string }, b: { relPath: string }) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0);

/**
 * What the nightly totals depend on: each managed sub-frame's path, size and modification time as the library index
 * holds them, the folder, and the setting that decides a frame's night.
 */
function nightTotalsFingerprint(objDir: string, files: readonly IndexedEntry[]): string | null {
  const hash = newFingerprint('nights').update(`${objDir}\n`);
  for (const file of [...files].sort(byPath)) {
    if (!file.stat) return null;
    hash.update(`${file.relPath}\t${file.stat.size}\t${Math.floor(file.stat.mtimeMs)}\n`);
  }
  return hash.digest('hex');
}

const fingerprintStmts = {
  files: db.prepare<[string], { relPath: string; mtimeMs: number | null; missing: number } & Record<string, unknown>>(
    `SELECT relPath, fileName, role, captureDate, captureTime, sessionDateOverride, telescopeId, bytes, mtimeMs, sourceId,
            missingSince IS NOT NULL AS missing
       FROM libraryFiles WHERE objectId = ? ORDER BY relPath`,
  ),
  processedNights: db.prepare<[string], { date: string | null }>(
    'SELECT DISTINCT date FROM sessionProcessedImages WHERE objectId = ? ORDER BY date',
  ),
};

/**
 * What the per-filter totals (`breakdownSteps`) depend on, all read from the database: every file row of the object,
 * managed and linked (path, night, role, telescope, size, time), the folder and layout, deleted nights, the capture
 * sidecars, the nights with a processed picture, the filter aliases and the goals.
 */
function filterTotalsFingerprint(objectId: string): string | null {
  if (!isObjectIndexed(objectId)) return null;
  const hash = newFingerprint('filters');
  hash.update(JSON.stringify([
    objectStmts.folder.get(objectId)?.folderName ?? null,
    getObjectLayout(objectId),
    indexedFolderExists(objectId),
  ]));
  for (const row of fingerprintStmts.files.all(objectId)) {
    if (row.mtimeMs === null && !row.missing) return null;
    hash.update(`${JSON.stringify(row)}\n`);
  }
  hash.update(JSON.stringify(objectStmts.deletedSessions.all(objectId).map(r => r.date).sort()));
  hash.update(JSON.stringify(getCaptureInfoForObject(objectId)));
  hash.update(JSON.stringify(fingerprintStmts.processedNights.all(objectId)));
  hash.update(JSON.stringify([...getFilterAliasMap()].sort()));
  hash.update(JSON.stringify(getIntegrationGoals(objectId)));
  return hash.digest('hex');
}

function isNightTotals(value: unknown): value is { totalFrames: number; totalExposureSec: number; sessions: NightTotals[] } {
  const v = value as { totalFrames?: unknown; totalExposureSec?: unknown; sessions?: unknown } | null;
  return !!v && typeof v.totalFrames === 'number' && typeof v.totalExposureSec === 'number' && Array.isArray(v.sessions);
}

function isBreakdown(value: unknown, objectId: string): value is IntegrationBreakdown {
  const v = value as Partial<IntegrationBreakdown> | null;
  return !!v && v.objectId === objectId && typeof v.totalFrames === 'number' && typeof v.totalExposureSec === 'number'
    && v.unreadableFrames === 0 && Array.isArray(v.filters);
}

/**
 * Frames and exposure per night for an object's managed sub-frames.
 *
 * Stored, not added up on each call. Adding them up reads every sub's FITS header (from the header cache, or the
 * file), and on a network-share library one object with a few thousand subs held the event loop for 15 seconds or
 * more, so every other request (telescope status included) timed out and the Mac app reported the server as
 * unreachable. The library shows these for many objects at once. Now the totals are kept in
 * `objectIntegrationTotals` with a fingerprint of the files they came from (`nightTotalsFingerprint`), and a call
 * whose fingerprint still matches is one query. Any change to the files (import, delete, move, a file copied in by
 * hand once the reconciler has seen it) changes the fingerprint, so the next call adds them up again, without
 * blocking, and stores the new totals. Totals with an unreadable header are not stored, so they are tried again.
 */
export async function getLocalIntegrationStats(objectId: string) {
  const empty = { objectId, totalFrames: 0, totalExposureSec: 0, totalFormatted: '0s', sessions: [] as NightTotals[] };
  const objDir = containedObjectDir(objectId);
  if (!objDir || !objectFolderPresent(objectId, objDir)) return empty;

  // Layout-aware: readdir at the object level sees
  // no files for a nested object, which made it report 0 frames and 0 s of
  // integration despite full per-session folders.
  const fitsFiles = listIndexedEntries(objectId, objDir, getObjectLayout(objectId)).filter(entry => {
    if (!/\.(fit|fits)$/i.test(entry.fileName)) return false;
    return parseFilename(entry.fileName).type === 'sub';
  });

  const fingerprint = nightTotalsFingerprint(objDir, fitsFiles);
  if (fingerprint) {
    const stored = storedTotals(objectId, 'nights', fingerprint);
    if (isNightTotals(stored)) return { objectId, ...stored, totalFormatted: formatDuration(stored.totalExposureSec) };
  }

  const libraryRoot = path.resolve(getLibraryDir());
  const sessionMap = new Map<string, { frames: number; exposureSec: number }>();
  let totalExposureSec = 0;
  let unreadable = 0;
  const relPathOf = (entry: { relPath: string }) =>
    path.relative(libraryRoot, path.join(objDir, entry.relPath)).split(path.sep).join('/');
  const headers = await readSubFrameHeaders(fitsFiles.map(relPathOf));

  for (const entry of fitsFiles) {
    const dateKey = sessionNightFor(parseFilename(entry.fileName)) || 'unknown';
    const header = headers.get(relPathOf(entry));
    if (!header) {
      unreadable++;
      continue;
    }
    // No invented exposure: a header without EXPTIME still counts as a frame,
    // but its time is unknown, so it adds nothing to the integration total.
    const session = sessionMap.get(dateKey) ?? { frames: 0, exposureSec: 0 };
    session.frames++;
    if (header.exposureSec !== null) {
      session.exposureSec += header.exposureSec;
      totalExposureSec += header.exposureSec;
    }
    sessionMap.set(dateKey, session);
  }

  const sessions = Array.from(sessionMap.entries())
    .map(([date, s]) => ({ date, ...s }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const totals = { totalFrames: fitsFiles.length, totalExposureSec: Math.round(totalExposureSec), sessions };
  if (fingerprint && unreadable === 0) storeTotals(objectId, 'nights', fingerprint, totals);
  return { objectId, ...totals, totalFormatted: formatDuration(totalExposureSec) };
}

/**
 * Work out and store the nightly and per-filter totals of the given objects (default: all), so no page waits for them. The
 * post-import pipeline's `integration-totals` stage, after the headers it adds up. An object whose files did not
 * change costs one index query, so the library-wide sweep is cheap.
 */
export async function refreshIntegrationTotals(objectIds?: Iterable<string>): Promise<{ objects: number }> {
  const ids = objectIds ? [...objectIds] : objectStmts.allIds.all().map(r => r.objectId);
  let objects = 0;
  for (const objectId of ids) {
    try {
      await getLocalIntegrationStats(objectId);
      await getIntegrationBreakdownAsync(objectId);
      objects++;
    } catch (err) {
      console.warn('[integration-totals]', objectId, '-', err instanceof Error ? err.message : err);
    }
    await new Promise<void>(resolve => setImmediate(resolve));
  }
  return { objects };
}

/** Single-flight: the boot sweep and a post-import warm never read the same
 *  headers twice in parallel. */
let warmingHeaders = false;

/**
 * Read and persist the FITS header of every sub-frame of the given objects
 * (default: all), so the first visit to an object page is a table lookup
 * rather than thousands of file reads. Idempotent: `readSubFrameHeaders` skips
 * any file whose size and mtime still match its cached row, and never blocks.
 */
export async function warmSubFrameHeaders(objectIds?: Iterable<string>): Promise<{ objects: number; frames: number }> {
  if (warmingHeaders) return { objects: 0, frames: 0 };
  warmingHeaders = true;
  let objects = 0;
  let frames = 0;
  try {
    const ids = objectIds
      ? [...objectIds]
      : objectStmts.allIds.all().map(r => r.objectId);
    for (const objectId of ids) {
      try {
        frames += (await readSubFrameHeaders(listSubFrames(objectId).map(f => f.relPath))).size;
        objects++;
      } catch (err) {
        console.warn('[integration-warm]', objectId, '-', err instanceof Error ? err.message : err);
      }
      await new Promise<void>(resolve => setImmediate(resolve));
    }
  } finally {
    warmingHeaders = false;
  }
  return { objects, frames };
}

function* breakdownSteps(
  objectId: string,
  headerOf: (relPath: string) => SubFrameHeaderValues | null = getSubFrameHeader,
): Generator<void, IntegrationBreakdown, void> {
  const aliases = getFilterAliasMap();

  // Night-level fallbacks from capture sidecars (Dwarf/SeeStar shotsInfo etc.)
  const captureByNight = new Map<string, { filter: string | null; exposureSec: number | null; totalSec: number | null; frames: number | null }>();
  {
    const grouped = new Map<string, { filters: (string | null)[]; exposures: (number | null)[] }>();
    const captureRows = getCaptureInfoForObject(objectId);
    for (const row of captureRows) {
      if (!row.sessionDate) continue;
      const g = grouped.get(row.sessionDate) ?? { filters: [], exposures: [] };
      g.filters.push(row.filter);
      g.exposures.push(row.exposureSec);
      grouped.set(row.sessionDate, g);
    }
    for (const [date, g] of grouped) {
      const summary = summarizeSessionCapture(captureRows.filter(r => r.sessionDate === date));
      captureByNight.set(date, {
        filter: unanimous(g.filters), exposureSec: unanimous(g.exposures),
        totalSec: summary?.integrationSec ?? null, frames: summary?.framesStacked ?? null,
      });
    }
  }

  const byFilter = new Map<string, Map<string, NightIntegration>>();
  let totalFrames = 0;
  let totalExposureSec = 0;
  let unreadableFrames = 0;

  const add = (filter: string, night: string, frames: number, exposureSec: number) => {
    let nights = byFilter.get(filter);
    if (!nights) {
      nights = new Map();
      byFilter.set(filter, nights);
    }
    const n = nights.get(night) ?? { date: night, frames: 0, exposureSec: 0 };
    n.frames += frames;
    n.exposureSec += exposureSec;
    nights.set(night, n);
    totalFrames += frames;
    totalExposureSec += exposureSec;
  };

  let sinceYield = 0;
  for (const { relPath, night } of listSubFrames(objectId)) {
    if (++sinceYield >= BREAKDOWN_YIELD_EVERY) {
      sinceYield = 0;
      yield;
    }
    const header = headerOf(relPath);
    if (!header) {
      unreadableFrames++;
      continue;
    }
    const capture = captureByNight.get(night);

    const filter = normalizeFilterName(header.rawFilter ?? capture?.filter ?? null, aliases);
    const exposureSec = header.exposureSec ?? capture?.exposureSec ?? DEFAULT_EXPOSURE_SEC;

    add(filter, night, 1, exposureSec);
  }

  // Sub-frames are often synced for only some nights, or only part of one. Where the device's own record of a night
  // (its sidecar, else its stacks) is longer than the sub-frames here, the difference counts too.
  // A night with no picture left counts nothing, as on the Nights tab.
  const stacks = stacksByNight(objectId, aliases);
  const pictured = captureByNight.size > 0 ? picturedNights(objectId) : new Set<string>();
  const recordedNights = new Set([...stacks.keys(), ...[...captureByNight.keys()].filter(n => pictured.has(n))]);
  for (const night of recordedNights) {
    const capture = captureByNight.get(night);
    const subsOf = (filter: string) => byFilter.get(filter)?.get(night);
    let subFrames = 0;
    let subSec = 0;
    for (const filter of byFilter.keys()) {
      subFrames += subsOf(filter)?.frames ?? 0;
      subSec += subsOf(filter)?.exposureSec ?? 0;
    }

    const fromStacks = [...(stacks.get(night) ?? [])];
    const recorded: [string, { frames: number; exposureSec: number }][] =
      capture?.totalSec != null
        ? [[normalizeFilterName(capture.filter, aliases), { frames: capture.frames ?? 0, exposureSec: capture.totalSec }]]
        : fromStacks;
    const recordedSec = recorded.reduce((n, [, r]) => n + r.exposureSec, 0);
    const recordedFrames = recorded.reduce((n, [, r]) => n + r.frames, 0);
    const subs = subFrames > 0 ? { frames: subFrames, exposureSec: subSec } : null;
    if (longerRecord(subs, { frames: recordedFrames, exposureSec: recordedSec }) !== 'recorded') continue;
    const extraSec = recordedSec - subSec;

    // Split what is missing over the filters the record says are short, so a two-filter night stays two filters.
    const short = recorded
      .map(([filter, r]) => ({ filter, sec: Math.max(0, r.exposureSec - (subsOf(filter)?.exposureSec ?? 0)) }))
      .filter(s => s.sec > 0);
    const shortSec = short.reduce((n, s) => n + s.sec, 0);
    let framesLeft = Math.max(0, recordedFrames - subFrames);
    const extraFrames = framesLeft;
    short.forEach((s, i) => {
      const share = s.sec / shortSec;
      const frames = i === short.length - 1 ? framesLeft : Math.round(extraFrames * share);
      framesLeft -= frames;
      add(s.filter, night, frames, extraSec * share);
    });
  }

  const goals = new Map(getIntegrationGoals(objectId).map(g => [g.filter ?? NO_FILTER, g.goalSec]));

  const withFrames: FilterIntegration[] = [];
  for (const [filter, nights] of byFilter) {
    const nightList = [...nights.values()]
      .map(n => ({ ...n, exposureSec: Math.round(n.exposureSec) }))
      .sort((a, b) => a.date.localeCompare(b.date));
    withFrames.push({
      filter: filter === NO_FILTER ? null : filter,
      frames: nightList.reduce((s, n) => s + n.frames, 0),
      exposureSec: nightList.reduce((s, n) => s + n.exposureSec, 0),
      goalSec: goals.get(filter) ?? null,
      nights: nightList,
    });
  }
  withFrames.sort((a, b) => compareFilters(a.filter, b.filter));

  const goalOnly: FilterIntegration[] = [];
  for (const [filter, goalSec] of goals) {
    if (byFilter.has(filter)) continue;
    goalOnly.push({ filter: filter === NO_FILTER ? null : filter, frames: 0, exposureSec: 0, goalSec, nights: [] });
  }
  goalOnly.sort((a, b) => compareFilters(a.filter, b.filter));

  return {
    objectId,
    totalFrames,
    totalExposureSec: Math.round(totalExposureSec),
    unreadableFrames,
    filters: [...withFrames, ...goalOnly],
  };
}

// ─── Remaining time across objects (Planner / Wishlist) ─────────────────────

export interface FilterRemaining {
  /** Canonical filter name, or null for the "no filter" bucket. */
  filter: string | null;
  goalSec: number;
  exposureSec: number;
  /** goalSec − exposureSec, floored at 0. */
  remainingSec: number;
}

export interface ObjectIntegrationProgress {
  objectId: string;
  /** Filters with a goal, in the same order as the breakdown. */
  filters: FilterRemaining[];
  /** True when every goal on the object is reached. */
  complete: boolean;
}

const goalObjectsStmt = db.prepare<[], { objectId: string }>(
  'SELECT DISTINCT objectId FROM objectIntegrationGoals ORDER BY objectId',
);

/**
 * Progress toward goals for every object that has at least one, for the
 * Planner and Wishlist ("4h left D2"). Objects without goals are left out, so
 * the list stays small. Header reads go through the per-file cache, so after
 * the first visit of each object this only stats files.
 */
/** Library, Planner and Wishlist all ask for this on load, so a short memo, shared while it is still being worked out,
 *  keeps a burst of page loads from repeating it. Goal and alias edits drop it at once. */
const PROGRESS_MEMO_MS = 30_000;
let progressMemo: { at: number; value: Promise<ObjectIntegrationProgress[]> } | null = null;

export function invalidateIntegrationProgress(): void {
  progressMemo = null;
}

export function getIntegrationProgressForGoalObjects(): Promise<ObjectIntegrationProgress[]> {
  if (progressMemo && Date.now() - progressMemo.at < PROGRESS_MEMO_MS) return progressMemo.value;
  const memo = { at: Date.now(), value: computeIntegrationProgressForGoalObjects() };
  progressMemo = memo;
  // The 30 s count from the answer, and a failure is not kept.
  memo.value.then(
    () => { memo.at = Date.now(); },
    () => { if (progressMemo === memo) progressMemo = null; },
  );
  return memo.value;
}

async function computeIntegrationProgressForGoalObjects(): Promise<ObjectIntegrationProgress[]> {
  const out: ObjectIntegrationProgress[] = [];
  for (const { objectId } of goalObjectsStmt.all()) {
    const filters: FilterRemaining[] = (await getIntegrationBreakdownAsync(objectId)).filters
      .filter((f): f is FilterIntegration & { goalSec: number } => f.goalSec !== null)
      .map(f => ({
        filter: f.filter,
        goalSec: f.goalSec,
        exposureSec: f.exposureSec,
        remainingSec: Math.max(0, f.goalSec - f.exposureSec),
      }));
    if (filters.length === 0) continue;
    out.push({ objectId, filters, complete: filters.every(f => f.remainingSec === 0) });
  }
  return out;
}
