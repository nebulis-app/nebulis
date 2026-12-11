/**
 * Put a new edited picture ("Save as new version") into the library index. Pages answer from rows, so a file with no row is invisible
 * until the next full pass. It lives apart from editedVariant.ts because postImport.ts reaches the image editor's modules through
 * observations.ts, and importing the pipeline there could close a cycle.
 */
import fs from 'fs';
import { recordLibraryFile } from './libraryFiles.js';
import { getObjectFolderName } from './objects.js';
import { getSessionTelescopeId, refreshObjectFileCount } from './observations.js';
import { invalidateAllImagesCache } from './gallery.js';
import { runPostImport } from './postImport.js';

export function registerEditedVariant(objectId: string, date: string, target: { filename: string; destPath: string }): void {
  recordLibraryFile({
    objectId,
    folderName: getObjectFolderName(objectId),
    sessionFolder: null,
    fileName: target.filename,
    telescopeId: getSessionTelescopeId(objectId, date),
    bytes: fs.statSync(target.destPath).size,
  });
  refreshObjectFileCount(objectId);
  invalidateAllImagesCache();
  runPostImport({ reason: 'editor-save', touched: [objectId] });
}
