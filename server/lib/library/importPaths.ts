/**
 * Library import: where an object's files go on disk. Split out of import.ts so the manual
 * observation path can share it without importing the whole pipeline.
 */
import path from 'path';
import { getLibraryDir } from '../libraryPath.js';

/** Characters that must never reach a filesystem path from a name a remote device controls: path
 *  separators, Windows-reserved characters and control characters. Control characters are the point. */
// eslint-disable-next-line no-control-regex -- stripping control characters from remote names is the purpose
export const UNSAFE_PATH_CHARS = /[/\\<>:"|?*\x00-\x1f]/g;
/** Same, and whitespace too: for names built into a local file name (Dwarf renames). */
// eslint-disable-next-line no-control-regex -- stripping control characters from remote names is the purpose
export const UNSAFE_NAME_CHARS = /[\s/\\<>:"|?*\x00-\x1f]/g;

/** Resolve a library object directory from an objectName (which is sourced
 *  from SMB listings and therefore caller-controlled). Strips characters that
 *  would let a malicious path escape LIBRARY_DIR. Returns null when the result
 *  is empty or escapes the root — callers should skip that object. */
export function safeObjectDir(objectName: string): string | null {
  // Normalized root, and the root itself is refused: comparing against a
  // configured path that ends in a separator ('/mnt/lib/') used to build the
  // boundary '...//', which never matches, so this returned null for EVERY
  // object and a trailing-separator library path silently imported nothing.
  const root = path.resolve(getLibraryDir());
  const safe = objectName.replace(UNSAFE_PATH_CHARS, '_').trim();
  if (!safe || safe === '.' || safe === '..') return null;
  const resolved = path.resolve(root, safe);
  if (resolved === root || !resolved.startsWith(root + path.sep)) return null;
  return resolved;
}
