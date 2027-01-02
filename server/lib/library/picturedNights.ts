/**
 * The nights of an object that have a picture to show: a stacked file, sub-frame, video or processed image. An object
 * is counted by these (owner's rule, 2026-11-26): a night left with only a preview, only the device's record of it, or
 * only an entry made by hand is listed, and counts nothing.
 */
import db from '../db.js';
import { parseFilename } from '../telescopeFiles.js';
import { listObjectFiles } from './integration.js';
import { isObjectIndexed } from './libraryIndex.js';
import { readAllStored, readStored, rowsFingerprint, store } from './storedTotals.js';

const PICTURE_FILE = /\.(jpe?g|png|tiff?|fit|fits|fts|mp4|avi|mov)$/i;

/** A file that gives its night a picture: not a thumbnail, a text file or a sidecar. */
export function isPictureFile(fileName: string, role: string | null): boolean {
  return PICTURE_FILE.test(fileName) && role !== 'thumbnail' && !parseFilename(fileName).isThumbnail;
}

/** A finished picture shows a night that was shot. It makes none of its own, so its date has to be a night already. */
const FINISHED = `SELECT DISTINCT p.objectId, p.date FROM sessionProcessedImages p
  WHERE p.date IS NOT NULL AND p.date <> 'unknown'
    AND (EXISTS (SELECT 1 FROM librarySessions s WHERE s.objectId = p.objectId AND s.date = p.date)
      OR EXISTS (SELECT 1 FROM captureInfo c WHERE c.objectId = p.objectId AND c.sessionDate = p.date))`;

const prepareAll = () => ({
  processed: db.prepare<[string], { date: string | null }>('SELECT DISTINCT date FROM sessionProcessedImages WHERE objectId = ? ORDER BY date'),
  finished: db.prepare<[string], { objectId: string; date: string }>(`${FINISHED} AND p.objectId = ? ORDER BY p.date`),
  allFinished: db.prepare<[], { objectId: string; date: string }>(`${FINISHED} ORDER BY p.objectId, p.date`),
  deleted: db.prepare<[string], { date: string }>('SELECT date FROM libraryDeletedSessions WHERE objectId = ? ORDER BY date'),
  allDeleted: db.prepare<[], { objectId: string; date: string }>('SELECT objectId, date FROM libraryDeletedSessions ORDER BY objectId, date'),
});
let prepared: ReturnType<typeof prepareAll> | null = null;
/** Prepared on first use: objects.ts makes the table, and imports this file. */
const query = () => (prepared ??= prepareAll());

const known = (rows: readonly { date: string | null }[]): string[] => rows.flatMap(r => (r.date ? [r.date] : []));
const isDates = (value: unknown): value is string[] => Array.isArray(value) && value.every(d => typeof d === 'string');

/** The nights with a processed picture. */
export const processedNights = (objectId: string): string[] => known(query().processed.all(objectId));

/** The nights of the object that have a finished picture. */
const finishedNights = (objectId: string): string[] => known(query().finished.all(objectId));

export function picturedNights(objectId: string): Set<string> {
  const gone = new Set(known(query().deleted.all(objectId)));
  const nights = new Set(finishedNights(objectId).filter(d => !gone.has(d)));
  for (const { fileName, night, role, empty } of listObjectFiles(objectId)) {
    if (!empty && night && night !== 'unknown' && !nights.has(night) && isPictureFile(fileName, role())) nights.add(night);
  }
  return nights;
}

function stored(objectId: string, finishedDates: readonly string[], deletedDates: readonly string[], row: { fingerprint: string; value: unknown } | null): string[] {
  const fingerprint = rowsFingerprint(objectId, 'pictured', finishedDates, deletedDates);
  if (row && row.fingerprint === fingerprint && isDates(row.value)) return row.value;
  const nights = [...picturedNights(objectId)].sort();
  store(objectId, 'pictured', fingerprint, nights);
  return nights;
}

/** Works out and stores the nights of one object when something changed. The library list then only reads them. */
export function storePicturedNights(objectId: string): void {
  if (!isObjectIndexed(objectId)) return;
  const finishedDates = finishedNights(objectId);
  const deletedDates = known(query().deleted.all(objectId));
  const fingerprint = rowsFingerprint(objectId, 'pictured', finishedDates, deletedDates);
  if (isDates(readStored(objectId, 'pictured', fingerprint))) return;
  stored(objectId, finishedDates, deletedDates, null);
}

/**
 * The nights each object counts. For a list of the whole library: what was stored is read in one go, and only an
 * object that changed since is worked out. An object the index has not walked is left out, because its files are only
 * on the disk.
 */
export function picturedNightsByObject(objectIds: readonly string[]): Map<string, string[]> {
  const byObject = (rows: readonly { objectId: string; date: string | null }[]): Map<string, string[]> => {
    const out = new Map<string, string[]>();
    for (const { objectId, date } of rows) {
      if (!date) continue;
      const dates = out.get(objectId);
      if (dates) dates.push(date); else out.set(objectId, [date]);
    }
    return out;
  };
  const few = objectIds.length <= 50;
  const finishedDates = few ? null : byObject(query().allFinished.all());
  const deletedDates = few ? null : byObject(query().allDeleted.all());
  const rows = few ? null : readAllStored('pictured');
  const out = new Map<string, string[]>();
  for (const objectId of objectIds) {
    if (!isObjectIndexed(objectId)) continue;
    out.set(objectId, stored(
      objectId,
      finishedDates ? finishedDates.get(objectId) ?? [] : finishedNights(objectId),
      deletedDates ? deletedDates.get(objectId) ?? [] : known(query().deleted.all(objectId)),
      (rows ?? readAllStored('pictured', objectId)).get(objectId) ?? null,
    ));
  }
  return out;
}

/**
 * How many nights each family counts: an object and its mosaic shot on the same night are one night. Null when a folder
 * of the family is not indexed, and the caller keeps what it had.
 */
export function familyNightCounts(families: readonly (readonly string[])[]): (number | null)[] {
  const nights = picturedNightsByObject(families.flat());
  return families.map(ids => (ids.every(id => nights.has(id)) ? new Set(ids.flatMap(id => nights.get(id) ?? [])).size : null));
}

/** How many nights each object counts. */
export function picturedNightCounts(objectIds: readonly string[]): Map<string, number> {
  return new Map([...picturedNightsByObject(objectIds)].map(([id, nights]) => [id, nights.length]));
}
