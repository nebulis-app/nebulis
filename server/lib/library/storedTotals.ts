/**
 * Has anything changed, and what was worked out last time.
 *
 * Database triggers (db.ts, `libraryFileChanges`) number every change to a file row, for the library and for its object.
 * Reading that number is one lookup, so a page can tell whether a stored answer still holds without reading the files it
 * came from. What was worked out is kept in `objectIntegrationTotals`, one row per object and kind, with a fingerprint
 * of everything it depends on. A fingerprint that no longer matches is worked out again; nothing has to clear a row.
 */
import crypto from 'crypto';
import db from '../db.js';
import { observingNightGroupingEnabled } from '../telescopeFiles.js';
import { getObjectLayout } from './libraryLayout.js';
import { indexedFolderExists, isObjectIndexed } from './libraryIndex.js';

/** Raise when the way a kind is worked out changes, so every stored row of it is worked out again.
 *  tests/backend/storedTotalsGuard.test.ts fails when the answers change and this does not. */
// calendar 2, record 2: a morning re-stack is filed under the night before. The record also keeps the exposure settings.
// calendar 3, record 3, pictured 2: an empty FITS file counts for nothing.
// record 4: a mosaic's time is divided by panel. record 5: also a DWARF's, and each layout of panels on its own.
export const STORED_VERSIONS = { calendar: 4, rate: 1, size: 1, roles: 1, linked: 1, record: 5, pictured: 2, goodHours: 1 } as const;
export type StoredKind = keyof typeof STORED_VERSIONS;

const stmts = {
  change: db.prepare<[string], { number: number }>('SELECT number FROM libraryFileChanges WHERE scope = ?'),
  nextObject: db.prepare<[string], { objectId: string }>('SELECT objectId FROM libraryFiles WHERE objectId > ? ORDER BY objectId LIMIT 1'),
  folder: db.prepare<[string], { folderName: string | null }>('SELECT folderName FROM libraryObjects WHERE objectId = ?'),
  get: db.prepare<[string, string], { fingerprint: string; totals: string }>(
    'SELECT fingerprint, totals FROM objectIntegrationTotals WHERE objectId = ? AND kind = ?',
  ),
  allOfKind: db.prepare<[string], { objectId: string; fingerprint: string; totals: string }>(
    'SELECT objectId, fingerprint, totals FROM objectIntegrationTotals WHERE kind = ?',
  ),
  oneOfKind: db.prepare<[string, string], { objectId: string; fingerprint: string; totals: string }>(
    'SELECT objectId, fingerprint, totals FROM objectIntegrationTotals WHERE objectId = ? AND kind = ?',
  ),
  put: db.prepare<[string, string, string, string, string]>(
    `INSERT INTO objectIntegrationTotals (objectId, kind, fingerprint, totals, computedAt) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(objectId, kind) DO UPDATE SET
       fingerprint = excluded.fingerprint, totals = excluded.totals, computedAt = excluded.computedAt`,
  ),
};

/** Moves whenever any file row in the library is added, changed or removed. */
export function libraryChangeNumber(): number {
  return stmts.change.get('')?.number ?? 0;
}

/**
 * Names the state of an object's files, its folder and the setting that decides a file's night, plus whatever else the
 * answer depends on. Null for an object the index has not walked: its files are read from the disk, where a change
 * leaves no trace in the database.
 */
export function objectFingerprint(objectId: string, kind: StoredKind, ...inputs: unknown[]): string | null {
  if (!isObjectIndexed(objectId)) return null;
  return rowsFingerprint(objectId, kind,
    stmts.folder.get(objectId)?.folderName ?? null, getObjectLayout(objectId), indexedFolderExists(objectId), ...inputs);
}

/** The same for an answer that comes from the object's file rows alone, whatever is on the disk. */
export function rowsFingerprint(objectId: string, kind: StoredKind, ...inputs: unknown[]): string {
  return crypto.createHash('sha1').update(JSON.stringify([
    kind,
    STORED_VERSIONS[kind],
    observingNightGroupingEnabled(),
    stmts.change.get(`object:${objectId}`)?.number ?? 0,
    ...inputs,
  ])).digest('hex');
}

/** Moves when the exposure in one of the object's headers is read or changes, or a frame of it is reviewed. */
export function headerAndReviewNumbers(objectId: string): [number, number] {
  return [stmts.change.get(`headers:${objectId}`)?.number ?? 0, stmts.change.get(`reviews:${objectId}`)?.number ?? 0];
}

/** Every object with a file row, found by jumping through the index instead of reading the rows. */
export function* objectsWithFiles(): Generator<string> {
  for (let row = stmts.nextObject.get(''); row; row = stmts.nextObject.get(row.objectId)) yield row.objectId;
}

/** What was stored under this fingerprint, or null. The caller checks its shape. */
export function readStored(objectId: string, kind: StoredKind, fingerprint: string): unknown {
  const row = stmts.get.get(objectId, kind);
  if (!row || row.fingerprint !== fingerprint) return null;
  try {
    return JSON.parse(row.totals) as unknown;
  } catch {
    return null;
  }
}

/** Every stored answer of a kind with its fingerprint, for a list of the whole library (or of one object). */
export function readAllStored(kind: StoredKind, objectId?: string): Map<string, { fingerprint: string; value: unknown }> {
  const rows = objectId === undefined ? stmts.allOfKind.all(kind) : stmts.oneOfKind.all(objectId, kind);
  const out = new Map<string, { fingerprint: string; value: unknown }>();
  for (const row of rows) {
    try {
      out.set(row.objectId, { fingerprint: row.fingerprint, value: JSON.parse(row.totals) as unknown });
    } catch { /* worked out again */ }
  }
  return out;
}

export function store(objectId: string, kind: StoredKind, fingerprint: string, value: unknown): void {
  stmts.put.run(objectId, kind, fingerprint, JSON.stringify(value), new Date().toISOString());
}
