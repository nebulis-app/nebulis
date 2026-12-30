/**
 * Library — observation/session domain.
 *
 * Per-session queries (file lists, calendar entries, detail pages), session
 * mutations (delete/move), telescope reassignment, and historical weather
 * backfill from Open-Meteo.
 */
import fs from 'fs';
import path from 'path';
import { deletedFileKey } from './importPlan.js';
import { getLibraryDir } from '../libraryPath.js';
import { LINKED_SOURCE_DIR_NAME } from './archiveFolders.js';
import { resolveLibraryFile } from './fileResolver.js';
import { ownerKeysWithVersions } from './imageVersions.js';
import db from '../db.js';
import { moveFileAcrossDevices } from './moveFile.js';
import { forEachAtOnce, moveToLibraryTrash, removeFile, removeFolder } from './libraryTrash.js';
import {
  parseFilename,
  getFileCategory,
  isRealFile,
  isSidecarFile,
  sessionNightFor,
  rolloverDateUnconditional,
  exposureSeconds,
  type FileCategory,
  nightTimes,
} from '../telescopeFiles.js';
import { getNote, getNotesForObject, moveNote } from '../notes.js';
import { openMeteoHourly } from '../openMeteo.js';
import { addDaysToDateKey } from '../timezone.js';
import { FITS_THUMBNAIL_PIPELINE_VERSION } from '../fitsThumbnail.js';
import { TIFF_THUMBNAIL_PIPELINE_VERSION } from '../tiffThumbnail.js';
import {
  stmts,
  getFolderName,
  resolveCatalogMeta,
  resolveContainedObjectDir,
  LIBRARY_API_BASE,
  retainSessions,
  sharesFolder,
  syncProcessingStatus,
} from './objects.js';
import {
  resolverFor,
  deleteLibraryFileRow,
  getLibraryFileRow,
  moveLibraryFileRow,
  writeObjectManifest,
  dominantTelescopeForSession,
  dominantTelescopeByDate,
  getLibraryFilesForObject,
  type LibraryFileRow,
  countLibraryFilesForObject,
  sessionDateForRow,
} from './libraryFiles.js';
import { recordDepartedStacks } from './departedStacks.js';
import { objectNights as nightRecordsOf, type NightRecord } from './nightRecord.js';
import { picturedNights, picturedNightsByObject, storePicturedNights } from './picturedNights.js';
import { objectFingerprint, readStored, store } from './storedTotals.js';
import { takeTurns } from '../takeTurns.js';
import { sameFileBytesSync } from './existingCopy.js';
import { dropImageFavorites } from './favorites.js';
import { listObjectFiles, getObjectLayout, setObjectLayout } from './libraryLayout.js';
import { PARSER_VERSION, factsOf, isObjectIndexed, listIndexedEntries, objectFolderPresent, rowStat } from './libraryIndex.js';
import { isEmptyFits } from '../fitsIntegrity.js';
import {
  collectFitsFocalCandidates,
  fileCameraForSession,
  fitsFocalForSession,
  opticalConfigsByProfile,
  resolveSessionOptics,
  rigKey,
  setSessionOpticalConfig,
} from './sessionOptics.js';
import { isRenderableProcessedName, processedVersionStamp } from './processed.js';
import {
  isDwarfInternalArtifact,
  isDwarfDeviceStackPreview,
  isDwarfMasterStack,
  isDwarfRollingStack,
} from './importFilter.js';
import {
  deleteCaptureInfoForSession,
  getCaptureInfoForObject,
  getCaptureInfoForSession,
  summarizeSessionCapture,
  type CaptureInfoRow,
} from './captureInfo.js';
import { getAllProfiles } from '../telescopes.js';
import { type ObservingSite } from '../observingSites.js';
import { siteTimeZone } from '../siteTimeZone.js';
import { sessionLocation, resolvedFromFiles, type SessionLocation } from './sessionLocation.js';

// ─── Session weather ────────────────────────────────────────────────────────

import type { SessionWeather } from '../types/session.js';
import { isLibraryBusy } from '../libraryBusy.js';
import { forgetBorrowedScaleMetrics, forgetDeletedFrames } from '../frameAnalysis/cache.js';
export type { SessionWeather };

/**
 * URL of a FITS file's server-rendered picture.
 *
 * `t` is the file's mtime. The route serves the JPEG with a day-long `Cache-Control`, and the render's
 * own name carries no content stamp, so without this a client that had already loaded a frame would
 * keep the picture it saw before the file was re-downloaded over itself. `v` only moves when the
 * rendering pipeline changes, so it cannot cover a new frame arriving under the same name. The route
 * ignores `t`; it is there to make the URL change when the pixels do.
 */
function fitsPreviewUrl(libPath: string, mtimeMs: number, size: 'thumb' | 'preview' = 'thumb'): string {
  const tier = size === 'preview' ? '&size=preview' : '';
  return `${LIBRARY_API_BASE}/fits-thumbnail?v=${FITS_THUMBNAIL_PIPELINE_VERSION}&t=${Math.round(mtimeMs)}${tier}&path=${encodeURIComponent(libPath)}`;
}

/**
 * Fetch historical weather for a date from Open-Meteo's archive API.
 * Returns average conditions during nighttime hours (8 PM – 4 AM) for the date.
 * Returns null if the site has no coordinates or the API call fails.
 *
 * `site` is where this *specific session* was captured from (see
 * sessionLocation.ts), not necessarily the currently-active site. Weather is
 * historical fact about where the telescope was, and must stay correct even
 * after the user switches which site the planner points at. It may be a
 * transient site carrying coordinates the capture files recorded.
 */
/**
 * Indices of the hourly samples that fall in the observing-night window
 * (20:00 through 03:59 local). Open-Meteo is queried with `timezone=auto`, so
 * each `hourly.time[i]` is a naive local timestamp at the site itself: read the
 * hour lexically from the string. `new Date(t).getHours()` would reinterpret
 * that naive value in the server's timezone, so a server in UTC scoring a
 * session in America/Denver would average the wrong 8 hours.
 *
 * Pass `nightDate` (the session's observing-night key, YYYY-MM-DD) whenever the
 * response can span more than one calendar day, which is the normal case: the
 * window is the two days the night actually spans, so 20:00-23:59 of
 * `nightDate` plus 00:00-03:59 of `nightDate + 1`. Without the date check, a
 * two-day response selects BOTH days' small hours and BOTH days' evenings, and
 * a single-day response silently substitutes the PREVIOUS night's 00:00-03:59
 * (the session's own post-midnight half was never fetched at all).
 *
 * Falls back to every hour when nothing lands in the window (e.g. a polar
 * day where the API returned an unexpected slice).
 */
export function nightHourIndices(times: string[], nightDate?: string): number[] {
  const endDate = nightDate ? addDaysToDateKey(nightDate, 1) : null;
  const inWindow = times
    .map((t, i) => {
      const hh = Number(t.split('T')[1]?.slice(0, 2));
      return { date: t.slice(0, 10), hour: Number.isFinite(hh) ? hh : -1, i };
    })
    .filter(({ date, hour }) => {
      if (endDate) {
        return (date === nightDate && hour >= 20) || (date === endDate && hour >= 0 && hour <= 3);
      }
      return hour >= 20 || (hour >= 0 && hour <= 3);
    })
    .map(({ i }) => i);
  return inWindow.length > 0 ? inWindow : times.map((_, i) => i);
}

const WEATHER_VARS = [
  'cloud_cover', 'relative_humidity_2m', 'temperature_2m', 'dew_point_2m',
  'wind_speed_10m', 'visibility', 'precipitation_probability',
] as const;

/**
 * Average one variable's samples over the observing-night hours, rounded to one
 * decimal. Null when the window has no non-null samples.
 */
function avgOverNight(samples: Array<number | null> | undefined, nightIndices: number[]): number | null {
  if (!samples || samples.length === 0) return null;
  const vals = nightIndices.map(i => samples[i]).filter((v): v is number => v != null);
  if (vals.length === 0) return null;
  return Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10;
}

async function fetchSessionWeather(date: string, site: ObservingSite): Promise<SessionWeather | null> {
  const lat = site.latitude;
  const lon = site.longitude;
  if (lat == null || lon == null) return null;

  // Archive API covers past dates, forecast API covers recent ones (< ~5 days).
  const daysDiff = (Date.now() - new Date(date + 'T12:00:00Z').getTime()) / 86_400_000;

  try {
    // `date` is the observing night, so the darkness it describes runs past
    // local midnight into the NEXT calendar day. Request both days: fetching
    // only `date` meant the 00:00-03:59 half of "the night" was actually the
    // previous night's morning, 24 hours off.
    const nextDate = addDaysToDateKey(date, 1);
    const data = await openMeteoHourly(lat, lon, {
      vars: [...WEATHER_VARS],
      startDate: date,
      endDate: nextDate,
      archive: daysDiff > 5,
    });
    if (!data || data.time.length === 0) return null;

    const night = nightHourIndices(data.time, date);
    const avg = (v: (typeof WEATHER_VARS)[number]) => avgOverNight(data.series[v], night);

    return {
      temperature: avg('temperature_2m'),
      cloudCover: avg('cloud_cover'),
      humidity: avg('relative_humidity_2m'),
      windSpeed: avg('wind_speed_10m'),
      dewPoint: avg('dew_point_2m'),
      visibility: avg('visibility'),
      precipProb: avg('precipitation_probability'),
    };
  } catch {
    return null;
  }
}

/**
 * Fetch and store weather for one session, if it is missing or was fetched at a
 * different location than the session now resolves to. The single primitive
 * every other backfill path is built from (FC-4: this and the plural version
 * were byte-identical bodies).
 */
async function backfillOneSession(objectId: string, date: string): Promise<void> {
  if (date === 'unknown') return;
  const row = stmts.getSession.get(objectId, date);
  if (!row) return;
  const location = sessionLocation(objectId, date);
  if (row.temperature != null && !weatherIsStale(row, location)) return;
  const weather = await fetchSessionWeather(date, location.site);
  if (weather) {
    stmts.setSessionWeather.run(
      weather.temperature, weather.cloudCover, weather.humidity,
      weather.windSpeed, weather.dewPoint, weather.visibility, weather.precipProb,
      location.lat, location.lon,
      objectId, date,
    );
  }
}

// ─── Bounded, deduped weather-backfill queue ────────────────────────────────
// FC-3: the per-import backfill used to run N sequential 10 s-timeout fetches
// inside the import-completion loop — a 25-night object on a slow archive API
// blocked the thumbnail pre-warm and the final status flip for minutes. The
// boot-time backfill did the same across the whole library. Both now feed one
// queue, drained a few at a time, off every critical path.

const WEATHER_CONCURRENCY = 3;
const weatherQueue: Array<{ objectId: string; date: string }> = [];
const weatherQueued = new Set<string>();
let weatherDraining = false;

async function drainWeatherQueue(): Promise<void> {
  if (weatherDraining) return;
  weatherDraining = true;
  try {
    await Promise.all(Array.from({ length: WEATHER_CONCURRENCY }, async () => {
      for (;;) {
        const job = weatherQueue.shift();
        if (!job) return;
        try {
          await backfillOneSession(job.objectId, job.date);
        } catch (err) {
          console.warn(`[weather] backfill ${job.objectId} ${job.date} failed:`, err instanceof Error ? err.message : err);
        } finally {
          weatherQueued.delete(`${job.objectId}|${job.date}`);
        }
      }
    }));
  } finally {
    weatherDraining = false;
    if (weatherQueue.length > 0) void drainWeatherQueue();
  }
}

/**
 * Queue every stale/missing session of an object for a background weather
 * fetch. Fire-and-forget: returns immediately, deduped by object+date so the
 * boot backfill and a concurrent import don't fetch the same session twice.
 */
export function enqueueSessionWeatherBackfill(objectId: string): void {
  for (const row of stmts.getSessions.all(objectId)) {
    if (row.date === 'unknown') continue;
    const key = `${objectId}|${row.date}`;
    if (weatherQueued.has(key)) continue;
    weatherQueued.add(key);
    weatherQueue.push({ objectId, date: row.date });
  }
  void drainWeatherQueue();
}

/**
 * Fetch and store historical weather for all sessions of an object that don't
 * have it yet, awaited to completion. Kept for callers that need the write to
 * have happened before they return; the import paths use
 * `enqueueSessionWeatherBackfill` instead.
 */
export async function backfillSessionWeather(objectId: string): Promise<void> {
  const dates = stmts.getSessions.all(objectId).map(r => r.date).filter(d => d !== 'unknown');
  const queue = dates.slice();
  await Promise.all(Array.from({ length: WEATHER_CONCURRENCY }, async () => {
    for (;;) {
      const date = queue.shift();
      if (date === undefined) return;
      try { await backfillOneSession(objectId, date); }
      catch (err) { console.warn(`[weather] backfill ${objectId} ${date} failed:`, err instanceof Error ? err.message : err); }
    }
  }));
}

/**
 * Whether cached weather was fetched somewhere other than where the session now
 * resolves to, and so has to be re-fetched.
 *
 * A NULL `weatherLat` predates the columns. Those rows are re-fetched only when
 * the session now resolves from its own files: every fetch made before this
 * existed used a site's coordinates, so a session that now reads its location
 * out of its FITS headers necessarily has weather from the wrong place. Rows
 * still resolving to a site were already fetched at that site and are left
 * alone, which keeps an upgrade from re-fetching the entire library.
 */
function weatherIsStale(
  row: { weatherLat: number | null; weatherLon: number | null },
  location: SessionLocation,
): boolean {
  if (location.lat === null || location.lon === null) return false;
  if (row.weatherLat === null || row.weatherLon === null) return resolvedFromFiles(location);
  // Open-Meteo resolves to a grid cell, so only a real move matters. 0.01° is
  // about a kilometre, well inside one cell.
  return Math.abs(row.weatherLat - location.lat) > 0.01
    || Math.abs(row.weatherLon - location.lon) > 0.01;
}

/**
 * Fetch and store weather for exactly one session, awaited by the caller.
 *
 * Used right after a site retag: `reassignSessionSite` nulls that one
 * session's weather columns, and the route used to fire `backfillSessionWeather`
 * (which walks every session of the object still missing weather) in the
 * background and respond immediately. The client invalidates its cached
 * observation on that response, refetches, gets `weather: null`, and the
 * Conditions card disappears from the Details grid — nothing ever told the
 * client to invalidate again once the background fetch finished, so it
 * stayed gone until the next full page load. Awaiting a single-session fetch
 * here is fast enough to do inline, so the response already carries the
 * re-fetched weather and the card never blanks out.
 */
export async function backfillSingleSessionWeather(objectId: string, date: string): Promise<void> {
  await backfillOneSession(objectId, date);
}

// Schedule one-time startup backfill for sessions missing weather
{
  // Typed prepared statements — SQL trust boundary enforced by librarySessions schema.
  const missingCountStmt = db.prepare<[string], { cnt: number }>(
    'SELECT COUNT(*) as cnt FROM librarySessions WHERE temperature IS NULL AND date != ?',
  );
  const missingCnt = missingCountStmt.get('unknown')?.cnt ?? 0;
  if (missingCnt > 0) {
    console.log(`[library] Queueing weather backfill for ${missingCnt} sessions...`);
    setTimeout(() => {
      const distinctObjsStmt = db.prepare<[], { objectId: string }>(
        `SELECT DISTINCT objectId FROM librarySessions WHERE temperature IS NULL AND date != 'unknown'`,
      );
      // Feeds the same deduped queue an import uses, so the two can't both
      // hammer the API for one session.
      for (const row of distinctObjsStmt.all()) enqueueSessionWeatherBackfill(row.objectId);
    }, 5000);
  }
}

// ─── Session/file queries ───────────────────────────────────────────────────

/** A stacked file whose exposure is written in milliseconds (Sun and Moon). */
function isMillisecondStack(fileName: string): boolean {
  const { type, exposure } = parseFilename(fileName);
  return type !== 'sub' && /ms$/i.test(exposure ?? '');
}

