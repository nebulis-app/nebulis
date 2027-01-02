/**
 * Deleting a folder without making everyone wait. A night on a network share can hold thousands of files, and removing
 * them one blocking call at a time froze the whole server for the better part of an hour (2026-12-30). So a delete moves
 * the folder into a hidden trash folder inside the library, which is one rename, and the trash is emptied afterwards
 * without blocking. Scans skip dot folders, so nothing in the trash shows up again. A restart finishes what was left.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getLibraryDir } from '../libraryPath.js';
import { isErrnoException } from '../errors.js';
import { log } from '../logger.js';

export const LIBRARY_TRASH_DIR = '.nebulis-trash';
/** How many removals are in flight at once. Each is a round trip on a share, so one at a time is many times slower. */
const AT_ONCE = 16;

/** Runs `work` on every item, a few at a time, without blocking the server in between. */
export async function forEachAtOnce<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  const queue = items.values();
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
    for (const item of queue) await work(item);
  }));
}

/** Removes one file. Already gone counts as removed; any other failure is logged and reported as false. */
export async function removeFile(abs: string): Promise<boolean> {
  try {
    await fs.promises.unlink(abs);
    return true;
  } catch (err) {
    if (isErrnoException(err) && err.code === 'ENOENT') return true;
    log.warn({ abs, err: err instanceof Error ? err.message : String(err) }, '[library] could not delete a file');
    return false;
  }
}

/** Removes a folder and what it holds: at once when it can be moved to the trash, otherwise file by file. */
export async function removeFolder(abs: string): Promise<boolean> {
  if (moveToLibraryTrash(abs)) return true;
  const left = await removeContents(abs);
  await fs.promises.rmdir(abs).catch(() => {});
  if (left > 0) log.warn({ abs, left }, '[library] could not delete everything in a folder');
  return left === 0;
}

/** False when the folder could not be moved; the caller then removes its files where they are. */
export function moveToLibraryTrash(abs: string): boolean {
  const trash = path.join(getLibraryDir(), LIBRARY_TRASH_DIR);
  try {
    // eslint-disable-next-line local/no-sync-fs -- one call, and the delete's bookkeeping is synchronous
    fs.mkdirSync(trash, { recursive: true });
    // eslint-disable-next-line local/no-sync-fs -- one rename, whatever the folder holds
    fs.renameSync(abs, path.join(trash, randomUUID()));
  } catch (err) {
    log.warn({ abs, err: err instanceof Error ? err.message : String(err) }, '[library] could not move a deleted folder to the trash');
    return false;
  }
  void emptyLibraryTrash();
  return true;
}

let emptying: Promise<void> | null = null;
let again = false;

/** Removes everything in the trash. One run at a time; a call during a run makes it take another pass. */
export function emptyLibraryTrash(): Promise<void> {
  if (emptying) {
    again = true;
    return emptying;
  }
  const trash = path.join(getLibraryDir(), LIBRARY_TRASH_DIR);
  emptying = (async () => {
    do {
      again = false;
      const left = await removeContents(trash);
      if (left > 0) log.warn({ trash, left }, '[library] some deleted files could not be removed yet; the next delete or start tries again');
    } while (again);
  })().catch(err => {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '[library] could not empty the trash');
  }).finally(() => { emptying = null; });
  return emptying;
}

/** Empties a folder and returns how many files it could not remove. */
async function removeContents(dir: string): Promise<number> {
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (err) {
    return isErrnoException(err) && err.code === 'ENOENT' ? 0 : 1;
  }
  let left = 0;
  await forEachAtOnce(entries.filter(e => !e.isDirectory()), async file => {
    // Not logged one by one: a share that went away would write a line for every file.
    await fs.promises.unlink(path.join(dir, file.name)).catch(err => {
      if (!isErrnoException(err) || err.code !== 'ENOENT') left++;
    });
  });
  for (const sub of entries.filter(e => e.isDirectory())) {
    const child = path.join(dir, sub.name);
    left += await removeContents(child);
    await fs.promises.rmdir(child).catch(() => {});
  }
  return left;
}
