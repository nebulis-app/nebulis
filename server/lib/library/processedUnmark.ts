/**
 * Move a processed image back into its night's telescope images: the undo of promoting a
 * library file to processed. The file becomes a library file again, so this is an import path
 * like any other and ends in the post-import pipeline (thumbnails, sub-frame headers, session
 * figures). It lives apart from processed.ts because postImport.ts reaches processed.ts through
 * observations.ts, and importing the pipeline there would close a cycle.
 */
import { moveProcessedImageToLibrary } from './processed.js';
import { getLocalFiles, getSessionTelescopeId, refreshObjectFileCount } from './observations.js';
import { invalidateAllImagesCache } from './gallery.js';
import { getObjectLayout, sessionFolderFor } from './libraryLayout.js';
import { runPostImport } from './postImport.js';

/** Returns the new library-relative path, or null when the processed row does not exist. */
export function moveProcessedImageBackToNight(objectId: string, date: string, id: string): string | null {
  // Nested objects keep one folder per session; reuse the one this night's
  // files already sit in, or the canonical name when it has none yet.
  let sessionFolder: string | null = null;
  if (getObjectLayout(objectId) === 'nested') {
    sessionFolder = getLocalFiles(objectId, date).find(f => f.sessionFolder)?.sessionFolder
      ?? sessionFolderFor(null, date, null);
  }
  const newPath = moveProcessedImageToLibrary(id, {
    sessionFolder,
    telescopeId: getSessionTelescopeId(objectId, date),
  });
  if (!newPath) return null;
  refreshObjectFileCount(objectId);
  invalidateAllImagesCache();
  runPostImport({ reason: 'processed-unmark', touched: [objectId] });
  return newPath;
}