/**
 * Migrate stale per-session rows left behind by the observing-night rollover
 * fix or by toggling the Settings grouping switch. A session running past
 * local midnight can accumulate TWO `librarySessions` rows for what's really
 * one physical session — one keyed by the raw calendar date (written before
 * the fix existed, or while grouping was off) and one keyed by the rolled
 * night bucket (written while grouping was on) — because imports only ever
 * add session rows, never prune ones that stop matching. Whichever row isn't
 * the CURRENT bucket for its files becomes a phantom zero-file session that
 * would otherwise linger forever (in either direction: turning grouping off
 * doesn't delete the rolled row, and turning it on doesn't delete the raw one).
 *
 * For each row whose date isn't a bucket any current file maps to, this
 * checks whether it corresponds to some file's date under *either* the raw
 * (grouping off) or rolled (grouping on) convention — not just whichever one
 * is active right now — so a row from the other direction can still be
 * recognized and merged forward onto the file's current bucket. Ambiguous
 * cases (matching files disagree on their current bucket) are left untouched
 * rather than guessed at, and a row that doesn't correlate to any file under
 * either convention is assumed to be a genuine manual/note-only entry.
 *
 * Runs inline as part of `getLocalSessions` and `getLocalObservations` —
 * cheap (reuses the file list the caller already reads) and correctly
 * deferred until the library is actually available, unlike a startup-time
 * scan.
 */
function reconcileStaleSessionDates(objectId: string, files: string[]): void {
  // A read must not rewrite rows while an import, archive, restore or scan is working on them; the next read heals.
  if (isLibraryBusy()) return;
  const sessionRows = stmts.getSessions.all(objectId);
  if (sessionRows.length === 0) return;

  // The bucket every file currently belongs to, per the live toggle state.
  // A row already in this set is definitely still correct — skip it without
  // even trying to correlate it against files.
  const currentBuckets = new Set(
    files.map(f => sessionNightFor(parseFilename(f))).filter((d): d is string => d !== null),
  );
  // Nor a night chosen by hand, which no file name knows about.
  for (const row of getLibraryFilesForObject(objectId)) if (row.sessionDateOverride) currentBuckets.add(row.sessionDateOverride);

  for (const row of sessionRows) {
    if (row.date === 'unknown') continue;
    if (currentBuckets.has(row.date)) continue; // still a live bucket

    const matching = files.filter(f => {
      const parsed = parseFilename(f);
      if (!parsed.date) return false;
      if (parsed.date === row.date) return true; // raw-date convention
      const hms = parsed.timestamp ? parsed.timestamp.slice(-6) : null;
      return rolloverDateUnconditional(parsed.date, hms) === row.date // rolled convention
        || rolloverDateUnconditional(parsed.date, hms, f) === row.date
        // A morning `ms` stack, filed a day early while its exposure was read as seconds.
        || (isMillisecondStack(f) && addDaysToDateKey(parsed.date, -1) === row.date);
    });
    if (matching.length === 0) continue; // note-only entry, or already migrated

    const nights = new Set(
      matching
        .map(f => sessionNightFor(parseFilename(f)))
        .filter((d): d is string => d !== null),
    );
    if (nights.size !== 1) continue; // ambiguous — leave it for the user to sort out
    const [newDate] = nights;
    if (newDate === row.date) continue; // already correct (shouldn't happen given the check above)

    db.transaction(() => {
      stmts.addSessionStamped.run(objectId, newDate, row.telescopeId);
      const dest = stmts.getSession.get(objectId, newDate);
      if (dest && dest.temperature == null && row.temperature != null) {
        // The provenance moves with the weather: these readings were fetched at
        // the stale row's coordinates, and dropping that would make them look
        // freshly-fetched for wherever the merged session now resolves to.
        stmts.setSessionWeather.run(
          row.temperature, row.cloudCover, row.humidity, row.windSpeed,
          row.dewPoint, row.visibility, row.precipProb,
          row.weatherLat, row.weatherLon,
          objectId, newDate,
        );
      }
      if (dest && !dest.sessionImage && row.sessionImage) {
        db.prepare('UPDATE librarySessions SET sessionImage = ? WHERE objectId = ? AND date = ?')
          .run(row.sessionImage, objectId, newDate);
      }
      stmts.removeSession.run(objectId, row.date);

      db.prepare(
        `UPDATE notes SET date = ? WHERE objectId = ? AND date = ?
         AND NOT EXISTS (SELECT 1 FROM notes WHERE objectId = ? AND date = ?)`,
      ).run(newDate, objectId, row.date, objectId, newDate);
      // Both days had a note: the words go at the end of the one that stays, or no page would show them again.
      db.prepare(
        `UPDATE notes SET notes = trim(notes.notes || char(10) || char(10) || old.notes, char(10)) FROM (SELECT notes FROM notes WHERE objectId = ? AND date = ?) AS old
         WHERE notes.objectId = ? AND notes.date = ? AND trim(old.notes) <> ''`,
      ).run(objectId, row.date, objectId, newDate);
      db.prepare('DELETE FROM notes WHERE objectId = ? AND date = ?').run(objectId, row.date);

      db.prepare('UPDATE sessionProcessedImages SET date = ? WHERE objectId = ? AND date = ?')
        .run(newDate, objectId, row.date);

      if (stmts.isSessionTombstoned.get(objectId, row.date)) {
        stmts.addSessionTombstone.run(objectId, newDate, new Date().toISOString());
        db.prepare('DELETE FROM libraryDeletedSessions WHERE objectId = ? AND date = ?')
          .run(objectId, row.date);
      }
    })();
    console.log(`[library] Reconciled stale session date for ${objectId}: ${row.date} -> ${newDate}`);
  }
}

/**
 * Self-heal `librarySessions.telescopeId` against the per-file table.
 *
 * The session row holds one telescope id, written first-write-wins; the files
 * carry the id of the import that actually wrote each one. When a night's files
 * unanimously point at a different telescope than the row (a legacy mis-stamp,
 * or a NULL row historically claimed by the boot backfill), correct the row so
 * every surface agrees, not just the ones that consult the file table.
 *
 * Only acts on unanimous nights — a night that genuinely mixes two scopes is
 * left alone, and the read path reports its dominant telescope without a write.
 * Runs inline with reconcileStaleSessionDates; best-effort.
 *
 * Called on every session-list/detail read (see call sites), so it is gated
 * on the object's file count: a full rescan is only worth its cost right
 * after new files land, not on every subsequent page view of unchanged data.
 */
const reconciledFileCounts = new Map<string, number>();

function reconcileSessionTelescopesFromFiles(objectId: string): void {
  // Same reason as reconcileStaleSessionDates. Returning before the cache is set means it runs again once the library is free.
  if (isLibraryBusy()) return;
  const fileCount = countLibraryFilesForObject(objectId);
  if (reconciledFileCounts.get(objectId) === fileCount) return;

  const rows = stmts.getSessions.all(objectId);
  if (rows.length === 0) {
    reconciledFileCounts.set(objectId, fileCount);
    return;
  }

  // date -> set of telescope ids seen across that night's attributed files
  const idsByDate = new Map<string, Set<string>>();
  for (const f of getLibraryFilesForObject(objectId)) {
    if (!f.telescopeId) continue;
    const d = sessionDateForRow(f);
    if (!d) continue;
    let set = idsByDate.get(d);
    if (!set) { set = new Set(); idsByDate.set(d, set); }
    set.add(f.telescopeId);
  }

  let fixed = 0;
  for (const row of rows) {
    const ids = idsByDate.get(row.date);
    if (!ids || ids.size !== 1) continue; // no attributed files, or a mixed night
    const [only] = ids;
    if (only === row.telescopeId) continue;
    db.prepare('UPDATE librarySessions SET telescopeId = ? WHERE objectId = ? AND date = ?')
      .run(only, objectId, row.date);
    fixed++;
  }

  if (fixed > 0) {
    const top = db
      .prepare<[string], { telescopeId: string }>(
        `SELECT telescopeId, COUNT(*) as n FROM librarySessions
           WHERE objectId = ? AND telescopeId IS NOT NULL
           GROUP BY telescopeId ORDER BY n DESC LIMIT 1`,
      )
      .get(objectId);
    if (top?.telescopeId) stmts.setObjectPrimaryTelescope.run(top.telescopeId, objectId);
    console.log(`[library] Corrected telescope attribution on ${fixed} session(s) for ${objectId} from the file table`);
  }

  reconciledFileCounts.set(objectId, fileCount);
}

/** Records a sub-frame's filter and per-frame exposure (from its file name) on a night's stats. */
function noteSubFrameSettings(
  stats: { filters: Set<string>; exposures: Set<number> },
  filter: string | undefined,
  exposure: string | undefined,
): void {
  const f = filter?.trim();
  if (f) stats.filters.add(f);
  const e = exposureSeconds(exposure);
  if (e !== null) stats.exposures.add(e);
}

/** True when `relPath` is a file sitting directly in its session folder,
 *  rather than nested inside one of its sub-directories (a Dwarf mosaic panel,
 *  or an archived `Thumbnail/`). */
function isSessionRootFile(relPath: string, fileName: string, sessionFolder: string | null): boolean {
  return sessionFolder ? relPath === `${sessionFolder}/${fileName}` : relPath === fileName;
}

/** The combined preview a Dwarf writes at the root of a mosaic capture
 *  (`<mosaic session>/stacked.jpg`). It is the only file that shows the whole
 *  mosaic, so it must not be discarded as a redundant device preview just
 *  because the panel stacks also exist. */
function isMosaicSessionPreview(objectId: string, fileName: string, isRoot: boolean): boolean {
  return isRoot && /_mosaic$/i.test(objectId) && isDwarfDeviceStackPreview(fileName);
}

/**
 * Re-bucket one object's session rows against its files, and re-derive its telescope attribution. This is what a
 * read used to do for every object on every request; the library index now runs it after a reconcile pass (for
 * the objects it touched) and when the night grouping changes. Both halves are best-effort and skip while the
 * library is busy.
 */
export function healObjectSessions(objectId: string): void {
  const objDir = resolveContainedObjectDir(objectId);
  const names = objDir
    ? listIndexedEntries(objectId, objDir, getObjectLayout(objectId))
      .filter(e => isRealFile(e.fileName) && !e.fileName.startsWith('sky_') && !e.fileName.startsWith('gallery_'))
      .map(e => e.fileName)
    : [];
  // A linked-only object has no folder in the library to walk, but its rows carry the source's file
  // names, which is all the reconciliation needs. Including them means a grouping-setting change moves
  // linked files between nights the same way it moves imported ones.
  const linkedNames = db.prepare<[string], { fileName: string }>(
    'SELECT fileName FROM libraryFiles WHERE objectId = ? AND sourceId IS NOT NULL AND missingSince IS NULL',
  ).all(objectId).map(r => r.fileName);
  const allNames = linkedNames.length > 0 ? [...names, ...linkedNames] : names;
  if (allNames.length > 0) {
    try { reconcileStaleSessionDates(objectId, allNames); } catch { /* best-effort */ }
  }
  try { reconcileSessionTelescopesFromFiles(objectId); } catch { /* best-effort */ }
}

/**
 * Move session rows that a morning stack or re-stack left on the wrong night before {@link stackStartedBeforeRollover}. Works from
 * the database alone, so it is safe at startup before the library drive is known to be reachable.
 */
export function healLateStackNights(): void {
  const late = db.prepare<[], LibraryFileRow>(
    "SELECT * FROM libraryFiles WHERE (fileName LIKE 'Stacked%' OR fileName LIKE 'DSO%Stacked%') AND captureTime >= '070000' AND captureTime < '120000'",
  ).all().filter(r => r.captureDate !== null && (sessionDateForRow(r) !== r.captureDate || isMillisecondStack(r.fileName)));
  for (const objectId of new Set(late.map(r => r.objectId))) {
    const names = getLibraryFilesForObject(objectId).map(r => r.fileName);
    try { reconcileStaleSessionDates(objectId, names); } catch { /* best-effort */ }
  }
  // The old night may keep other files, in which case its row stays and the new night still needs one.
  for (const row of late) {
    const night = sessionDateForRow(row);
    if (night && !stmts.isSessionTombstoned.get(row.objectId, night)) stmts.addSession.run(row.objectId, night);
  }
}

/** {@link healObjectSessions} for every object, from the index alone. Run when `groupObservingNights` flips. */
export function healAllSessions(): void {
  for (const { objectId } of db.prepare<[], { objectId: string }>('SELECT objectId FROM libraryObjects WHERE deleted = 0').all()) {
    healObjectSessions(objectId);
  }
}

/**
 * An object's nights, without how long each was shot: that is the night record's (`getNightCards`), which reads FITS
 * headers and so cannot be answered synchronously.
 */
