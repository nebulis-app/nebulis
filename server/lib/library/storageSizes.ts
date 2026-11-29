import db from '../db.js';

export interface LibraryObjectSize {
  objectId: string;
  name: string;
  size: number;
  fileCount: number;
}

const sizesStmt = db.prepare<[], LibraryObjectSize>(`
  SELECT o.objectId, COALESCE(NULLIF(o.objectName, ''), o.folderName) AS name, SUM(f.bytes) AS size, COUNT(*) AS fileCount
    FROM (
      SELECT objectId, bytes FROM libraryFiles WHERE sourceId IS NULL AND missingSince IS NULL
      UNION ALL SELECT objectId, size AS bytes FROM sessionProcessedImages
      UNION ALL SELECT objectId, size AS bytes FROM projectArchives
    ) f JOIN libraryObjects o ON o.objectId = f.objectId AND o.deleted = 0
   GROUP BY o.objectId
   ORDER BY size DESC
`);

/** Bytes and file count per object, largest first, from what the library has on record: its files, processed images
 *  and project archives. Linked files stay on the person's own drive, so they are not library disk usage. */
export function getLibraryObjectSizes(): LibraryObjectSize[] {
  return sizesStmt.all();
}
