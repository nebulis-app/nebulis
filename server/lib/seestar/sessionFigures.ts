/**
 * What the library holds for a logged session: the sub-frames of its object inside its time window, and their exposure. Worked out when a
 * session ends and after every import (the post-import pipeline's session-figures stage), and saved on the session, so the History page
 * reads a column instead of searching the library. Kept apart from sessionLibrary.ts, which imports the importer, so the pipeline can call it.
 */
import db from '../db.js';
import { lookupTimeZoneForCoordinates } from '../observerTimezone.js';
import { activeSiteTimeZone } from '../siteTimeZone.js';
import { addDaysToDateKey, localDateKey } from '../timezone.js';
import { resolveImportObjectId } from '../library/importObjectId.js';
import { SLACK_S, matchSubFrames, type SubFrameRow } from './sessionSubFrames.js';
import { sessionsNeedingLibraryFigures, setSessionLibraryFigures, distinctTargetsNeedingLibraryFigures, listSessionsOfNight, type LogSessionSummary } from './scopeLogStore.js';

const SLACK_MS = SLACK_S * 1000;

/** The library object id for a target name, by the importer's own naming ("M 81" is M81, "Lunar" is Moon). Null for no name. */
export function objectIdForTarget(target: string | null): string | null {
  const name = target?.trim();
  if (!name) return null;
  // The importer's own answer, so a common name ("Spider Nebula") is the IC417 the importer files its folder under, not `SpiderNebula`.
  const id = resolveImportObjectId(name);
  return id || null;
}

/** The Control sessions that imaged an object on one night, oldest first. A mosaic panel ("M42 r1c2") counts for its
 *  object, and the object's mosaic folder gets the same sessions. */
export function sessionsForObjectNight(objectId: string, night: string): LogSessionSummary[] {
  const base = (id: string) => id.replace(/_mosaic$/i, '');
  return listSessionsOfNight(night).filter(session => {
    const id = objectIdForTarget(session.target?.replace(/\s+r\d+c\d+\s*$/i, '') ?? null);
    return id !== null && base(id) === base(objectId);
  });
}

/** Where the work reads from and which clock it reads in. The defaults are the library and the session's own site; a test passes its own. */
export interface LibraryLookups {
  subFrames?: (objectId: string, dateKeys: string[], telescopeId: string) => SubFrameRow[];
  timeZone?: (session: LogSessionSummary) => string | null;
  /** The object a session's target resolves to. The refresh memoizes one per run so many sessions on one object cost one resolution. */
  objectIdForTarget?: (target: string | null) => string | null;
}

/**
 * Compiled once per placeholder count: `prepare()` compiles every call, and the refresh loop
 * runs this query once per session. The prepared-statement type keeps `all` as a plain rest call so
 * a dynamic `IN (?, ...)` list can be spread into it.
 */
interface DateKeyStatement { all(...params: string[]): unknown }
const subFrameStatements = new Map<number, DateKeyStatement>();
function subFrameStatement(dateCount: number): DateKeyStatement {
  let stmt = subFrameStatements.get(dateCount);
  if (!stmt) {
    const marks = Array.from({ length: dateCount }, () => '?').join(', ');
    stmt = db.prepare(
      `SELECT l.captureDate AS captureDate, l.captureTime AS captureTime, l.fileName AS fileName, h.exposureSec AS exposureSec
         FROM libraryFiles l LEFT JOIN subFrameHeaderCache h ON h.relPath = l.relPath
        WHERE l.objectId = ? AND l.role = 'sub' AND l.missingSince IS NULL AND l.captureDate IN (${marks})
          AND (l.telescopeId = ? OR l.telescopeId IS NULL)`,
    ) as unknown as DateKeyStatement;
    subFrameStatements.set(dateCount, stmt);
  }
  return stmt;
}

/**
 * The library's sub-frames of one object on the given dates, with the exposure the header cache read. Only this telescope's, or ones with
 * no telescope (a linked folder carries none), so two telescopes on one object are not counted together.
 */