export function getLocalSessions(objectId: string) {
  const LIBRARY_DIR = getLibraryDir();
  // Contained resolution rather than a hand-rolled prefix test: the local copy
  // still let the library ROOT through (objectId '.') and so enumerated it.
  // A crafted objectId must not reach existsSync/readdirSync below — that would
  // be a filesystem enumeration oracle outside the library. Treated the same as
  // "object dir doesn't exist" further down.
  const objDir = resolveContainedObjectDir(objectId);
  // One lookup for the whole call: it is the folder prefix for every session's
  // thumbnail URL, and asking per session was one `libraryObjects` query per
  // night (measured: 62 for a 62-night object).
  const objectFolderName = getFolderName(objectId);

  // An indexed object is healed by the library index (after a pass, and when the night grouping changes), so a read
  // neither lists its folder nor rewrites its rows. Only an object not yet indexed still heals here, off the disk.
  if (objDir && !isObjectIndexed(objectId) && fs.existsSync(objDir)) {
    const filesForReconcile = fs.readdirSync(objDir).filter(f => isRealFile(f) && !f.startsWith('sky_') && !f.startsWith('gallery_'));
    try { reconcileStaleSessionDates(objectId, filesForReconcile); } catch { /* best-effort */ }
  }
  try { reconcileSessionTelescopesFromFiles(objectId); } catch { /* best-effort */ }

  const sessionMap = new Map<string, {
    fileCount: number;
    // Distinct stacked captures, keyed by basename so the FITS and the JPG of
    // the same stack count once (not twice).
    stackedKeys: Set<string>;
    fitsCount: number;
    subFrameCount: number;
    imageCount: number;
    videoCount: number;
    thumbnailFile: string | null;   // _thn.jpg
    stackedImageFile: string | null; // Stacked_*.jpg (non-thumbnail)
    anyImageFile: string | null;     // any other .jpg/.png fallback
    /** A mosaic capture's combined `stacked.jpg`, which outranks the per-panel
     *  stacks for the session card (it is the only image showing every panel). */
    mosaicPreviewFile: string | null;
    /** Whether the chosen file is a JPEG (servable as-is). Lets a JPEG found
     *  later replace a costly earlier pick without a second pass. */
    stackedImageIsCheap: boolean;
    anyImageIsCheap: boolean;
    /** Distinct filters / per-frame exposures (s) seen in this night's sub-frame names. */
    filters: Set<string>;
    exposures: Set<number>;
  }>();

  // Processed-image counts per session date (separate `sessionProcessedImages`
  // table; these files live under `<folder>/processed/`, not the object root).
  const processedCountByDate = new Map<string, number>();
  for (const r of db.prepare<[string], { date: string | null; n: number }>(
    'SELECT date, COUNT(*) as n FROM sessionProcessedImages WHERE objectId = ? GROUP BY date',
  ).all(objectId)) {
    // NULL-date rows are Dwarf RESTACKED auto-imports (see dwarfRestack.ts) —
    // not tied to any session, so they never belong in a per-date count.
    if (r.date === null) continue;
    processedCountByDate.set(r.date, r.n);
  }

  // The most recent processed image per session, when a browser can render it
  // inline — a raw XISF/FITS/PSD deliverable can't become a thumbnail even
  // automatically. This is what lets a processed result auto-win the card
  // without the user having to crown it by hand; see the thumbnailUrl closure
  // below for the full priority order.
  const processedThumbByDate = new Map<string, string>(); // date -> folderName/processed/filename
  // The `?v=` stamp of a picture a card shows. The resize route lets a browser keep a card for a day and the image
  // editor saves over a file under its own path, so an unstamped card keeps the old pixels. A processed picture
  // stamps with `uploadedAt`; a library file only changes in place through a save or a restore, both of which leave
  // history, so only a file with history pays a `stat` (and the walk and the index answer alike).
  const cardStamps = new Map<string, number>();
  const withHistory = ownerKeysWithVersions();
  {
    const folderName = getFolderName(objectId);
    for (const r of db.prepare<[string], { date: string | null; filename: string; uploadedAt: string | null }>(
      'SELECT date, filename, uploadedAt FROM sessionProcessedImages WHERE objectId = ? ORDER BY uploadedAt DESC',
    ).all(objectId)) {
      cardStamps.set(`${folderName}/processed/${r.filename}`, processedVersionStamp(r.uploadedAt));
      if (r.date === null) continue; // Dwarf RESTACKED auto-import — no session to thumbnail
      if (processedThumbByDate.has(r.date)) continue; // already have the newest for this date
      if (!isRenderableProcessedName(r.filename)) continue;
      processedThumbByDate.set(r.date, `${folderName}/processed/${r.filename}`);
    }
  }
  const stampedCardUrl = (url: string, relPath: string) => {
    let stamp = cardStamps.get(relPath);
    if (stamp === undefined && withHistory.has(`file:${relPath}`)) {
      const abs = resolveLibraryFile(relPath)?.abs;
      try { if (abs) stamp = Math.floor(fs.statSync(abs).mtimeMs); } catch { /* gone: leave the URL bare */ }
    }
    return stamp === undefined ? url : `${url}&v=${stamp}`;
  };

  interface SessionRow {
    date: string;
    telescopeId: string | null;
    opticalConfigId: string | null;
    filterOverride: string | null;
    fileFocalMm: number | null;
    focalResolved: number;
    temperature: number | null;
    cloudCover: number | null;
    humidity: number | null;
    windSpeed: number | null;
    dewPoint: number | null;
    visibility: number | null;
    precipProb: number | null;
    sessionImage: string | null;
  }

  // Seed from DB so note-only / image-free manual entries still appear.
  // `stmts.getSessions` returns LibrarySessionRow; we only need the fields
  // declared locally in SessionRow, which is structurally a subset.
  const sessionRows: SessionRow[] = stmts.getSessions.all(objectId);
  const deletedSessions = new Set(
    stmts.getDeletedSessions.all(objectId).map(r => r.date),
  );
  const weatherMap = new Map<string, SessionWeather>();
  // Per-file attribution is ground truth; the session row's telescopeId is the
  // fallback for a night whose files carry no id.
  const telescopeByFiles = dominantTelescopeByDate(objectId);
  const telescopeIdByDate = new Map<string, string | null>(
    sessionRows.map(r => [r.date, telescopeByFiles.get(r.date) ?? r.telescopeId]),
  );

  // Facts the card grid on the native clients needs but can't cheaply derive
  // themselves: which rig shot the night (resolved to a name + color here so
  // the client doesn't have to cross-reference the telescope list) and whether
  // the night has a note. Both come from indexed queries with no filesystem work.
  const telescopeById = new Map(
    getAllProfiles().map(p => [p.id, { name: p.name, color: p.color }]),
  );
  // One query for the object's notes, not one per night. On a 62-night object
  // this was 62 of the call's statements; across a 10,000-object calendar it
  // was 97,640 (measured in the 2026-11 performance audit).
  const noteDates = new Set(getNotesForObject(objectId).map(n => n.date));
  const captureSetsByDate = new Map<string, { filters: Set<string>; exposures: Set<number> }>();
  {
    const byNight = new Map<string, CaptureInfoRow[]>();
    for (const row of getCaptureInfoForObject(objectId)) {
      if (!row.sessionDate) continue;
      const rows = byNight.get(row.sessionDate);
      if (rows) rows.push(row);
      else byNight.set(row.sessionDate, [row]);
    }
    for (const [date, rows] of byNight) {
      // Sessions with no parseable sub-frame names (a device that only writes stacks)
      // still know their settings from the capture log.
      const sets = { filters: new Set<string>(), exposures: new Set<number>() };
      for (const r of rows) {
        if (r.filter) sets.filters.add(r.filter);
        if (r.exposureSec !== null && r.exposureSec > 0) sets.exposures.add(r.exposureSec);
      }
      captureSetsByDate.set(date, sets);
    }
  }
  // Which optical train shot each night (telescope + configuration), so the
  // object page can group nights that must not be stacked together. Reads a
  // night's FITS header once, then the cached focal length.
  const configsByProfile = opticalConfigsByProfile();
  const sessionRowByDate = new Map(sessionRows.map(r => [r.date, r]));
  // Sessions whose FITS focal length has never been read all share one walk of
  // this object's files. Building it per night made the first open of a busy
  // object O(nights × files); see collectFitsFocalCandidates.
  const focalCandidates = sessionRows.some(r => r.focalResolved !== 1)
    ? collectFitsFocalCandidates(objectId)
    : undefined;
  const enrich = (date: string) => {
    const telescopeId = telescopeIdByDate.get(date) ?? null;
    const telescope = telescopeId ? telescopeById.get(telescopeId) ?? null : null;
    const row = sessionRowByDate.get(date);
    const optics = resolveSessionOptics(
      telescopeId,
      row ? { opticalConfigId: row.opticalConfigId, fileFocalMm: fitsFocalForSession(objectId, date, row, undefined, focalCandidates) } : null,
      configsByProfile,
    );
    return {
      telescopeId,
      telescopeName: telescope?.name ?? null,
      telescopeColor: telescope?.color ?? null,
      optics,
      rigKey: rigKey(telescopeId, optics),
      filterOverride: row?.filterOverride ?? null,
      hasNote: noteDates.has(date),
    };
  };
  // User-crowned per-session preview: { date → relative library path }.
  // When set, this wins over auto-picked thumbnail/stacked/anyImage below
  // so the object page reflects the same hero image as the observation page.
  const sessionImageMap = new Map<string, string>();
  for (const r of sessionRows) {
    if (r.sessionImage && !deletedSessions.has(r.date)) {
      sessionImageMap.set(r.date, r.sessionImage);
    }
  }
  for (const r of sessionRows) {
    if (r.date === 'unknown') continue; // stale rows from old imports — skip
    if (!deletedSessions.has(r.date) && !sessionMap.has(r.date)) {
      sessionMap.set(r.date, { fileCount: 0, stackedKeys: new Set(), fitsCount: 0, subFrameCount: 0, imageCount: 0, videoCount: 0, thumbnailFile: null, stackedImageFile: null, anyImageFile: null, mosaicPreviewFile: null, stackedImageIsCheap: false, anyImageIsCheap: false, filters: new Set(), exposures: new Set() });
    }
    if (r.temperature != null) {
      weatherMap.set(r.date, {
        temperature: r.temperature,
        cloudCover: r.cloudCover,
        humidity: r.humidity,
        windSpeed: r.windSpeed,
        dewPoint: r.dewPoint,
        visibility: r.visibility,
        precipProb: r.precipProb,
      });
    }
  }

  for (const date of recordedNights(objectId)) {
    if (!deletedSessions.has(date) && !sessionMap.has(date)) {
      sessionMap.set(date, { fileCount: 0, stackedKeys: new Set(), fitsCount: 0, subFrameCount: 0, imageCount: 0, videoCount: 0, thumbnailFile: null, stackedImageFile: null, anyImageFile: null, mosaicPreviewFile: null, stackedImageIsCheap: false, anyImageIsCheap: false, filters: new Set(), exposures: new Set() });
    }
  }

  // Layout-aware listing: flat objects are one level, nested objects are
  // object/<session>/<file>. listObjectFiles is the only place that knows the
  // difference, so everything below works on an object-relative path.
  //
  // A linked-only object (every file a `libraryFiles` row pointing outside
  // the library, none ever copied here) has no managed folder at all, so
  // `objDir` legitimately never exists — that used to be this function's
  // whole-function early return, which meant a linked-only object showed
  // zero real sessions no matter how many files it actually had. Skipping
  // only the disk walk here, rather than returning, lets the linked-file
  // loop below (and the shared session-card construction at the end of this
  // function) run for that object exactly as it does for a managed one.
  const entries = (!objDir || !objectFolderPresent(objectId, objDir))
    ? []
    : listIndexedEntries(objectId, objDir, getObjectLayout(objectId))
      .filter(e => isRealFile(e.fileName)
        && !e.fileName.startsWith('sky_')
        && !e.fileName.startsWith('gallery_'));

  // Session membership comes from libraryFiles when the file has a row, and
  // falls back to parsing the name when it doesn't. See resolverFor().
  const identity = resolverFor(objectId);

  // See the matching pre-pass in getLocalFiles: Dwarf's bare `stacked.jpg`
  // device preview is only a redundant duplicate worth passing over as a card
  // pick when the same session also has the real science-quality stack next
  // to it.
  const sessionsWithSuperiorStack = new Set<string>();
  for (const entry of entries) {
    if (!isDwarfMasterStack(entry.fileName) && !isDwarfRollingStack(entry.fileName)) continue;
    const key = identity.session(entry.relPath);
    if (key) sessionsWithSuperiorStack.add(key);
  }

  for (const entry of entries) {
    const fname = entry.fileName;
    const parsed = parseFilename(fname);
    const sessionKey = identity.session(entry.relPath);
    // Every file imported through this app's own pipeline gets a libraryFiles
    // row (see recordLibraryFile call sites in import.ts), so this only ever
    // skips a file with neither a row nor a parseable name — i.e. one dropped
    // directly into the library folder by hand, outside the app entirely.
    if (!sessionKey) continue;
    if (deletedSessions.has(sessionKey)) continue;
    // Get-or-create rather than has()/set()/get(): the third lookup is what
    // used to need a non-null assertion to tell the compiler the entry the
    // line above inserted is really there.
    let s = sessionMap.get(sessionKey);
    if (!s) {
      s = { fileCount: 0, stackedKeys: new Set(), fitsCount: 0, subFrameCount: 0, imageCount: 0, videoCount: 0, thumbnailFile: null, stackedImageFile: null, anyImageFile: null, mosaicPreviewFile: null, stackedImageIsCheap: false, anyImageIsCheap: false, filters: new Set(), exposures: new Set() };
      sessionMap.set(sessionKey, s);
    }
    s.fileCount++;
    const isRoot = isSessionRootFile(entry.relPath, fname, entry.sessionFolder);
    const mosaicPreview = isMosaicSessionPreview(objectId, fname, isRoot);
    if (mosaicPreview && !s.mosaicPreviewFile) s.mosaicPreviewFile = entry.relPath;
    // Keyed on the object-relative path: in a nested object every session has
    // its own `stacked.jpg`, so a basename key would merge distinct stacks.
    // A stack's own small copy (`<stack>_thn.jpg`) is not a second stack.
    if (parsed.type === 'stacked' && !parsed.isThumbnail && !isEmptyFits(fname, entry.stat)) {
      s.stackedKeys.add(entry.relPath.slice(0, entry.relPath.length - path.extname(fname).length));
    }
    // The preview fields hold object-relative paths because they are turned
    // into `<folderName>/<relPath>` URLs below.
    if (parsed.isThumbnail && !s.thumbnailFile) s.thumbnailFile = entry.relPath;
    const isViewableImage = (parsed.extension === '.jpg' || parsed.extension === '.jpeg'
      || parsed.extension === '.png' || parsed.extension === '.tif' || parsed.extension === '.tiff')
      && !isDwarfInternalArtifact(fname)
      // Dwarf's own on-device stack preview: skip it as a pick only where a
      // better, science-quality stack exists in the same session — otherwise
      // it is that session's only deliverable image. A mosaic's combined
      // preview is the exception: it is the only image of the whole capture,
      // so the panel stacks must not displace it.
      && !(isDwarfDeviceStackPreview(fname) && !mosaicPreview && sessionsWithSuperiorStack.has(sessionKey));
    // A JPEG can be served straight to the client; anything else has to be
    // converted by sharp on the way out. That matters for the pick, not just the
    // URL: featuring a Dwarf's ~100 MB float `img_stacked_all.tif` means a 100 MB
    // decode every time this card misses the thumbnail cache. Prefer a cheap
    // format, and only settle for a costly one when it is the session's only
    // image (tracked separately below so a later JPEG can still win).
    const isCheapImage = parsed.extension === '.jpg' || parsed.extension === '.jpeg';
    if (!parsed.isThumbnail && parsed.type === 'stacked' && isViewableImage
      && (!s.stackedImageFile || (isCheapImage && !s.stackedImageIsCheap))) {
      s.stackedImageFile = entry.relPath;
      s.stackedImageIsCheap = isCheapImage;
    }
    if (!parsed.isThumbnail && parsed.type !== 'stacked' && isViewableImage
      && (!s.anyImageFile || (isCheapImage && !s.anyImageIsCheap))) {
      s.anyImageFile = entry.relPath;
      s.anyImageIsCheap = isCheapImage;
    }
    if (parsed.type === 'sub') {
      s.subFrameCount++;
      noteSubFrameSettings(s, parsed.filter, parsed.exposure);
    }
    const cat = getFileCategory(fname);
    if (cat === 'fits') s.fitsCount++;
    if (cat === 'image') s.imageCount++;
    if (cat === 'video') s.videoCount++;
  }

  // Linked (non-copied) source files: a libraryFiles row is their only
  // representation, since they were never walked off disk into `objDir`
  // above (they live on the user's own drive — see fileResolver.ts). This is
  // the fix for the gap found during the linked-library call-site audit: a
  // linked object's real files were previously invisible here entirely,
  // which the contract's own acceptance tests require to work. Mirrors the
  // managed-file loop above field-for-field, with `row.role` — set directly
  // by Step 5's attribution engine, not guessed — as the primary type signal
  // instead of a filename parse, since a linked file's own name is whatever
  // the user gave it and may not follow any device's naming convention at all.
  for (const row of getLibraryFilesForObject(objectId)) {
    if (!row.sourceId) continue; // managed row, already counted above
    const sessionKey = sessionDateForRow(row);
    if (!sessionKey || deletedSessions.has(sessionKey)) continue;

    let s = sessionMap.get(sessionKey);
    if (!s) {
      s = { fileCount: 0, stackedKeys: new Set(), fitsCount: 0, subFrameCount: 0, imageCount: 0, videoCount: 0, thumbnailFile: null, stackedImageFile: null, anyImageFile: null, mosaicPreviewFile: null, stackedImageIsCheap: false, anyImageIsCheap: false, filters: new Set(), exposures: new Set() };
      sessionMap.set(sessionKey, s);
    }
    const parsed = parseFilename(row.fileName);
    const effectiveType = row.role === 'stacked' || row.role === 'sub' || row.role === 'thumbnail' || row.role === 'video'
      ? row.role : parsed.type;
    const isThumbnail = row.role === 'thumbnail' || parsed.isThumbnail;

    s.fileCount++;
    // A linked file has no managed session folder to compare against, so use
    // its source-relative path: the file directly inside a `..._MOSAIC_...`
    // directory is the combined preview, while a panel's own `stacked.jpg` sits
    // one level deeper.
    const sourcePath = row.sourcePath ?? '';
    const sourceParent = sourcePath.split('/').slice(-2, -1)[0] ?? '';
    const isRoot = /_MOSAIC[_-]/i.test(sourceParent) || !sourcePath.includes('/');
    if (isMosaicSessionPreview(objectId, row.fileName, isRoot) && !s.mosaicPreviewFile) {
      s.mosaicPreviewFile = row.relPath;
    }
    if (effectiveType === 'stacked' && !isThumbnail && !isEmptyFits(row.fileName, rowStat(row))) {
      s.stackedKeys.add(row.relPath.slice(0, row.relPath.length - path.extname(row.fileName).length));
    }
    if (isThumbnail && !s.thumbnailFile) s.thumbnailFile = row.relPath;
    const isViewableImage = (parsed.extension === '.jpg' || parsed.extension === '.jpeg'
      || parsed.extension === '.png' || parsed.extension === '.tif' || parsed.extension === '.tiff')
      && !isDwarfInternalArtifact(row.fileName);
    const isCheapImage = parsed.extension === '.jpg' || parsed.extension === '.jpeg';
    if (!isThumbnail && effectiveType === 'stacked' && isViewableImage
      && (!s.stackedImageFile || (isCheapImage && !s.stackedImageIsCheap))) {
      s.stackedImageFile = row.relPath;
      s.stackedImageIsCheap = isCheapImage;
    }
    if (!isThumbnail && effectiveType !== 'stacked' && isViewableImage
      && (!s.anyImageFile || (isCheapImage && !s.anyImageIsCheap))) {
      s.anyImageFile = row.relPath;
      s.anyImageIsCheap = isCheapImage;
    }
    if (effectiveType === 'sub') {
      s.subFrameCount++;
      noteSubFrameSettings(s, parsed.filter, parsed.exposure);
    }
    const cat = getFileCategory(row.fileName);
    if (cat === 'fits') s.fitsCount++;
    if (cat === 'image') s.imageCount++;
    if (cat === 'video') s.videoCount++;
  }

  return Array.from(sessionMap.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, stats]) => ({
      id: `${objectId}_${date}`,
      date,
      objectId,
      fileCount: stats.fileCount,
      stackedCount: stats.stackedKeys.size,
      fitsCount: stats.fitsCount,
      subFrameCount: stats.subFrameCount,
      imageCount: stats.imageCount,
      videoCount: stats.videoCount,
      processedCount: processedCountByDate.get(date) ?? 0,
      thumbnailUrl: (() => {
        // User-crowned session image wins over the auto-picked file so the
        // object-page card matches the hero shown on the observation page.
        const crowned = sessionImageMap.get(date);
        // Only use the crowned path if the file still exists on disk — a
        // re-import can rename or remove the previously crowned file, which
        // would leave a broken URL that shows "No preview" indefinitely.
        // sessionImage is set via PUT .../session-image, an admin-supplied
        // string with no path validation at write time — resolve+contain here
        // rather than a bare path.join, so a crafted value can't be used as a
        // file-existence oracle against paths outside LIBRARY_DIR.
        // Nested inside `if (crowned)` so the URL below is built from a value
        // the compiler has already seen proven present, rather than from a
        // separate boolean that only implies it.
        if (crowned) {
          const crownedAbs = path.resolve(LIBRARY_DIR, crowned);
          const contained = crownedAbs === LIBRARY_DIR || crownedAbs.startsWith(LIBRARY_DIR + path.sep);
          if (contained && fs.existsSync(crownedAbs)) {
            // Thumbnail-route a crowned still image (jpg/png/tif) so the card
            // pulls a bounded JPEG, not a whole mosaic. A crowned file the
            // resize route would reject (e.g. a raw FITS) still serves raw.
            return stampedCardUrl(/\.(jpe?g|png|tiff?)$/i.test(crowned)
              ? `${LIBRARY_API_BASE}/file/thumbnail?path=${encodeURIComponent(crowned)}`
              : `${LIBRARY_API_BASE}/file?path=${encodeURIComponent(crowned)}`, crowned);
          }
        }
        // Always route the card image through the thumbnail resize. PNG/TIF
        // need it for format conversion (a raw 16-bit PNG from Dwarf stacking
        // will not render in an <img> at all); JPEG needs it for size, so a
        // 30-50 MB mosaic stack is not downloaded whole for a grid card.
        const fileUrlFor = (relPath: string) =>
          stampedCardUrl(`${LIBRARY_API_BASE}/file/thumbnail?path=${encodeURIComponent(relPath)}`, relPath);
        // Next: the most recent processed image, ahead of every raw fallback.
        // A processed result is what the observer actually made of the raw
        // data, so it is a better "primary image" for the card than a
        // device-generated preview or an unprocessed stack.
        const processedThumb = processedThumbByDate.get(date);
        if (processedThumb) return fileUrlFor(processedThumb);
        // A mosaic's combined preview wins over its panel thumbnails/stacks:
        // it is the only image that shows every panel of the capture. The
        // stack beats the telescope's own `_thn` preview, as on the calendar
        // (getLocalObservations): clients that show this picture large (Compare,
        // the Apple TV) must get the picture, not the device's small preview.
        // The card still goes through the resize route, so it stays small.
        const best = stats.mosaicPreviewFile ?? stats.stackedImageFile ?? stats.thumbnailFile ?? stats.anyImageFile;
        if (!best) return `${LIBRARY_API_BASE}/objects/${encodeURIComponent(objectId)}/thumbnail`;
        // A managed file's `best` is object-relative (needs the folder prefix);
        // a linked file's is already the full '@src/<id>/...' relPath (the loop
        // above stores row.relPath directly, never an object-relative form,
        // since a linked file has no "object folder" of its own to be relative
        // to) — LINKED_SOURCE_DIR_NAME distinguishes the two unambiguously.
        return fileUrlFor(best.startsWith(`${LINKED_SOURCE_DIR_NAME}/`) ? best : objectFolderName + '/' + best);
      })(),
      filesUrl: `${LIBRARY_API_BASE}/objects/${encodeURIComponent(objectId)}/sessions/${encodeURIComponent(date)}/files`,
      weather: weatherMap.get(date) || null,
      ...enrich(date),
      // Every distinct filter / per-frame exposure (s) that night, for tools that pick
      // calibration frames (the PixInsight connector). Additive: `filter`/`exposureSec`
      // elsewhere keep meaning "the one value, or null when runs disagree".
      filters: Array.from(new Set([...stats.filters, ...(captureSetsByDate.get(date)?.filters ?? [])])).sort(),
      exposures: Array.from(new Set([...stats.exposures, ...(captureSetsByDate.get(date)?.exposures ?? [])])).sort((a, b) => a - b),
    }));
}

