import db from '../db.js';
import { takeTurns } from '../takeTurns.js';
import { readStored, rowsFingerprint, store } from './storedTotals.js';

export interface LibraryObjectSize {
  objectId: string;
  name: string;
  size: number;
  fileCount: number;
}

interface Size { size: number; fileCount: number }
const isSize = (v: unknown): v is Size => typeof v === 'object' && v !== null && 'size' in v && 'fileCount' in v;

const stmts = {
  objects: db.prepare<[], { objectId: string; name: string }>(
    "SELECT objectId, COALESCE(NULLIF(objectName, ''), folderName) AS name FROM libraryObjects WHERE deleted = 0",
  ),
  files: db.prepare<[string], Size>(
    `SELECT COALESCE(SUM(bytes), 0) AS size, COUNT(*) AS fileCount FROM libraryFiles
      WHERE objectId = ? AND sourceId IS NULL AND missingSince IS NULL`,
  ),
  /** Processed images and project archives: a few per object. */
  others: db.prepare<[], Size & { objectId: string }>(
    `SELECT objectId, SUM(size) AS size, COUNT(*) AS fileCount FROM (
       SELECT objectId, size FROM sessionProcessedImages UNION ALL SELECT objectId, size FROM projectArchives
     ) GROUP BY objectId`,
  ),
};

/** An object's own files, stored until one of them changes. */
function filesSize(objectId: string): Size {
  const fingerprint = rowsFingerprint(objectId, 'size');
  const stored = readStored(objectId, 'size', fingerprint);
  if (isSize(stored)) return stored;
  const size = stmts.files.get(objectId) ?? { size: 0, fileCount: 0 };
  store(objectId, 'size', fingerprint, size);
  return size;
}

/** Bytes and file count per object, largest first, from what the library has on record: its files, processed images
 *  and project archives. Linked files stay on the person's own drive, so they are not library disk usage. */
export async function getLibraryObjectSizes(): Promise<LibraryObjectSize[]> {
  const others = new Map(stmts.others.all().map(r => [r.objectId, r]));
  const out: LibraryObjectSize[] = [];
  const turn = takeTurns();
  for (const { objectId, name } of stmts.objects.all()) {
    const files = filesSize(objectId);
    const other = others.get(objectId);
    const fileCount = files.fileCount + (other?.fileCount ?? 0);
    if (fileCount > 0) out.push({ objectId, name, size: files.size + (other?.size ?? 0), fileCount });
    await turn();
  }
  return out.sort((a, b) => b.size - a.size);
}
