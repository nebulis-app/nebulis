/**
 * What the two frame-analysis stores hold for a file, and the generation counter that tells the
 * report cache its view is stale.
 *
 * These live apart from `service.ts` because the cascade belongs at the choke point where a library
 * row is deleted (`libraryFiles.ts`), and `service.ts` reaches the library through `observations.ts`:
 * importing it from there would close a cycle. This module imports nothing but the database.
 */
import db from '../db.js';

let generation = 0;

/** Bumped whenever the set of measured frames changes, so a cached report knows it is stale. */
export function frameAnalysisGeneration(): number {
  return generation;
}

export function bumpFrameAnalysisCache(): void {
  generation++;
}

/**
 * Drops the measurements of frames whose header gave no focal length, of one object or of all: their scale came from an
 * optical configuration (`opticsForFile`), so a change to a night's setup or to a configuration makes them stale. A
 * stored measurement is otherwise matched on the file alone and would keep the old scale. Reviews are kept.
 */
export function forgetBorrowedScaleMetrics(objectId?: string): void {
  const noFocal = "json_valid(metricsJson) AND json_extract(metricsJson, '$.rig.focal') IS NULL";
  if (objectId === undefined) db.prepare(`DELETE FROM frameMetrics WHERE ${noFocal}`).run();
  else db.prepare(`DELETE FROM frameMetrics WHERE ${noFocal} AND relPath IN (SELECT relPath FROM libraryFiles WHERE objectId = ?)`).run(objectId);
  bumpFrameAnalysisCache();
}

/**
 * Drops the measurement and the decision stored for a file that no longer exists.
 *
 * Every delete path in the library (a single file, a night's sub-frames, a session, an object, a
 * linked folder, a move) goes through `deleteLibraryFileRow`, so the cascade lives there: without
 * it, rows keyed by a path nothing can name again accumulate, and a later re-import of the same
 * filename silently inherits the old keep or reject.
 */
/**
 * Drops the kept measurements of an object's deleted frames, of one night or of all its nights: once the night or the
 * object itself is gone there is nothing left for them to steady.
 */
export function forgetDeletedFrames(objectId: string, night?: string): void {
  if (night === undefined) db.prepare('DELETE FROM frameMetricsDeleted WHERE objectId = ?').run(objectId);
  else db.prepare('DELETE FROM frameMetricsDeleted WHERE objectId = ? AND night = ?').run(objectId, night);
  bumpFrameAnalysisCache();
}

export function forgetFrameRows(relPath: string): void {
  db.prepare('DELETE FROM frameMetrics WHERE relPath = ?').run(relPath);
  db.prepare('DELETE FROM frameReview WHERE relPath = ?').run(relPath);
  // The failure row too, or a re-import of the same filename inherits "given up" and is never measured.
  db.prepare('DELETE FROM frameMeasureFailures WHERE relPath = ?').run(relPath);
  bumpFrameAnalysisCache();
}