type NightFigures = Pick<NightRecord, 'shotFrames' | 'shotSec'>;
/** A night's figures as the apps read them: null when nothing is known, never 0. */
const cardFigures = (night: NightFigures | undefined) => ({
  integrationSec: night?.shotSec || null,
  framesStacked: night?.shotFrames || null,
});

/** An object's nights with the time and frames shot (nightRecord.ts). */
export async function getNightCards(objectId: string) {
  // First, because an object that is not indexed yet has its nights put right by this read.
  const sessions = getLocalSessions(objectId);
  const records = new Map((await nightRecordsOf(objectId)).map(n => [n.night, n]));
  return sessions.map(s => {
    const record = records.get(s.date);
    return { ...s, ...cardFigures(record), hasPicture: record?.state === 'pictured' };
  });
}

export function getLocalFiles(objectId: string, sessionDate?: string) {
  const LIBRARY_DIR = getLibraryDir();
  const folderName = getFolderName(objectId);
  // Resolve and contain — getFolderName falls back to the raw objectId on a DB
  // miss, so a crafted objectId with traversal tokens would escape LIBRARY_DIR
  // without this guard. Same check as resolveContainedObjectDir (objects.ts).
  const objDir = path.resolve(LIBRARY_DIR, folderName);
  if (!objDir.startsWith(LIBRARY_DIR + path.sep)) return [];

  const identity = resolverFor(objectId);
  // Which pictures have version history: one query for the whole listing, so the
  // observation viewer can offer History without guessing from file names.
  const withHistory = ownerKeysWithVersions();

  // A linked-only object has no managed folder at all — see the matching note
  // in getLocalSessions above. Skip only the disk walk, not the whole
  // function, so its linked files (built separately below) still return.
  const realEntries = !objectFolderPresent(objectId, objDir)
    ? []
    : listIndexedEntries(objectId, objDir, getObjectLayout(objectId))
      .filter(e => isRealFile(e.fileName)
        && !e.fileName.startsWith('sky_')
        && !e.fileName.startsWith('gallery_'));

  // See the matching pre-pass in getLocalSessions: Dwarf's bare `stacked.jpg`
  // device preview is only a redundant duplicate worth hiding when the same
  // session also has the real science-quality stack next to it.
  const sessionsWithSuperiorStack = new Set<string>();
  for (const entry of realEntries) {
    if (!isDwarfMasterStack(entry.fileName) && !isDwarfRollingStack(entry.fileName)) continue;
    const key = identity.session(entry.relPath);
    if (key) sessionsWithSuperiorStack.add(key);
  }

  const managedCards = realEntries
    .filter(e =>
      // Dwarf plate-solve / stack-count working images: kept on disk under
      // Archive mode but never a photo, so no client should list them.
      !isDwarfInternalArtifact(e.fileName)
      // Dwarf's own on-device stack preview: hidden only where a better,
      // science-quality stack exists in the same session (see above) —
      // otherwise it is that session's only deliverable image. A mosaic's
      // combined preview is exempt: it shows the whole capture, not a
      // redundant copy of one panel.
      && !(isDwarfDeviceStackPreview(e.fileName)
        && !isMosaicSessionPreview(objectId, e.fileName, isSessionRootFile(e.relPath, e.fileName, e.sessionFolder))
        && sessionsWithSuperiorStack.has(identity.session(e.relPath) ?? '')))
    .filter(entry => {
      if (!sessionDate) return true;
      return identity.session(entry.relPath) === sessionDate;
    })
    .map(entry => {
      const fname = entry.fileName;
      const parsed = parseFilename(fname);
      const fullPath = path.join(objDir, entry.relPath);
      // Size and time come from the index when it has read them: a `stat` per file is milliseconds each on a
      // network library, and synchronous, so a night of sub-frames used to hold every other request for seconds.
      // Only a file the index has not timed yet asks the disk, and one that vanished since the directory read (a
      // concurrent delete, a flaky share) is left out rather than failing the whole listing.
      let stat: { size: number; mtimeMs: number };
      if (entry.stat) {
        stat = entry.stat;
      } else {
        try {
          stat = fs.statSync(fullPath);
        } catch {
          return null;
        }
      }
      const knownType: FileCategory = getFileCategory(fname);
      // Prefer the recorded role, falling back to the filename parse. The two
      // can legitimately disagree: the Dwarf master stack is a `.tif` that
      // parseFilename types as 'other' but which is genuinely a stack, and a
      // nested import keeps device names that carry no type hint at all.
      const role = identity.role(entry.relPath);
      const roleFileType = role === 'stacked' || role === 'sub' || role === 'thumbnail' || role === 'video'
        ? role : null;
      const knownFileType: 'stacked' | 'sub' | 'thumbnail' | 'video' | 'other' =
        roleFileType ?? (
          parsed.type === 'stacked' || parsed.type === 'sub' || parsed.type === 'thumbnail' || parsed.type === 'video'
            ? parsed.type : 'other');
      // The library path is folderName + the object-relative path, so a
      // nested object's session directory is carried into every URL.
      const libPath = `${folderName}/${entry.relPath}`;
      const isTiff = /\.tiff?$/i.test(fname);
      const isJpeg = /\.jpe?g$/i.test(fname);
      const needsRasterConversion = /\.png$/i.test(fname) || isTiff;
      // A displayable JPEG still gets a server-rendered thumb/preview tier.
      // The raw file can be a 30-50 MB mosaic stack, and every client was
      // fetching + decoding that original for both the grid card and the
      // full-screen view. Route it through the same sharp resize + disk cache
      // the other formats use so clients pull a bounded JPEG instead. The
      // Download button still points at `downloadUrl` for the true original.
      const hasRenderedTier = needsRasterConversion || isJpeg;
      return {
        name: fname,
        size: stat.size,
        type: knownType,
        fileType: knownFileType,
        path: libPath,
        sessionFolder: entry.sessionFolder,
        exposure: parsed.exposure || null,
        filter: parsed.filter || null,
        timestamp: parsed.timestamp || null,
        date: parsed.date || null,
        frameCount: parsed.frameCount || null,
        isThumbnail: parsed.isThumbnail,
        hasHistory: withHistory.has(`file:${libPath}`),
        /** False when no rendering of this file can be trusted, so clients must
         *  show a download card rather than an `<img>`. */
        previewable: true,
        // `&v=<mtime>` busts the browser's hour-long cache of /library/file
        // after the image editor overwrites a stacked JPEG in place. The route
        // ignores the param. The thumbnail and preview tiers below carry the
        // same stamp for the same reason: they are cached for a day at a URL
        // that otherwise never changes, so an overwrite used to show the new
        // pixels in the editor and the old ones on the page behind it.
        downloadUrl: `${LIBRARY_API_BASE}/file?path=${encodeURIComponent(libPath)}&v=${Math.round(stat.mtimeMs)}`,
        // Videos get an inline, range-capable stream URL for a `<video>` tag.
        // `/library/file` above stays the download path. MP4/MOV play in a
        // browser and on the native clients; AVI does not, so the client keys
        // off the extension and shows a download instead for `.avi`.
        videoUrl: knownType === 'video'
          ? `${LIBRARY_API_BASE}/video?path=${encodeURIComponent(libPath)}&v=${Math.round(stat.mtimeMs)}`
          : undefined,
        // FITS files get a server-rendered JPEG (colorized MTF autostretch) so
        // clients never decode the raw FITS just to preview it. TIFF gets the
        // same treatment via /tiff-thumbnail: a Dwarf's `img_stacked_all.tif`
        // is 32-bit float scene-linear data (measured min 251, max 9,672,048),
        // and sharp's plain resize+encode reads that as scRGB where 1.0 is
        // white, clipping every pixel to a blank square. tiffThumbnail.ts
        // decodes the true samples and autostretches them the same way FITS
        // does before ever handing bytes to sharp. Both endpoints generate on
        // demand, so this is emitted whether or not the thumb has been
        // rendered yet. `previewUrl` is a larger 1024px tier for full-screen
        // viewing.
        thumbUrl: knownType === 'fits'
          ? fitsPreviewUrl(libPath, stat.mtimeMs)
          : isTiff
            ? `${LIBRARY_API_BASE}/tiff-thumbnail?v=${TIFF_THUMBNAIL_PIPELINE_VERSION}&path=${encodeURIComponent(libPath)}`
            // PNG needs a server-side conversion (a 16-bit PNG from Dwarf
            // stacking cannot be shown by a browser <img> at all); JPEG does
            // not, but still benefits from the bounded, cached resize.
            : hasRenderedTier
              ? `${LIBRARY_API_BASE}/file/thumbnail?path=${encodeURIComponent(libPath)}&v=${Math.round(stat.mtimeMs)}`
              : undefined,
        previewUrl: knownType === 'fits'
          ? fitsPreviewUrl(libPath, stat.mtimeMs, 'preview')
          : isTiff
            ? `${LIBRARY_API_BASE}/tiff-thumbnail?v=${TIFF_THUMBNAIL_PIPELINE_VERSION}&size=preview&path=${encodeURIComponent(libPath)}`
            : hasRenderedTier
              ? `${LIBRARY_API_BASE}/file/thumbnail?w=2048&h=2048&path=${encodeURIComponent(libPath)}&v=${Math.round(stat.mtimeMs)}`
              : undefined,
        subIndex: parsed.subIndex || null,
      };
    })
    .filter((card): card is NonNullable<typeof card> => card !== null);

  // Linked (non-copied) source files: same gap and same fix as
  // getLocalSessions above — a libraryFiles row is a linked file's only
  // representation, so it never appears in `realEntries` (nothing to walk off
  // disk under `objDir`). `libPath` is `row.relPath` directly, already the
  // full `@src/<id>/...` form the client-facing URLs below need — there is no
  // separate "object folder" to be relative to, unlike a managed file's
  // `folderName + '/' + entry.relPath`.
  const linkedCards = getLibraryFilesForObject(objectId)
    .filter(row => row.sourceId !== null)
    .filter(row => !sessionDate || sessionDateForRow(row) === sessionDate)
    .map(row => {
      const resolved = resolveLibraryFile(row.relPath);
      // A row that no longer resolves (source disabled, or removed since the
      // last rescan marked it) is left out rather than shown as a broken
      // card; Step 5's rescan is what reconciles the row itself.
      if (!resolved) return null;
      // The rescan records each linked file's size and time, and marks the ones it no longer finds, so the row
      // answers without touching the source folder. Only a row with no recorded time asks the disk.
      let stat: { size: number; mtimeMs: number };
      const recorded = row.missingSince === null ? rowStat(row) : undefined;
      if (recorded) {
        stat = recorded;
      } else {
        try {
          stat = fs.statSync(resolved.abs);
        } catch {
          return null;
        }
      }
      const fname = row.fileName;
      const parsed = parseFilename(fname);
      const knownType: FileCategory = getFileCategory(fname);
      const roleFileType = row.role === 'stacked' || row.role === 'sub' || row.role === 'thumbnail' || row.role === 'video'
        ? row.role : null;
      const knownFileType: 'stacked' | 'sub' | 'thumbnail' | 'video' | 'other' =
        roleFileType ?? (
          parsed.type === 'stacked' || parsed.type === 'sub' || parsed.type === 'thumbnail' || parsed.type === 'video'
            ? parsed.type : 'other');
      const libPath = row.relPath;
      const isTiff = /\.tiff?$/i.test(fname);
      const isJpeg = /\.jpe?g$/i.test(fname);
      const needsRasterConversion = /\.png$/i.test(fname) || isTiff;
      const hasRenderedTier = needsRasterConversion || isJpeg;
      return {
        name: fname,
        size: stat.size,
        type: knownType,
        fileType: knownFileType,
        path: libPath,
        sessionFolder: null,
        exposure: parsed.exposure || null,
        filter: parsed.filter || null,
        timestamp: parsed.timestamp || null,
        date: parsed.date || null,
        frameCount: parsed.frameCount || null,
        isThumbnail: row.role === 'thumbnail' || parsed.isThumbnail,
        hasHistory: withHistory.has(`file:${libPath}`),
        previewable: true,
        downloadUrl: `${LIBRARY_API_BASE}/file?path=${encodeURIComponent(libPath)}&v=${Math.round(stat.mtimeMs)}`,
        videoUrl: knownType === 'video'
          ? `${LIBRARY_API_BASE}/video?path=${encodeURIComponent(libPath)}&v=${Math.round(stat.mtimeMs)}`
          : undefined,
        thumbUrl: knownType === 'fits'
          ? fitsPreviewUrl(libPath, stat.mtimeMs)
          : isTiff
            ? `${LIBRARY_API_BASE}/tiff-thumbnail?v=${TIFF_THUMBNAIL_PIPELINE_VERSION}&path=${encodeURIComponent(libPath)}`
            : hasRenderedTier
              ? `${LIBRARY_API_BASE}/file/thumbnail?path=${encodeURIComponent(libPath)}&v=${Math.round(stat.mtimeMs)}`
              : undefined,
        previewUrl: knownType === 'fits'
          ? fitsPreviewUrl(libPath, stat.mtimeMs, 'preview')
          : isTiff
            ? `${LIBRARY_API_BASE}/tiff-thumbnail?v=${TIFF_THUMBNAIL_PIPELINE_VERSION}&size=preview&path=${encodeURIComponent(libPath)}`
            : hasRenderedTier
              ? `${LIBRARY_API_BASE}/file/thumbnail?w=2048&h=2048&path=${encodeURIComponent(libPath)}&v=${Math.round(stat.mtimeMs)}`
              : undefined,
        subIndex: parsed.subIndex || null,
      };
    })
    .filter((card): card is NonNullable<typeof card> => card !== null);

  return [...managedCards, ...linkedCards]
    .sort((a, b) => (a.timestamp || '').localeCompare(b.timestamp || ''));
}

