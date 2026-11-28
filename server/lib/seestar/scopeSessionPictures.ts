/**
 * The last stacked picture of each logged session, one small JPEG per session in DATA_DIR/scope-sessions, named by the session's id.
 *
 * The path is built only from a session id that is a UUID, which is what `startSession` mints, so an id from a URL can never reach
 * outside the folder. Files are removed only by the id of a session being deleted, never by listing the folder.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../paths.js';

export const PICTURE_DIR = path.join(DATA_DIR, 'scope-sessions');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The file name for a session's picture, or null for anything that is not a session id. */
export function pictureFileName(sessionId: string): string | null {
  return UUID.test(sessionId) ? `${sessionId}.jpg` : null;
}

/** The full path for a session's picture, or null for anything that is not a session id. */
export function picturePath(sessionId: string): string | null {
  const name = pictureFileName(sessionId);
  if (!name) return null;
  const full = path.join(PICTURE_DIR, name);
  // Belt and braces: the name is already a UUID, but the join must still land directly in the folder.
  return path.dirname(full) === PICTURE_DIR ? full : null;
}

/** Writes (or replaces) a session's picture. Returns the file name, or null when the id is not a session id. */
export function savePicture(sessionId: string, jpeg: Buffer): string | null {
  const full = picturePath(sessionId);
  if (!full) return null;
  fs.mkdirSync(PICTURE_DIR, { recursive: true });
  // Written beside and renamed, so a reader never sees half a file.
  const temp = `${full}.part`;
  fs.writeFileSync(temp, jpeg);
  fs.renameSync(temp, full);
  return path.basename(full);
}

/** A session's picture, or null when there is none or the id is not a session id. */
export function readPicture(sessionId: string): Buffer | null {
  const full = picturePath(sessionId);
  if (!full) return null;
  try {
    return fs.readFileSync(full);
  } catch {
    return null;
  }
}

/** Removes a session's picture, if it has one. Anything that is not a session id is ignored. */
export function deletePicture(sessionId: string): void {
  const full = picturePath(sessionId);
  if (!full) return;
  fs.rmSync(full, { force: true });
}