function subFramesFromLibrary(objectId: string, dateKeys: string[], telescopeId: string): SubFrameRow[] {
  if (dateKeys.length === 0) return [];
  return subFrameStatement(dateKeys.length).all(objectId, ...dateKeys, telescopeId) as SubFrameRow[];
}

/** The zone the session's frame names were stamped in, taken to be the zone of where the session took place (its position), else the active site's. */
function sessionTimeZone(session: LogSessionSummary): string {
  if (session.latitude !== null && session.longitude !== null) return lookupTimeZoneForCoordinates(session.latitude, session.longitude) ?? activeSiteTimeZone();
  return activeSiteTimeZone();
}

/**
 * What the library holds for one session: its sub-frames inside the session's window and their exposure. Only for a finished session with
 * a library object and no frame count or exposure of its own; null for both otherwise.
 */
export function libraryFiguresFor(session: LogSessionSummary, lookups: LibraryLookups = {}): { frames: number | null; exposureS: number | null } {
  const objectId = (lookups.objectIdForTarget ?? objectIdForTarget)(session.target);
  if (objectId === null || session.endedAt === null || (session.framesStacked !== null && session.exposureS !== null)) return { frames: null, exposureS: null };
  const zone = (lookups.timeZone ?? sessionTimeZone)(session);
  // The local dates of the window's two ends, each widened by the slack, plus the day before each: every
  // row's captureDate is the raw date on the file now (linked folders included), and a frame a few seconds
  // either side of local midnight lives on the other calendar date.
  const edges = [Date.parse(session.startedAt) - SLACK_MS, Date.parse(session.endedAt) + SLACK_MS];
  const days = edges.map(ms => localDateKey(new Date(ms), zone));
  const dateKeys = [...new Set(days.flatMap(day => [addDaysToDateKey(day, -1), day]))].sort();
  return matchSubFrames(session, (lookups.subFrames ?? subFramesFromLibrary)(objectId, dateKeys, session.telescopeId), zone);
}

/**
 * Works out and saves the library figures of finished sessions that have none of their own. Called when a session ends and after every
 * import (the post-import pipeline's session-figures stage), so the History page reads a column instead of searching the library.
 * `objectIds` limits it to sessions of those library objects; omit it to cover every session (boot, nightly: this is also the backfill).
 * Returns how many sessions it looked at and how many changed.
 */
export function refreshSessionLibraryFigures(
  scope: { objectIds?: Iterable<string>; sessionId?: string } = {},
  lookups: LibraryLookups = {},
): { checked: number; changed: number } {
  const only = scope.objectIds === undefined ? null : new Set(scope.objectIds);
  // One object resolution per distinct target name, for the whole run. A refresh used to resolve every
  // session's target separately, which on a long history was dozens of prepared queries per pass. The
  // memo wraps whatever resolver the caller supplied, so a test's lookup and the scope filter agree.
  const resolveTarget = lookups.objectIdForTarget ?? objectIdForTarget;
  const targetIds = new Map<string | null, string | null>();
  const objectIdFor = (target: string | null): string | null => {
    if (!targetIds.has(target)) targetIds.set(target, resolveTarget(target));
    return targetIds.get(target) ?? null;
  };
  const lookupsFor = { ...lookups, objectIdForTarget: objectIdFor };
  // A scoped run asks SQL for just the targets whose objects it covers, so a library-wide sweep's cost
  // does not follow every session ever recorded.
  const targets = only === null
    ? undefined
    : distinctTargetsNeedingLibraryFigures().filter(target => {
      const objectId = objectIdFor(target);
      return objectId !== null && only.has(objectId);
    });
  if (targets !== undefined && targets.length === 0) return { checked: 0, changed: 0 };
  let checked = 0;
  let changed = 0;
  for (const session of sessionsNeedingLibraryFigures(targets === undefined ? {} : { targets })) {
    if (scope.sessionId !== undefined && session.id !== scope.sessionId) continue;
    checked += 1;
    const found = libraryFiguresFor(session, lookupsFor);
    if (found.frames === session.libraryFrames && found.exposureS === session.libraryExposureS) continue;
    setSessionLibraryFigures(session.id, found);
    changed += 1;
  }
  return { checked, changed };
}