// ─── Observation-style queries (calendar + detail) ───────────────────────────

interface NightTally {
  /** Each file's capture stamp with its name: `nightTimes` tells a re-stack's stamp from the rest. */
  timestamps: { fileName: string; timestamp: string }[];
  fileCount: number;
  // Distinct stacked captures, keyed by basename so a FITS+JPG pair of the
  // same stack counts once.
  stackedKeys: Set<string>;
  fitsCount: number;
  subFrameCount: number;
  stackedImageFile: string | null;
  /** The device's own `_thn.jpg`. Not counted as a file of the night, but the only picture a session that kept nothing else has. */
  thumbnailFile: string | null;
  /** A mosaic's combined `stacked.jpg`, preferred over a panel stack. */
  mosaicPreviewFile: string | null;
  /** True when stackedImageFile is a JPEG, so a later JPEG can displace a
   *  costly earlier pick. See getLocalSessions for the reasoning. */
  stackedImageIsCheap: boolean;
}

/** The nights the telescope wrote its own record of. One whose files are gone is still a night that was shot. */
const recordedNights = (objectId: string): string[] =>
  [...new Set(getCaptureInfoForObject(objectId).flatMap(r => (r.sessionDate ? [r.sessionDate] : [])))].sort();

/** What an object's files say about one of its nights. */
interface NightSummary {
  date: string;
  start: string | null;
  end: string | null;
  fileCount: number;
  stackedCount: number;
  fitsCount: number;
  subFrameCount: number;
  mosaicPreviewFile: string | null;
  stackedImageFile: string | null;
  thumbnailFile: string | null;
}
interface ObjectNights {
  nights: NightSummary[];
  /** The telescope most of a night's files came from, by night. */
  telescopes: [string, string][];
}

const isObjectNights = (v: unknown): v is ObjectNights =>
  typeof v === 'object' && v !== null && 'nights' in v && Array.isArray(v.nights) && 'telescopes' in v && Array.isArray(v.telescopes);

/**
 * An object's nights as the calendar shows them. Stored until the object's files, its logged nights or its deleted
 * nights change (storedTotals.ts), so the calendar does not read every file in the library each time it opens.
 */
function objectNights(objectId: string, folderName: string): ObjectNights {
  const sessionDates = stmts.getSessions.all(objectId).map(r => r.date);
  const deletedDates = new Set(stmts.getDeletedSessions.all(objectId).map(r => r.date));
  // Taken before the files are read, so a change made meanwhile leaves a fingerprint the next call does not match.
  const fingerprint = objectFingerprint(objectId, 'calendar', PARSER_VERSION, [...sessionDates].sort(), [...deletedDates].sort(), recordedNights(objectId));
  const stored = fingerprint && readStored(objectId, 'calendar', fingerprint);
  if (isObjectNights(stored)) return stored;
  const value = readObjectNights(objectId, folderName, deletedDates);
  if (fingerprint) store(objectId, 'calendar', fingerprint, value);
  return value;
}

function readObjectNights(objectId: string, folderName: string, deletedDates: Set<string>): ObjectNights {
  const objDir = path.join(getLibraryDir(), folderName);
  // A linked-only object has no managed folder at all: its files are `libraryFiles` rows pointing at the user's own
  // drive. Skipping the object here left every night of a linked folder off the calendar until something (a
  // processed image) happened to create the folder. Skip only the disk walk, as getLocalSessions does.
  const hasManagedDir = objectFolderPresent(objectId, objDir);

  // Layout-aware: a nested object keeps its files inside per-session
  // directories, so an object-level readdir would report it as having no
  // files at all and it would show up empty on the calendar.
  const entries = hasManagedDir ? listIndexedEntries(objectId, objDir, getObjectLayout(objectId)) : [];
  const identity = resolverFor(objectId);
  if (hasManagedDir) {
    // An indexed object is healed by the library index, not by this read. reconcileStaleSessionDates parses bare
    // filenames, so it takes basenames.
    if (!isObjectIndexed(objectId)) {
      try { reconcileStaleSessionDates(objectId, entries.map(e => e.fileName)); } catch { /* best-effort */ }
    }
    try { reconcileSessionTelescopesFromFiles(objectId); } catch { /* best-effort */ }
  }
  // After the healing above, which can move a night to another date.
  const sessionDates = stmts.getSessions.all(objectId).map(r => r.date);

  // Group files by session date
  const sessionMap = new Map<string, NightTally>();

  // Seed from DB so note-only manual entries appear on the calendar
  for (const d of [...sessionDates, ...recordedNights(objectId)]) {
    if (d === 'unknown') continue;
    if (deletedDates.has(d)) continue;
    if (!sessionMap.has(d)) {
      sessionMap.set(d, { timestamps: [], fileCount: 0, stackedKeys: new Set(), fitsCount: 0, subFrameCount: 0, stackedImageFile: null, thumbnailFile: null, mosaicPreviewFile: null, stackedImageIsCheap: false });
    }
  }

  for (const entry of entries) {
    const fname = entry.fileName;
    // The stored facts when the index has them, the parse otherwise: a calendar over 40,000 files must not parse 40,000 names.
    const parsed = factsOf(entry);
    const date = identity.session(entry.relPath);
    if (parsed.isThumbnail) {
      // A thumbnail is no file of the night and starts no session, but a night that kept only the device's thumbnail
      // (the telescope's stack was not imported) has no other picture of its own. Without it the card falls back to
      // the catalog reference image, which is not something the telescope took.
      const night = date ? sessionMap.get(date) : undefined;
      if (night && !night.thumbnailFile) night.thumbnailFile = entry.relPath;
      continue;
    }
    if (!date) continue; // skip files we can't assign a session date to
    if (deletedDates.has(date)) continue; // a deleted night stays deleted, even if its files could not be removed
    // Get-or-create, so the entry is in hand from the branch that made it
    // instead of being re-fetched and asserted non-null.
    let s = sessionMap.get(date);
    if (!s) {
      s = { timestamps: [], fileCount: 0, stackedKeys: new Set(), fitsCount: 0, subFrameCount: 0, stackedImageFile: null, thumbnailFile: null, mosaicPreviewFile: null, stackedImageIsCheap: false };
      sessionMap.set(date, s);
    }
    s.fileCount++;
    const isRoot = isSessionRootFile(entry.relPath, fname, entry.sessionFolder);
    if (isMosaicSessionPreview(objectId, fname, isRoot) && !s.mosaicPreviewFile) {
      s.mosaicPreviewFile = entry.relPath;
    }
    if (parsed.timestamp) s.timestamps.push({ fileName: fname, timestamp: parsed.timestamp });
    // Keyed on the object-relative path: every nested session has its own
    // `stacked.jpg`, which a basename key would merge into one stack.
    if (parsed.type === 'stacked' && !isEmptyFits(fname, entry.stat)) s.stackedKeys.add(entry.relPath.slice(0, entry.relPath.length - path.extname(fname).length));
    if (parsed.type === 'sub') s.subFrameCount++;
    const ext = parsed.extension?.toLowerCase();
    if (ext === '.fit' || ext === '.fits') s.fitsCount++;
    // stacked.jpg never reaches here: parsed.type for that bare filename is
    // 'other', not 'stacked' (see parseFilenameFormat's final fallback), and
    // this map only ever tracks the `parsed.type === 'stacked'` branch below
    // — so, unlike getLocalSessions/getLocalFiles, there is no device-preview
    // case to gate on a superior-stack sibling here.
    const isViewableImage = (ext === '.jpg' || ext === '.jpeg' || ext === '.png' || ext === '.tif' || ext === '.tiff')
      && !isDwarfInternalArtifact(fname);
    // Cheap-first, same reasoning as getLocalSessions: a costly pick means a
    // ~100 MB sharp decode per calendar card on a thumbnail-cache miss.
    const isCheapImage = ext === '.jpg' || ext === '.jpeg';
    if (parsed.type === 'stacked' && isViewableImage
      && (!s.stackedImageFile || (isCheapImage && !s.stackedImageIsCheap))) {
      // Object-relative, because it is turned into a `<folderName>/<path>` URL.
      s.stackedImageFile = entry.relPath;
      s.stackedImageIsCheap = isCheapImage;
    }
  }

  // Linked (non-copied) files: a libraryFiles row is their only representation, so the walk above never saw them.
  // Same rules as getLocalSessions: the row's role is the type, its date is already the observing night, and a
  // night the user deleted stays off.
  for (const row of getLibraryFilesForObject(objectId)) {
    if (!row.sourceId || row.missingSince) continue;
    const date = sessionDateForRow(row);
    if (!date || deletedDates.has(date)) continue;
    const parsed = parseFilename(row.fileName);
    const isThumbnail = row.role === 'thumbnail' || parsed.isThumbnail;
    if (isThumbnail) continue;
    let s = sessionMap.get(date);
    if (!s) {
      s = { timestamps: [], fileCount: 0, stackedKeys: new Set(), fitsCount: 0, subFrameCount: 0, stackedImageFile: null, thumbnailFile: null, mosaicPreviewFile: null, stackedImageIsCheap: false };
      sessionMap.set(date, s);
    }
    s.fileCount++;
    const type = row.role === 'stacked' || row.role === 'sub' || row.role === 'video' ? row.role : parsed.type;
    if (parsed.timestamp) s.timestamps.push({ fileName: row.fileName, timestamp: parsed.timestamp });
    if (type === 'stacked' && !isEmptyFits(row.fileName, rowStat(row))) s.stackedKeys.add(row.relPath.slice(0, row.relPath.length - path.extname(row.fileName).length));
    if (type === 'sub') s.subFrameCount++;
    if (getFileCategory(row.fileName) === 'fits') s.fitsCount++;
    const ext = parsed.extension?.toLowerCase();
    const isViewableImage = (ext === '.jpg' || ext === '.jpeg' || ext === '.png' || ext === '.tif' || ext === '.tiff')
      && !isDwarfInternalArtifact(row.fileName);
    const isCheapImage = ext === '.jpg' || ext === '.jpeg';
    if (type === 'stacked' && isViewableImage && (!s.stackedImageFile || (isCheapImage && !s.stackedImageIsCheap))) {
      // Already the full '@src/<id>/...' path, not object-relative.
      s.stackedImageFile = row.relPath;
      s.stackedImageIsCheap = isCheapImage;
    }
  }

  const nights: NightSummary[] = [];
  for (const [date, session] of sessionMap) {
    nights.push({
      date,
      ...nightTimes(session.timestamps),
      fileCount: session.fileCount,
      stackedCount: session.stackedKeys.size,
      fitsCount: session.fitsCount,
      subFrameCount: session.subFrameCount,
      mosaicPreviewFile: session.mosaicPreviewFile,
      stackedImageFile: session.stackedImageFile,
      thumbnailFile: session.thumbnailFile,
    });
  }
  return { nights, telescopes: [...dominantTelescopeByDate(objectId)] };
}

/** Works out the nights of every object that changed since the last time, letting other requests in between, so that
 *  `getLocalObservations` right after it only reads stored rows. */
export async function warmCalendar(): Promise<void> {
  const turn = takeTurns();
  for (const obj of db.prepare<[], { objectId: string; folderName: string }>(
    'SELECT objectId, folderName FROM libraryObjects WHERE deleted = 0',
  ).all()) {
    // An object the index has not walked cannot be stored, so reading it here would only read it twice.
    if (isObjectIndexed(obj.objectId)) {
      objectNights(obj.objectId, obj.folderName || obj.objectId);
      storePicturedNights(obj.objectId);
    }
    await turn();
  }
}

