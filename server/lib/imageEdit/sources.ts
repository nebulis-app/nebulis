/**
 * Which file a picture id means. Usually a processed picture. A telescope's own stack is one of its night's files and has
 * no such record, so opening one gives it an id here. The file is not moved or copied, which would take it out of the
 * night and its frame count.
 */
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import db from '../db.js';
import { resolveLibraryFile } from '../library/fileResolver.js';
import { sessionDateForRow, type LibraryFileRow } from '../library/libraryFiles.js';
import { resolveContainedObjectDir, stmts as objectStmts } from '../library/objects.js';
import { getProcessedImageRecord } from '../library/processed.js';
import { EditError } from './errors.js';

export interface EditSource {
  objectId: string;
  objectName: string;
  file: string;
  title: string;
  originalName: string;
  date: string | null;
  runDates: string[] | null;
}

type FileRow = Pick<LibraryFileRow, 'objectId' | 'relPath' | 'fileName' | 'role' | 'captureDate' | 'captureTime' | 'sessionDateOverride'>;

const FILE_COLUMNS = 'objectId, relPath, fileName, role, captureDate, captureTime, sessionDateOverride';
const stmts = {
  byPath: db.prepare<[string], FileRow>(`SELECT ${FILE_COLUMNS} FROM libraryFiles WHERE relPath = ?`),
  byName: db.prepare<[string, string], FileRow>(`SELECT ${FILE_COLUMNS} FROM libraryFiles WHERE objectId = ? AND fileName = ?`),
  source: db.prepare<[string], { objectId: string; relPath: string }>('SELECT objectId, relPath FROM imageEditSources WHERE id = ?'),
  sourceId: db.prepare<[string], { id: string }>('SELECT id FROM imageEditSources WHERE relPath = ?'),
  add: db.prepare('INSERT INTO imageEditSources (id, objectId, relPath) VALUES (?, ?, ?)'),
};

const FITS = /\.fits?$/i;

/** The id to process one of a night's own FITS pictures under. The same file always gets the same id. */
export function idForLibraryFile(relPath: string): string {
  const row = stmts.byPath.get(relPath);
  if (!row) throw new EditError('NOT_FOUND', 'File not found');
  if (!FITS.test(row.fileName) || row.role === 'sub') throw new EditError('NOT_EDITABLE', 'Only FITS pictures can be processed');
  const known = stmts.sourceId.get(relPath);
  if (known) return known.id;
  const id = randomUUID();
  stmts.add.run(id, row.objectId, relPath);
  return id;
}

/** The object a picture belongs to, or null when there is no such picture. */
export const editObjectId = (imageId: string): string | null =>
  getProcessedImageRecord(imageId)?.objectId ?? stmts.source.get(imageId)?.objectId ?? null;

export function editSource(imageId: string): EditSource {
  const record = getProcessedImageRecord(imageId);
  const kept = record ? undefined : stmts.source.get(imageId);
  const objectId = record?.objectId ?? kept?.objectId;
  const object = objectId === undefined ? undefined : objectStmts.getObject.get(objectId);
  if (objectId === undefined || !object || object.deleted) throw new EditError('NOT_FOUND', 'Picture not found');
  const objectName = object.objectName || objectId;

  if (record) {
    if (!FITS.test(record.filename)) throw new EditError('NOT_EDITABLE', 'Only FITS pictures can be processed');
    const dir = resolveContainedObjectDir(objectId, 'processed');
    const file = dir && path.join(dir, record.filename);
    if (!file || !fs.existsSync(file)) throw new EditError('NOT_FOUND', 'The picture file is missing');
    return { objectId, objectName, file, title: record.title, originalName: record.originalName, date: record.date, runDates: record.runDates };
  }

  // A renamed or merged object's folder moves with its files, so the one with the same name is the same picture.
  const row = kept && (stmts.byPath.get(kept.relPath) ?? stmts.byName.get(objectId, path.basename(kept.relPath)));
  const file = row && resolveLibraryFile(row.relPath)?.abs;
  if (!file || !fs.existsSync(file)) throw new EditError('NOT_FOUND', 'The picture file is missing');
  // The observing night, not the calendar date: a stack taken after midnight belongs to the evening before.
  return { objectId, objectName, file, title: '', originalName: row.fileName, date: sessionDateForRow(row), runDates: null };
}