export function getLocalObservations() {
  const LIBRARY_DIR = getLibraryDir();
  const configsByProfile = opticalConfigsByProfile();
  // Typed prepared statement — SQL trust boundary enforced by libraryObjects schema.
  interface MinObjectRow {
    objectId: string;
    folderName: string;
    objectName: string | null;
    catalogId: string | null;
    objectType: string | null;
    constellation: string | null;
    ra: string | null;
    dec: string | null;
    primaryTelescopeId: string | null;
  }
  const getLocalObservationsObjsStmt = db.prepare<[], MinObjectRow>(
    `SELECT objectId, folderName, objectName, catalogId, objectType, constellation, ra, dec, primaryTelescopeId
     FROM libraryObjects WHERE deleted = 0`,
  );
  const objects = getLocalObservationsObjsStmt.all();
  // The nights the Library counts.
  const picturedByObject = picturedNightsByObject(objects.map(o => o.objectId));

  // ensureLibraryDir is a no-op if the directory exists; route handlers can assume the dir is present after this
  // returns. Only a library with nothing indexed yet needs the disk here: once every object is indexed this read
  // makes no filesystem call at all.
  if (objects.length === 0 || objects.some(o => !isObjectIndexed(o.objectId))) {
    if (!fs.existsSync(LIBRARY_DIR)) fs.mkdirSync(LIBRARY_DIR, { recursive: true });
  }

  // Processed-image counts for every session in one pass, keyed `objectId|date`.
  const processedCountByKey = new Map<string, number>();
  for (const r of db.prepare<[], { objectId: string; date: string | null; n: number }>(
    'SELECT objectId, date, COUNT(*) as n FROM sessionProcessedImages GROUP BY objectId, date',
  ).all()) {
    if (r.date === null) continue; // Dwarf RESTACKED auto-import — not tied to a session
    processedCountByKey.set(`${r.objectId}|${r.date}`, r.n);
  }

  // The most recent renderable processed image per session, library-wide in
  // one pass — same auto-thumbnail priority as getLocalSessions, applied here
  // so the calendar card matches what the object page and observation page
  // show for the same session. See that function's comment for why this beats
  // the raw stacked-file fallback below.
  const folderNameByObjectId = new Map(objects.map(o => [o.objectId, o.folderName || o.objectId]));
  const processedThumbByKey = new Map<string, string>(); // "objectId|date" -> folderName/processed/filename
  for (const r of db.prepare<[], { objectId: string; date: string | null; filename: string }>(
    'SELECT objectId, date, filename FROM sessionProcessedImages ORDER BY uploadedAt DESC',
  ).all()) {
    if (r.date === null) continue; // Dwarf RESTACKED auto-import — not tied to a session
    const key = `${r.objectId}|${r.date}`;
    if (processedThumbByKey.has(key)) continue; // already have the newest for this session
    if (!isRenderableProcessedName(r.filename)) continue;
    const folderName = folderNameByObjectId.get(r.objectId) ?? r.objectId;
    processedThumbByKey.set(key, `${folderName}/processed/${r.filename}`);
  }

  const observations: Array<{
    id: string;
    objectId: string;
    objectName: string;
    catalogId: string;
    type: string;
    constellation: string;
    date: string;
    hasPicture: boolean;
    startTime: string | null;
    endTime: string | null;
    fileCount: number;
    stackedCount: number;
    fitsCount: number;
    subFrameCount: number;
    processedCount: number;
    thumbnailUrl: string;
    ra: string | null;
    dec: string | null;
    hasNotes: boolean;
    telescopeId: string | null;
  }> = [];

  for (const obj of objects) {
    const objectId = obj.objectId;
    // One notes query per object, not one per night: the calendar carries every
    // session of every object, so a per-night lookup was 97,640 statements for
    // 9,764 objects (measured), and it grows with sessions, not objects.
    const noteDates = new Set(getNotesForObject(objectId).map(n => n.date));
    const folderName = obj.folderName || objectId;
    const found = objectNights(objectId, folderName);
    // An object the index has not walked is not in that list, so it is asked here, from the disk like the rest of it.
    const pictured = new Set(picturedByObject.get(objectId) ?? picturedNights(objectId));
    const sessionRows = stmts.getSessions.all(objectId);
    // Tombstones: a night the user deleted stays off the calendar even when its
    // files could not be unlinked (the `failed` path in deleteLocalSession
    // leaves them on disk). getLocalSessions filters these at every step; this
    // reader is its near-clone and must agree.
    const deletedDates = new Set(stmts.getDeletedSessions.all(objectId).map(r => r.date));
    // User-crowned per-session preview wins over the object-level thumbnail.
    const sessionImageMap = new Map<string, string>();
    for (const r of sessionRows) {
      if (r.sessionImage && !deletedDates.has(r.date)) sessionImageMap.set(r.date, r.sessionImage);
    }
    // Per-file attribution is ground truth; the session row's telescopeId is
    // the fallback for a night whose files carry no id.
    const telescopeByFiles = new Map(found.telescopes);
    const telescopeIdByDate = new Map<string, string | null>(
      sessionRows.map(r => [r.date, telescopeByFiles.get(r.date) ?? r.telescopeId]),
    );

    // A managed file's path is object-relative and needs the folder in front; a linked file's is already complete.
    const libPathOf = (file: string): string => (file.startsWith(`${LINKED_SOURCE_DIR_NAME}/`) ? file : `${folderName}/${file}`);

    const sessionRowByDate = new Map(sessionRows.map(r => [r.date, r]));
    for (const session of found.nights) {
      const { date } = session;
      if (deletedDates.has(date)) continue;
      const note = noteDates.has(date);
      const obsTelescopeId = telescopeIdByDate.get(date) ?? obj.primaryTelescopeId ?? null;
      observations.push({
        id: `${objectId}_${date}`,
        objectId,
        objectName: obj.objectName || objectId,
        catalogId: obj.catalogId || objectId,
        type: obj.objectType || 'Unknown',
        constellation: obj.constellation || 'Unknown',
        date,
        hasPicture: pictured.has(date),
        startTime: session.start,
        endTime: session.end,
        fileCount: session.fileCount,
        stackedCount: session.stackedCount,
        fitsCount: session.fitsCount,
        subFrameCount: session.subFrameCount,
        processedCount: processedCountByKey.get(`${objectId}|${date}`) ?? 0,
        thumbnailUrl: (() => {
          // Every branch routes a still image (jpg/png/tif) through the
          // thumbnail resize: PNG/TIF for format conversion, JPEG so a calendar
          // card never downloads a 30-50 MB mosaic stack whole. A crowned file
          // the route would reject still serves raw.
          const cardUrlFor = (relPath: string) =>
            /\.(jpe?g|png|tiff?)$/i.test(relPath)
              ? `${LIBRARY_API_BASE}/file/thumbnail?path=${encodeURIComponent(relPath)}`
              : `${LIBRARY_API_BASE}/file?path=${encodeURIComponent(relPath)}`;
          const crowned = sessionImageMap.get(date);
          if (crowned) return cardUrlFor(crowned);
          // No explicit crown: the most recent processed image wins next, same
          // priority as getLocalSessions, so the calendar card agrees with the
          // object page and the observation page for the same session.
          const processedThumb = processedThumbByKey.get(`${objectId}|${date}`);
          if (processedThumb) return cardUrlFor(processedThumb);
          // The combined mosaic preview beats a panel stack: it is the only
          // image that shows every panel of the capture.
          if (session.mosaicPreviewFile) {
            return cardUrlFor(libPathOf(session.mosaicPreviewFile));
          }
          if (session.stackedImageFile) {
            return cardUrlFor(libPathOf(session.stackedImageFile));
          }
          // The telescope's own thumbnail of that night, ahead of the catalog picture of the object.
          if (session.thumbnailFile) {
            return cardUrlFor(folderName + '/' + session.thumbnailFile);
          }
          return `${LIBRARY_API_BASE}/objects/${encodeURIComponent(objectId)}/thumbnail`;
        })(),
        ra: obj.ra || null,
        dec: obj.dec || null,
        hasNotes: !!note,
        telescopeId: obsTelescopeId,
        ...(() => {
          // List view: cached FITS focal length only (the background fill and
          // the object page read the headers), never a file read per night.
          const row = sessionRowByDate.get(date);
          const optics = resolveSessionOptics(
            obsTelescopeId,
            row ? { opticalConfigId: row.opticalConfigId, fileFocalMm: row.focalResolved === 1 ? row.fileFocalMm : null } : null,
            configsByProfile,
          );
          return { optics, rigKey: rigKey(obsTelescopeId, optics) };
        })(),
      });
    }
  }

  observations.sort((a, b) => b.date.localeCompare(a.date));
  return observations;
}

// ─── Observation-site coordinates (world map) ───────────────────────────────

export interface ObservationLocation {
  objectId: string;
  date: string;
  objectName: string;
  catalogId: string;
  telescopeId: string | null;
  lat: number;
  lon: number;
  /** 'fits' = precise (from the file); 'settings' = fell back to an observing site. */
  source: 'fits' | 'settings';
}

/**
 * Every imported observation that has a known location, for the world map.
 * Resolution (and the FITS-coordinate cache behind it) lives in
 * sessionLocation.ts, which the detail page and the weather lookup share.
 */
export async function getObservationLocations(): Promise<ObservationLocation[]> {
  if (!fs.existsSync(getLibraryDir())) return [];

  const out: ObservationLocation[] = [];

  await warmCalendar();
  const turn = takeTurns();
  for (const obs of getLocalObservations()) {
    // A night whose files were never asked for their position has them opened here, once.
    await turn();
    const { objectId, date } = obs;

    const loc = sessionLocation(objectId, date);
    const { lat, lon } = loc;
    if (lat === null || lon === null) continue; // no location for this session
    // Annotated instead of `as const`-ing each arm: the declared type is what
    // ObservationLocation.source already says, so the literals check against
    // it rather than being asserted into it.
    // 'fits' on the wire means "the files placed it" (a FITS header, a DWARF
    // stacked.jpg's GPS, or a saved site those coordinates matched).
    const source: ObservationLocation['source'] = resolvedFromFiles(loc) ? 'fits' : 'settings';

    out.push({
      objectId,
      date,
      objectName: obs.objectName,
      catalogId: obs.catalogId,
      telescopeId: obs.telescopeId,
      lat,
      lon,
      source,
    });
  }

  return out;
}

export async function getLocalObservationDetail(objectId: string, date: string) {
  // Heal a stale session→telescope stamp against the per-file table before
  // reading anything off the row (see reconcileSessionTelescopesFromFiles).
  try { reconcileSessionTelescopesFromFiles(objectId); } catch { /* best-effort */ }
  const obj = stmts.getObject.get(objectId);
  const files = getLocalFiles(objectId, date);

  const times = nightTimes(files
    // Filter preserves non-null timestamps; the predicate narrows via typeof
    // so the subsequent `.map` can read timestamp as a string without casting.
    .filter((f): f is typeof f & { timestamp: string } => !f.isThumbnail && typeof f.timestamp === 'string')
    .map(f => ({ fileName: f.name, timestamp: f.timestamp })));

  // Distinct stacked captures: a stack exported as both FITS and JPG shares a
  // basename, so dedupe on the name-without-extension to count it once.
  const stackedCount = new Set(
    files.filter(f => f.fileType === 'stacked' && !f.isThumbnail && !isEmptyFits(f.name, f))
      .map(f => f.name.slice(0, f.name.length - path.extname(f.name).length)),
  ).size;
  const fitsCount = files.filter(f => f.type === 'fits').length;
  const subFrameCount = files.filter(f => f.fileType === 'sub').length;
  const processedCount = stmts.getProcessedImages.all(objectId, date).length;

  const note = getNote(objectId, date) || null;
  const record = (await nightRecordsOf(objectId)).find(n => n.night === date);

  // Where this session was captured from. See sessionLocation.ts for the
  // precedence: an explicit site tag, then what the files recorded, then the
  // default site.
  const location = sessionLocation(objectId, date);
  const coordinates = location.lat !== null && location.lon !== null
    ? { lat: location.lat, lon: location.lon }
    : null;

  // Sort: stacked first, then images, then FITS subs by index/timestamp
  const sortedFiles = [...files].sort((a, b) => {
    if (a.fileType === 'stacked' && b.fileType !== 'stacked') return -1;
    if (a.fileType !== 'stacked' && b.fileType === 'stacked') return 1;
    if (a.type === 'image' && b.type === 'fits') return -1;
    if (a.type === 'fits' && b.type === 'image') return 1;
    if (a.subIndex != null && b.subIndex != null) return a.subIndex - b.subIndex;
    return (a.timestamp || '').localeCompare(b.timestamp || '');
  });

  const sessionImagePath = (() => {
    const row = stmts.getSessionImage.get(objectId, date);
    return row?.sessionImage ?? null;
  })();

  return {
    id: `${objectId}_${date}`,
    objectId,
    objectName: obj?.objectName || objectId,
    catalogId: obj?.catalogId || objectId,
    type: obj?.objectType || 'Unknown',
    constellation: obj?.constellation || 'Unknown',
    date,
    startTime: times.start,
    endTime: times.end,
    fileCount: sortedFiles.filter(f => !f.isThumbnail).length,
    stackedCount,
    fitsCount,
    subFrameCount,
    processedCount,
    thumbnailUrl: `${LIBRARY_API_BASE}/objects/${encodeURIComponent(objectId)}/thumbnail`,
    ra: obj?.ra || null,
    dec: obj?.dec || null,
    magnitude: obj?.magnitude ?? null,
    distanceLy: obj?.distanceLy ?? null,
    description: obj?.description || '',
    wikiUrl: obj?.wikiUrl || null,
    sizeArcmin: obj?.sizeArcmin || null,
    hasNotes: !!note,
    sessionImage: sessionImagePath,
    // What the device itself recorded about this night, parsed from its own
    // sidecar. `captureRuns` is plural because one night can hold several runs
    // at different exposure and gain; `capture` is the rolled-up view, with
    // exposure/gain/filter left null when the runs disagree.
    capture: summarizeSessionCapture(getCaptureInfoForSession(objectId, date)),
    captureRuns: getCaptureInfoForSession(objectId, date),
    // The night's totals exactly as the object page counts them (integration-time.md), so the two pages agree.
    night: record ? cardFigures(record) : null,
    files: sortedFiles,
    note,
    coordinates,
    weather: (() => {
      const row = stmts.getSession.get(objectId, date);
      if (!row || row.temperature == null) return null;
      const weather: SessionWeather = {
        temperature: row.temperature,
        cloudCover: row.cloudCover,
        humidity: row.humidity,
        windSpeed: row.windSpeed,
        dewPoint: row.dewPoint,
        visibility: row.visibility,
        precipProb: row.precipProb,
      };
      return weather;
    })(),
    ...(() => {
      // Per-file attribution is ground truth — the session row's single
      // telescopeId goes stale on a mixed night or a legacy mis-stamp.
      const row = stmts.getSession.get(objectId, date);
      const telescopeId = dominantTelescopeForSession(objectId, date) ?? row?.telescopeId ?? obj?.primaryTelescopeId ?? null;
      // Which optical train (see sessionOptics.ts): `optics.source` says
      // whether it was chosen, read from the FITS focal length, or the
      // telescope's only configuration.
      const optics = resolveSessionOptics(
        telescopeId,
        row ? {
          opticalConfigId: row.opticalConfigId,
          fileFocalMm: fitsFocalForSession(objectId, date, row),
          // Read after the focal length: a first look at the night reads both from the same header.
          fileCamera: fileCameraForSession(objectId, date),
        } : null,
        opticalConfigsByProfile(),
      );
      // The filter set by hand for the night (nightFilter.ts), null when its files decide.
      return { telescopeId, optics, rigKey: rigKey(telescopeId, optics), filterOverride: row?.filterOverride ?? null };
    })(),
    // NULL means "not explicitly tagged"" — the coordinates then come from the
    // files, or from the default site when the files carry none. Reported
    // unresolved so the client can tell an explicit tag apart from a fallback.
    siteId: location.siteId,
    /** 'fits' / 'exif' = the capture files recorded these coordinates (a FITS
     *  header, or a DWARF stacked.jpg's GPS); 'site' = they came from an
     *  observing site. Lets the UI avoid implying the user picked a location
     *  they never chose. */
    locationSource: location.source,
    /** The name to show for the location. A transient "From image data" site is
     *  not in the site list, so the client cannot look this up itself. */
    locationLabel: location.site.name,
    /** What the capture files recorded, reported even when a site tag outranks
     *  it, so the UI can offer a way back to it. */
    fileCoordinates: location.fileCoords,
    /** Which kind of file `fileCoordinates` came from. */
    fileCoordinatesSource: location.fileCoordsSource,
    /** Altitude the files recorded, in metres (a DWARF writes it with its GPS). */
    fileElevationM: location.fileElevationM,
    /** The saved site the file coordinates fell within 50 m of, when the
     *  session is untagged. The location then is that site, chosen by the files. */
    matchedSite: location.matchedSite,
    /** Zone of the place it was shot from: a telescope stamps its files with that place's wall clock. */
    timeZone: siteTimeZone({
      latitude: coordinates?.lat ?? location.fileCoords?.lat ?? null,
      longitude: coordinates?.lon ?? location.fileCoords?.lon ?? null,
      timezone: location.site.timezone,
    }),
  };
}

// ─── Session deletes / mutations ────────────────────────────────────────────

function rememberDeletedFile(objectId: string, date: string, fileName: string, bytes: number): void {
  db.prepare('INSERT OR IGNORE INTO libraryDeletedFiles (objectId, date, fileName, bytes) VALUES (?, ?, ?, ?)')
    .run(objectId, date, fileName, bytes);
}

function forgetDeletedFiles(objectId: string, date: string): void {
  db.prepare('DELETE FROM libraryDeletedFiles WHERE objectId = ? AND date = ?').run(objectId, date);
}

/** {@link deletedFileKey} of every file this object's deleted nights held. */
export function deletedFileKeys(objectId: string): Set<string> {
  return new Set(db.prepare<[string], { fileName: string; bytes: number }>(
    'SELECT fileName, bytes FROM libraryDeletedFiles WHERE objectId = ?',
  ).all(objectId).map(r => deletedFileKey(r.fileName, r.bytes)));
}

/** A file's size, or null once it is gone. */
async function sizeOnDisk(absPath: string): Promise<number | null> {
  try { return (await fs.promises.stat(absPath)).size; } catch { return null; }
}

/** Every file still under a session folder, as paths relative to the object
 *  folder (posix), hidden and OS files included. Deeper than four levels, a
 *  folder is listed as itself rather than walked. */
function sessionFolderLeftovers(objDir: string, sessionFolder: string): string[] {
  const out: string[] = [];
  const walk = (rel: string, depth: number) => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(path.join(objDir, rel), { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      const child = `${rel}/${ent.name}`;
      if (ent.isDirectory() && depth < 4) walk(child, depth + 1);
      else out.push(child);
    }
  };
  walk(sessionFolder, 1);
  return out;
}

/**
 * Delete all local files for a specific session date and tombstone that date
 * so it is never re-imported from the telescope.
 */
export async function deleteLocalSession(objectId: string, date: string): Promise<{ failed: string[] }> {
  const failed: string[] = [];
  // Resolve (and contain) the object directory BEFORE touching the DB: the
  // folder name falls back to the raw id on a DB miss, so an uncontained join
  // let a traversal id unlink files anywhere the server can write.
  const objDir = resolveContainedObjectDir(objectId);
  if (!objDir) return { failed };

  // Update DB FIRST
  const existing = stmts.getObject.get(objectId);
  if (!existing) {
    const cat = resolveCatalogMeta(objectId);
    stmts.upsertObject.run(objectId, objectId, 0, new Date().toISOString(), 0, null,
      cat.catalogId, cat.objectName, cat.objectType, cat.constellation,
      cat.description, cat.magnitude, cat.ra, cat.dec, cat.distanceLy);
  }
  stmts.addSessionTombstone.run(objectId, date, new Date().toISOString());
  stmts.removeSession.run(objectId, date);
  // The sidecar that produced this is deleted below, so its parsed record goes
  // with it rather than lingering as a row describing files that are gone.
  deleteCaptureInfoForSession(objectId, date);

  // Now safe to remove files. Membership comes from the resolver, not from
  // re-parsing the name: once the importer stops rewriting filenames, a file's
  // session lives in its libraryFiles row and the name may carry no date at all.
  const folderName = getFolderName(objectId);
  const layout = getObjectLayout(objectId);
  const identity = resolverFor(objectId);
  const rows = new Map(getLibraryFilesForObject(objectId).map(r => [r.relPath, r]));
  const shared = sharesFolder(objectId);
  const emptiedDirs = new Set<string>();
  if (fs.existsSync(objDir)) {
    const entries = listObjectFiles(objDir, layout);
    // A session folder that holds only this night goes in one step, whatever it holds. A shared folder is left to the
    // file-by-file pass below, which knows which files are this object's.
    const movedDirs = new Set<string>();
    const nightDirs = shared ? [] : new Set(entries.flatMap(e => (e.sessionFolder && identity.session(e.relPath) === date ? [e.sessionFolder] : [])));
    for (const dir of nightDirs) {
      const onlyThisNight = sessionFolderLeftovers(objDir, dir).every(rel => {
        // Hidden files are caches of the others (.thumbs).
        if (rel.split('/').some(part => part.startsWith('.'))) return true;
        // Looked up across every object: `rows` holds only this one's.
        const row = getLibraryFileRow(`${folderName}/${rel}`);
        if (row && row.objectId !== objectId) return false;
        const night = identity.session(rel);
        return night === null || night === date;
      });
      if (!onlyThisNight) continue;
      // Sizes are read before the move: they are how a later import knows these files were deleted.
      const gone: { names: Set<string>; bytes: number | null }[] = [];
      await forEachAtOnce(entries.filter(e => e.sessionFolder === dir && (isRealFile(e.fileName) || isSidecarFile(e.fileName))), async e => {
        const row = rows.get(`${folderName}/${e.relPath}`);
        gone.push({ names: new Set([e.fileName, row?.originalName ?? e.fileName]), bytes: row?.bytes ?? await sizeOnDisk(path.join(objDir, e.relPath)) });
      });
      if (!moveToLibraryTrash(path.join(objDir, dir))) continue;
      movedDirs.add(dir);
      for (const { names, bytes } of gone) {
        if (bytes !== null) for (const name of names) rememberDeletedFile(objectId, date, name, bytes);
      }
      for (const relPath of rows.keys()) {
        if (relPath.startsWith(`${folderName}/${dir}/`)) deleteLibraryFileRow(relPath);
      }
    }
    await forEachAtOnce(entries, async entry => {
      if (entry.sessionFolder && movedDirs.has(entry.sessionFolder)) return;
      // Sidecars go with the session they describe. They are outside
      // isRealFile's image-only allowlist, so they have to be named explicitly
      // or a deleted session would leave its shotsInfo.json behind (and the
      // session directory would never be pruned because it isn't empty).
      if (!isRealFile(entry.fileName) && !isSidecarFile(entry.fileName)) return;
      if (identity.session(entry.relPath) !== date) return;
      const row = rows.get(`${folderName}/${entry.relPath}`);
      // A file recorded as another object's stays. In a folder another object shares, so does one with no row at all.
      if (!row && (shared || getLibraryFileRow(`${folderName}/${entry.relPath}`))) return;
      const bytes = row?.bytes ?? await sizeOnDisk(path.join(objDir, entry.relPath));
      // A file that could not be removed keeps its row, so the library still lists what is on disk.
      if (!await removeFile(path.join(objDir, entry.relPath))) {
        failed.push(entry.relPath);
        return;
      }
      deleteLibraryFileRow(`${folderName}/${entry.relPath}`);
      // Both names: a folder import may have renamed it, and the next import offers the source's name.
      if (bytes !== null) {
        for (const name of new Set([entry.fileName, row?.originalName ?? entry.fileName])) rememberDeletedFile(objectId, date, name, bytes);
      }
      if (entry.sessionFolder) emptiedDirs.add(entry.sessionFolder);
    });
    // A nested session folder is one capture of this night, so the whole folder
    // goes with it: the Dwarf's working files (img_reference, img_stacked_counter,
    // Thumbnail/, a thumbnail with no capture date) have no night of their own and
    // would otherwise be left behind. It is kept only when something in it still
    // belongs elsewhere: another night, another object, or a file that would not unlink.
    for (const dir of emptiedDirs) {
      const leftovers = sessionFolderLeftovers(objDir, dir);
      const keep = leftovers.some(rel => {
        if (failed.includes(rel)) return true;
        const row = getLibraryFileRow(`${folderName}/${rel}`);
        if (row && row.objectId !== objectId) return true;
        const night = identity.session(rel);
        return night !== null && night !== date;
      });
      if (keep) continue;
      if (!await removeFolder(path.join(objDir, dir))) continue;
      for (const rel of leftovers) {
        if (rows.has(`${folderName}/${rel}`)) deleteLibraryFileRow(`${folderName}/${rel}`);
      }
    }
  }

  // Recount remaining files
  try {
    const remaining = fs.existsSync(objDir)
      ? listObjectFiles(objDir, layout).filter(e => isRealFile(e.fileName))
      : [];
    stmts.updateObjectFileCount.run(remaining.length, objectId);
  } catch (err) {
    // The delete already happened; a stale count is logged, not thrown.
    console.warn(`[library] Could not recount files for ${objectId} after deleting ${date}:`, err);
  }
  // The night is gone, so the measurements kept for its deleted frames have nothing left to steady.
  forgetDeletedFrames(objectId, date);
  // A shared folder has one manifest, which is not this object's to rewrite.
  if (!shared) writeObjectManifest(objectId, folderName);
  return { failed };
}

/**
 * Un-tombstone a deleted session so it becomes eligible for sync again.
 *
 * Mirrors restoreLocalObject: the local files `deleteLocalSession` removed are
 * gone, and this does not bring them back. It only clears the block on
 * re-syncing this date, which is the one thing a tombstone with no restore
 * path could never undo. Deliberately does not re-add a `librarySessions` row
 * — there is nothing to show for this date until a sync actually repopulates
 * it with files.
 *
 * Returns false when the date was not tombstoned, so the route can tell
 * "already restored" from "nothing happened".
 */
export function restoreLocalSession(objectId: string, date: string): boolean {
  if (!stmts.isSessionTombstoned.get(objectId, date)) return false;
  stmts.removeSessionTombstone.run(objectId, date);
  forgetDeletedFiles(objectId, date);
  return true;
}

export interface DeletedSessionSummary {
  objectId: string;
  folderName: string;
  objectName: string | null;
  date: string;
  deletedAt: string | null;
}

/**
 * Every currently-tombstoned session, most recently deleted first, for an
 * object that is not itself fully deleted (that object's sessions already show
 * up as one entry in listDeletedObjects — listing them again individually here
 * would just be a confusing duplicate of the same restore decision).
 */
export function listDeletedSessions(): DeletedSessionSummary[] {
  return stmts.getDeletedSessionRows.all().map(row => ({
    objectId: row.objectId,
    folderName: row.folderName,
    objectName: row.objectName ?? null,
    date: row.date,
    deletedAt: row.deletedAt ?? null,
  }));
}

/**
 * Delete only the raw sub-frame (.fit/.fits) files for a specific session date.
 * Leaves stacked images, thumbnails, and other files for that session intact.
 */
export async function deleteSessionSubFrames(objectId: string, date: string): Promise<{ deleted: number; failed: string[] }> {
  // Contained resolution before any unlink — see deleteLocalSession above.
  const objDir = resolveContainedObjectDir(objectId);
  if (!objDir) return { deleted: 0, failed: [] };
  let deleted = 0;
  const failed: string[] = [];
  const folderName = getFolderName(objectId);
  const layout = getObjectLayout(objectId);
  const identity = resolverFor(objectId);
  if (fs.existsSync(objDir)) {
    await forEachAtOnce(listObjectFiles(objDir, layout), async entry => {
      if (!isRealFile(entry.fileName)) return;
      if (identity.role(entry.relPath) !== 'sub') return;
      if (identity.session(entry.relPath) !== date) return;
      // The row goes only with its file. A failed unlink keeps the row and is reported.
      if (!await removeFile(path.join(objDir, entry.relPath))) {
        failed.push(entry.relPath);
        return;
      }
      deleted++;
      deleteLibraryFileRow(`${folderName}/${entry.relPath}`);
    });
  }
  try {
    const remaining = fs.existsSync(objDir)
      ? listObjectFiles(objDir, layout).filter(e => isRealFile(e.fileName))
      : [];
    stmts.updateObjectFileCount.run(remaining.length, objectId);
  } catch { /* ignore */ }
  // No sub-frame is left in the night to grade, so the kept measurements of its deleted frames go too.
  forgetDeletedFrames(objectId, date);
  writeObjectManifest(objectId, folderName);
  return { deleted, failed };
}

/**
 * Delete specific files from one object folder, with the same bookkeeping
 * `deleteSessionSubFrames` does.
 *
 * The caller decides *which* files are safe to remove; this function owns the
 * mechanical part — containment, unlink, row, file count, manifest — so that every
 * deletion path keeps the library's records consistent. Splitting it that way is
 * deliberate: the policy for "safe to remove" belongs to whatever justified the
 * deletion, while the bookkeeping has to be identical everywhere or the library
 * ends up listing files that are not on disk.
 *
 * Each path is checked twice: `resolveContainedObjectDir` proves it stays inside the
 * library root, and the extra prefix check proves it stays inside *this* object's
 * folder. The first alone is not enough, because
 * `resolveContainedObjectDir(id, '..', 'OtherObject', 'f.fit')` resolves to a sibling
 * object and is still a descendant of the library root.
 *
 * A path that is not a regular file is skipped rather than removed: a symlink in a
 * file's place is something else wearing its name, and unlinking it would remove
 * something no record describes.
 */
export async function deleteLocalFilesByRelPath(objectId: string, relPaths: string[]): Promise<{ deleted: number }> {
  const objDir = resolveContainedObjectDir(objectId);
  if (!objDir) return { deleted: 0 };
  const folderName = getFolderName(objectId);
  let deleted = 0;

  await forEachAtOnce(relPaths, async relPath => {
    const segments = relPath.split('/');
    if (segments.length === 0 || segments.some(s => s === '' || s === '.' || s === '..')) return;

    const abs = resolveContainedObjectDir(objectId, ...segments);
    if (!abs || !abs.startsWith(objDir + path.sep)) return;
    if (!isRealFile(path.basename(abs))) return;

    try {
      const stat = await fs.promises.lstat(abs);
      if (!stat.isFile()) return;
      await fs.promises.unlink(abs);
      deleted++;
      deleteLibraryFileRow(`${folderName}/${relPath}`);
      dropImageFavorites(`${folderName}/${relPath}`);
    } catch {
      // Already gone, or unreadable. Either way there is nothing more to record.
    }
  });

  try {
    const remaining = fs.existsSync(objDir)
      ? listObjectFiles(objDir, getObjectLayout(objectId)).filter(e => isRealFile(e.fileName))
      : [];
    stmts.updateObjectFileCount.run(remaining.length, objectId);
  } catch { /* ignore */ }
  writeObjectManifest(objectId, folderName);
  return { deleted };
}

/**
 * Recompute an object's file count from the disk and rewrite its per-object
 * manifest.
 *
 * The tail that every path adding or removing library files needs. Split out
 * because deletion and archive-restore both require it, and they must not disagree
 * about how the count is derived: it is counted from what is actually on disk
 * rather than adjusted by a delta, so a count that has drifted corrects itself the
 * next time anything changes.
 */
export function refreshObjectFileCount(objectId: string): void {
  const objDir = resolveContainedObjectDir(objectId);
  if (!objDir) return;
  try {
    const remaining = fs.existsSync(objDir)
      ? listObjectFiles(objDir, getObjectLayout(objectId)).filter(e => isRealFile(e.fileName))
      : [];
    stmts.updateObjectFileCount.run(remaining.length, objectId);
  } catch { /* ignore */ }
  writeObjectManifest(objectId, getFolderName(objectId));
}

/**
 * Move a single observation (session) from one object to another.
 * Moves all files for that date on disk and updates all DB records.
 *
 * `only`, when given, narrows the move to those files of the night (paths
 * relative to the source object folder). If the night keeps other files on the
 * source, it stays there with its note and processed images. If nothing else is
 * left, those move too. Either way no tombstone is written: this is the importer
 * refiling files, not the user removing a night, and the target's other frames of
 * that date must still import.
 */
export function moveObservation(
  fromObjectId: string,
  date: string,
  toObjectId: string,
  only?: ReadonlySet<string>,
): { moved: number } {
  if (fromObjectId === toObjectId) {
    throw new Error('Source and target objects are the same');
  }

  // Both ends contained. The target matters as much as the source here: an
  // uncontained `path.join(root, getFolderName(toObjectId))` let an admin (or a
  // leaked admin token) mkdir+rename a session into any directory on the host.
  const fromDir = resolveContainedObjectDir(fromObjectId);
  const toDir = resolveContainedObjectDir(toObjectId);
  if (!fromDir || !toDir) return { moved: 0 };
  const toFolderName = getFolderName(toObjectId);

  // Find files to move. Object-relative paths, so a nested source keeps its
  // session directory and lands under the same directory in the target.
  const fromFolderName = getFolderName(fromObjectId);
  const fromLayout = getObjectLayout(fromObjectId);
  const identity = resolverFor(fromObjectId);
  const fromDirExists = fs.existsSync(fromDir);
  const allFiles = fromDirExists
    ? listObjectFiles(fromDir, fromLayout).filter(e => isRealFile(e.fileName))
    : [];
  const nightFiles = allFiles.filter(e => identity.session(e.relPath) === date);
  const filesToMove = only ? nightFiles.filter(e => only.has(e.relPath)) : nightFiles;
  // Part of the night stays: the session, its note and its processed images stay with it.
  const partial = filesToMove.length < nightFiles.length;

  // Ensure target directory exists
  if (!fs.existsSync(toDir)) {
    fs.mkdirSync(toDir, { recursive: true });
  }

  // Moving a nested session into a flat target (or vice versa) would leave the
  // target holding both shapes at once, which no read path can explain. Adopt
  // the source's shape when the target has no files of its own; otherwise keep
  // the session's directory only when both sides agree it is nested.
  const targetHasFiles = fs.existsSync(toDir)
    && listObjectFiles(toDir, getObjectLayout(toObjectId)).length > 0;
  const keepSessionDirs = targetHasFiles
    ? getObjectLayout(toObjectId) === 'nested' && fromLayout === 'nested'
    : fromLayout === 'nested';

  /**
   * Where a source entry lands inside the target object folder.
   *
   * "A file with this name is already there" is not "this is the same file": two objects can each own
   * a `stacked.jpg` with different bytes. Only an identical file may be dropped in favor of the one
   * already at the destination; a different one keeps its bytes and lands under a numeric suffix.
   * Answered once per entry so the file move and the libraryFiles row follow the same name.
   */
  const destRelCache = new Map<string, string>();
  const destRelFor = (e: { relPath: string; fileName: string }): string => {
    const hit = destRelCache.get(e.relPath);
    if (hit) return hit;
    const srcAbs = path.join(fromDir, e.relPath);
    const natural = keepSessionDirs ? e.relPath : e.fileName;
    let rel = natural;
    for (let n = 2; fs.existsSync(path.join(toDir, rel)) && !sameFileBytesSync(path.join(toDir, rel), srcAbs); n++) {
      const ext = path.posix.extname(natural);
      rel = `${natural.slice(0, natural.length - ext.length)}_${n}${ext}`;
    }
    destRelCache.set(e.relPath, rel);
    return rel;
  };

  // Move files on disk.
  // If the destination already has an identical file (e.g. from a previous partial
  // move or auto-import re-downloading from the telescope), remove the source copy.
  // A same-named file with different bytes is kept under a numeric suffix instead.
  let moved = 0;
  const movedDirs = new Set<string>();
  for (const entry of filesToMove) {
    const destRel = destRelFor(entry);
    const src = path.join(fromDir, entry.relPath);
    const dest = path.join(toDir, destRel);
    if (entry.sessionFolder) movedDirs.add(entry.sessionFolder);
    if (fs.existsSync(dest)) {
      // destRelFor only leaves a name taken when the bytes are identical: the stale source copy can go.
      try { fs.unlinkSync(src); moved++; } catch { /* ignore */ }
    } else {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      moveFileAcrossDevices(src, dest);
      moved++;
    }
  }

  // A later re-stack on the telescope still holds these frames, so the object they left must not count them again.
  recordDepartedStacks(fromObjectId, toObjectId, date, filesToMove.map(e => ({
    fileName: e.fileName, telescopeId: getLibraryFileRow(`${fromFolderName}/${e.relPath}`)?.telescopeId ?? null,
  })));

  // Follow the files in libraryFiles. A row already sitting at the destination
  // path means the target owns that file now, so the source row is dropped
  // rather than moved onto it (relPath is UNIQUE).
  for (const entry of filesToMove) {
    const destRel = destRelFor(entry);
    const fromRel = `${fromFolderName}/${entry.relPath}`;
    if (getLibraryFileRow(`${toFolderName}/${destRel}`)) {
      deleteLibraryFileRow(fromRel);
    } else {
      moveLibraryFileRow(fromRel, toObjectId, toFolderName, destRel);
    }
  }

  // Drop session directories the move emptied out.
  for (const dir of movedDirs) {
    const abs = path.join(fromDir, dir);
    try {
      if (fs.readdirSync(abs).length === 0) fs.rmdirSync(abs);
    } catch { /* not empty or unreadable — leave it */ }
  }

  // Processed images live in a separate `<objectFolder>/processed/` directory
  // with rows in `sessionProcessedImages` keyed by objectId+date. Their
  // `proc_*` filenames never parse to a session date, so the loop above skips
  // them — move their files and reassign their rows explicitly.
  const processedRows = partial ? [] : stmts.getProcessedImages.all(fromObjectId, date);
  let processedMoved = 0;
  // A processed image that lands under a new name: row id and the filename its row must carry afterwards.
  const processedRenames: Array<{ id: string; filename: string }> = [];
  if (processedRows.length > 0) {
    const fromProcessedDir = path.join(fromDir, 'processed');
    const toProcessedDir = path.join(toDir, 'processed');
    if (!fs.existsSync(toProcessedDir)) fs.mkdirSync(toProcessedDir, { recursive: true });
    for (const row of processedRows) {
      const src = path.join(fromProcessedDir, row.filename);
      const dest = path.join(toProcessedDir, row.filename);
      if (!fs.existsSync(src)) continue; // row's file already gone — DB row still reassigned below
      let landing = row.filename;
      let landingPath = dest;
      if (fs.existsSync(dest) && sameFileBytesSync(dest, src)) {
        // The very same picture is already there (an earlier partial move): drop this copy.
        try { fs.unlinkSync(src); } catch (err) {
          console.warn(`[library] move ${fromObjectId}/${date}: could not remove duplicate processed image ${row.filename}:`, err instanceof Error ? err.message : err);
        }
        continue;
      }
      // Two different pictures can share a `proc_` name. The one already at the destination keeps its name and this one
      // lands under a numeric suffix, the way session files do, so neither is lost.
      for (let n = 2; fs.existsSync(landingPath); n++) {
        const ext = path.extname(row.filename);
        landing = `${row.filename.slice(0, row.filename.length - ext.length)}_${n}${ext}`;
        landingPath = path.join(toProcessedDir, landing);
      }
      if (landing !== row.filename) processedRenames.push({ id: row.id, filename: landing });
      moveFileAcrossDevices(src, landingPath);
      processedMoved++;
    }
  }

  // Update DB in a transaction
  const updateDb = db.transaction(() => {
    // Ensure target object exists in DB
    const targetExists = stmts.getObject.get(toObjectId);
    if (!targetExists) {
      const cat = resolveCatalogMeta(toObjectId);
      stmts.upsertObject.run(toObjectId, toFolderName, 0, new Date().toISOString(), 0, null,
        cat.catalogId, cat.objectName, cat.objectType, cat.constellation,
        cat.description, cat.magnitude, cat.ra, cat.dec, cat.distanceLy);
    }
    // An empty target adopts the source's shape. Must run after the upsert
    // above: setObjectLayout is an UPDATE, so doing it earlier would silently
    // no-op and leave a nested folder being read as flat.
    if (!targetHasFiles && keepSessionDirs) setObjectLayout(toObjectId, 'nested');

    // Tombstone the source session so it cannot resurface from disk (e.g. if
    // auto-import re-downloads the files from the telescope into the source folder).
    if (!only) stmts.addSessionTombstone.run(fromObjectId, date, new Date().toISOString());

    // The target date is live again the moment these files land on it. Without this, moving a night
    // A -> B -> A leaves A's tombstone in place: the files move back, the route reports `moved`, and
    // the night is hidden from every read that filters tombstoned dates. Source and target are
    // never the same object (guarded at the top), so this cannot undo the tombstone above.
    // Only when something actually landed: a move that found no files on the source still runs this
    // transaction, and clearing the target's tombstone then would resurrect a night the user deleted
    // there without moving anything onto it.
    if (moved > 0 || processedMoved > 0) {
      stmts.removeSessionTombstone.run(toObjectId, date);
      forgetDeletedFiles(toObjectId, date);
    }

    // Move note if one exists, joining it to the target's own note for that night
    const noteMoved = !partial && moveNote(fromObjectId, date, toObjectId);

    // A picture that had to land under a new name carries that name in its row.
    for (const r of processedRenames) {
      db.prepare('UPDATE sessionProcessedImages SET filename = ? WHERE id = ?').run(r.filename, r.id);
    }

    // Reassign processed-image rows so they surface under the target object.
    if (!partial) {
      db.prepare('UPDATE sessionProcessedImages SET objectId = ? WHERE objectId = ? AND date = ?')
        .run(toObjectId, fromObjectId, date);
    }
    // The night's processed images went with it: both objects' statuses follow what they now hold.
    if (processedRows.length > 0) {
      syncProcessingStatus(fromObjectId);
      syncProcessingStatus(toObjectId);
    }

    // Recount files for both objects
    const fromRemaining = fs.existsSync(fromDir)
      ? listObjectFiles(fromDir, getObjectLayout(fromObjectId)).filter(e => isRealFile(e.fileName))
      : [];
    stmts.updateObjectFileCount.run(fromRemaining.length, fromObjectId);

    const toFiles = listObjectFiles(toDir, getObjectLayout(toObjectId)).filter(e => isRealFile(e.fileName));
    stmts.updateObjectFileCount.run(toFiles.length, toObjectId);

    // A night that moves whole takes its session row along: weather, place, site and telescope are stored nowhere else.
    // Its picture path would still name the source's folder. IGNORE: a target that has the night keeps its own row.
    const rowMoved = !partial && (!only || filesToMove.length > 0) && db.prepare(
      'UPDATE OR IGNORE librarySessions SET objectId = ?, sessionImage = NULL WHERE objectId = ? AND date = ?',
    ).run(toObjectId, fromObjectId, date).changes > 0;

    // Sessions for source: every night it has except the moved one, files or not, plus any night found on
    // disk. Fresh resolvers: the rows moved above, so the ones built before the move are stale.
    const fromIdentity = resolverFor(fromObjectId);
    const fromSessionSet = new Set(stmts.getSessions.all(fromObjectId).map(s => s.date).filter(d => partial || d !== date));
    for (const entry of fromRemaining) {
      const night = fromIdentity.session(entry.relPath);
      if (night && (partial || night !== date)) fromSessionSet.add(night);
    }
    retainSessions(fromObjectId, fromSessionSet);

    // Rebuild sessions for target from actual files on disk
    const toIdentity = resolverFor(toObjectId);
    const toSessionSet = new Set<string>();
    for (const entry of toFiles) {
      const night = toIdentity.session(entry.relPath);
      if (night) toSessionSet.add(night);
    }
    // Snapshot any manual (DB-only) sessions on the target before clearing
    // No cast: getSessions is already declared as db.prepare<[string],
    // LibrarySessionRow>, so `.all()` returns rows that carry `date`. The old
    // `as { date: string }[]` re-stated a narrower shape the statement had
    // already proven, which is exactly the kind of claim that goes stale.
    const existingTargetSessions = stmts.getSessions.all(toObjectId);
    // A logged night landed here, so it is live again too. Without a note, only when the target holds no files of that
    // date: those belong to a night the user deleted there, and would come back with it.
    if (noteMoved || (rowMoved && !toSessionSet.has(date))) stmts.removeSessionTombstone.run(toObjectId, date);
    const manualDates = existingTargetSessions
      .map(s => s.date)
      .filter(d => !toSessionSet.has(d));
    retainSessions(toObjectId, new Set([...toSessionSet, ...manualDates]));

    // Update target catalog metadata (might have been unknown before)
    const cat = resolveCatalogMeta(toObjectId);
    db.prepare(
      `UPDATE libraryObjects SET catalogId=?, objectName=?, objectType=?, constellation=?,
       description=?, magnitude=?, ra=?, dec=?, distanceLy=?, lastImport=?, deleted=0, deletedAt=NULL
       WHERE objectId=?`
    ).run(cat.catalogId, cat.objectName, cat.objectType, cat.constellation,
      cat.description, cat.magnitude, cat.ra, cat.dec, cat.distanceLy, new Date().toISOString(), toObjectId);
  });
  updateDb();

  writeObjectManifest(fromObjectId, fromFolderName);
  writeObjectManifest(toObjectId, toFolderName);

  return { moved };
}

// ─── Telescope reassignment ─────────────────────────────────────────────────

/** Look up which telescope captured a session, falling back to the object's
 *  primaryTelescopeId when the session itself is unstamped (legacy data).
 *  Used by per-session sync/resync routes so re-pulling files always targets
 *  the telescope that originally captured them, regardless of which scope
 *  is currently "active" in Settings. */
export function getSessionTelescopeId(objectId: string, date: string): string | null {
  const row = stmts.getSession.get(objectId, date);
  if (row?.telescopeId) return row.telescopeId;
  const obj = stmts.getObject.get(objectId);
  return obj?.primaryTelescopeId ?? null;
}

/** Look up an object's primaryTelescopeId directly, for callers that don't
 *  have a specific session date to check first (e.g. a per-object import
 *  triggered without an explicit telescope). */
export function getObjectPrimaryTelescopeId(objectId: string): string | null {
  return stmts.getObject.get(objectId)?.primaryTelescopeId ?? null;
}

/** Whether the library has this object at all. */
export function libraryHasObject(objectId: string): boolean {
  return stmts.getObject.get(objectId) !== undefined;
}

const setLibraryFileTelescope = db.prepare('UPDATE libraryFiles SET telescopeId = ? WHERE relPath = ?');

/** Reassign a session (objectId+date) to a different telescope. Returns
 *  true if a row was updated. Side effect: refreshes the object's
 *  primaryTelescopeId from the new session-count distribution.
 *
 *  The session row alone is not enough: every read prefers the night's per-file telescope ids
 *  (`dominantTelescopeByDate`), and `reconcileSessionTelescopesFromFiles` rewrites the session row
 *  from them. A reassignment that touched only `librarySessions` therefore answered `updated: true`
 *  and changed nothing the user could see. Both move in one transaction. */
export function reassignSessionTelescope(objectId: string, date: string, telescopeId: string): boolean {
  const updateDb = db.transaction((): boolean => {
    // A configuration chosen for the old telescope means nothing on the new
    // one, so the choice goes back to "let the files decide" when the
    // telescope actually changes.
    const update = db.prepare(
      `UPDATE librarySessions
          SET opticalConfigId = CASE WHEN telescopeId IS ? THEN opticalConfigId ELSE NULL END,
              telescopeId = ?
        WHERE objectId = ? AND date = ?`,
    ).run(telescopeId, telescopeId, objectId, date);
    if (update.changes === 0) return false;

    // Processed images are keyed by the session separately and never parse to a session date, so
    // `sessionDateForRow` returns null for them and they keep their own stamp.
    for (const row of getLibraryFilesForObject(objectId)) {
      if (sessionDateForRow(row) !== date) continue;
      if (row.telescopeId === telescopeId) continue;
      setLibraryFileTelescope.run(telescopeId, row.relPath);
    }
    // A frame that took its scale from the old telescope's optics has to be measured again.
    forgetBorrowedScaleMetrics(objectId);

    // Recompute primaryTelescopeId based on the new session distribution.
    const top = db
      .prepare<[string], { telescopeId: string; n: number }>(
        `SELECT telescopeId, COUNT(*) as n FROM librarySessions
           WHERE objectId = ? AND telescopeId IS NOT NULL
           GROUP BY telescopeId ORDER BY n DESC LIMIT 1`,
      )
      .get(objectId);
    if (top?.telescopeId) {
      stmts.setObjectPrimaryTelescope.run(top.telescopeId, objectId);
    }
    return true;
  });
  return updateDb();
}

/** Move every night of one telescope to another (Settings > "Reassign all", for replaced
 *  hardware). Same rule as {@link reassignSessionTelescope}, for the whole library: the session
 *  rows, the files the reads prefer, and each object's primary telescope move together in one
 *  transaction, and an optical configuration chosen for the old telescope goes back to "let the
 *  files decide". A night whose files name another telescope is left to those files.
 *  Same-id is a no-op. The caller checks that both telescopes exist. */
export function reassignAllSessionsTelescope(fromId: string, toId: string): { sessionsUpdated: number; objectsUpdated: number } {
  if (fromId === toId) return { sessionsUpdated: 0, objectsUpdated: 0 };
  const result = db.transaction(() => {
    const sessions = db.prepare(
      'UPDATE librarySessions SET telescopeId = ?, opticalConfigId = NULL WHERE telescopeId = ?',
    ).run(toId, fromId);
    db.prepare('UPDATE libraryFiles SET telescopeId = ? WHERE telescopeId = ?').run(toId, fromId);
    // A linked folder keeps stamping its telescope on new nights, so it moves too.
    db.prepare('UPDATE librarySources SET telescopeId = ?, opticalConfigId = NULL WHERE telescopeId = ?').run(toId, fromId);
    const objects = db.prepare(
      'UPDATE libraryObjects SET primaryTelescopeId = ? WHERE primaryTelescopeId = ?',
    ).run(toId, fromId);
    return { sessionsUpdated: Number(sessions.changes ?? 0), objectsUpdated: Number(objects.changes ?? 0) };
  })();
  if (result.sessionsUpdated > 0) forgetBorrowedScaleMetrics();
  return result;
}

/**
 * Set the optical configuration of a session, or clear it with null (back to
 * "let the files decide"). The configuration must belong to the telescope
 * the session resolves to. Returns 'not_found' / 'wrong_telescope' / 'ok'.
 */
export function setSessionOptics(
  objectId: string,
  date: string,
  configId: string | null,
): 'ok' | 'not_found' | 'wrong_telescope' {
  const row = stmts.getSession.get(objectId, date);
  if (!row) return 'not_found';
  if (configId !== null) {
    const telescopeId = dominantTelescopeForSession(objectId, date) ?? row.telescopeId;
    const configs = telescopeId ? opticalConfigsByProfile().get(telescopeId) ?? [] : [];
    if (!configs.some(c => c.id === configId)) return 'wrong_telescope';
  }
  setSessionOpticalConfig(objectId, date, configId);
  return 'ok';
}

/** What a session's optical configuration shows now; undefined when the
 *  session does not exist. A request that omits the field (a Swift client
 *  drops a nil optional) reads this instead of clearing the choice. */
export function getSessionOpticalConfig(objectId: string, date: string): string | null | undefined {
  const row = stmts.getSession.get(objectId, date);
  return row ? row.opticalConfigId ?? null : undefined;
}

/**
 * Reassign a session (objectId+date) to a different observing site. `siteId:
 * null` clears the tag, which resolves back to the default site (see
 * sessionLocation.ts). Returns true if a row was updated.
 *
 * Side effect: nulls the session's cached weather columns. They were fetched
 * at the OLD site's coordinates and are now wrong for the new one; the caller
 * is expected to kick off backfillSessionWeather(objectId) afterward (the
 * route handler does this in the background) so the columns get re-filled at
 * the new coordinates instead of just going blank until the next import.
 */
export function reassignSessionSite(objectId: string, date: string, siteId: string | null): boolean {
  const update = db.prepare(
    `UPDATE librarySessions
        SET siteId = ?, temperature = NULL, cloudCover = NULL, humidity = NULL,
            windSpeed = NULL, dewPoint = NULL, visibility = NULL, precipProb = NULL
      WHERE objectId = ? AND date = ?`,
  ).run(siteId, objectId, date);
  return update.changes > 0;
}
