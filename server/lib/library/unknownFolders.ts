/**
 * Folders at the top of the library that no object uses: copied in by hand, or left behind by an old rename. Their
 * files take up space and show nowhere.
 *
 * Adding one registers it where it is. The import wizard must not be used for this: it copies, so a folder that is
 * already in the library would be stored twice. Nothing here moves, renames or deletes a file.
 */
import fs from 'fs';
import path from 'path';
import db from '../db.js';
import { log } from '../logger.js';
import { getLibraryDir } from '../libraryPath.js';
import { isLibraryBusy } from '../libraryBusy.js';
import { parseJsonRecord } from '../typeGuards.js';
import { isRealFile } from '../telescopeFiles.js';
import { isReservedLibraryDir } from './archiveFolders.js';
import { isReservedObjectDir, isSessionFolderEntry, setObjectLayout } from './libraryLayout.js';
import { MANIFEST_NAME, getLibraryFilesForObject, sessionDateForRow } from './libraryFiles.js';
import { existingSpelling, resolveImportObjectId } from './importObjectId.js';
import { reconcileLibraryIndex } from './libraryIndex.js';
import { refreshObjectFileCount } from './observations.js';
import { resolveCatalogMeta, stmts } from './objects.js';
import { runPostImport } from './postImport.js';

export interface UnknownFolder {
  name: string;
  files: number;
  bytes: number;
  /** True when measuring stopped early, so `files` and `bytes` are the least it holds. */
  partial: boolean;
  /** The object it would be added as, and whether that object is free to take it. */
  objectId: string;
  status: 'new' | 'in-library' | 'in-trash';
  /** The folder the object already uses, when it is not free. */
  usedFolder: string | null;
}

export interface UnknownFolders { folders: UnknownFolder[]; ignored: string[] }

export class UnknownFolderError extends Error {
  constructor(public readonly code: 'NOT_FOUND' | 'BUSY' | 'OBJECT_EXISTS' | 'NOT_READABLE', message: string) {
    super(message);
    this.name = 'UnknownFolderError';
  }
}

/** A path inside the library's own top level, never a linked folder (those sit under a reserved name). */
const topFolder = (...parts: string[]): string => path.join(getLibraryDir(), ...parts);

/** Folders an operating system or a NAS keeps at the top of a share: `@eaDir`, `#recycle`, `$RECYCLE.BIN`. */
const SYSTEM_FOLDER = /^(?:[.@#$].*|System Volume Information|lost\+found)$/i;
/** Measuring stops here, so a huge folder on a slow share does not hold up the scan. */
const MEASURE_MS = 10_000;

const folderNamesStmt = db.prepare<[], { objectId: string; folderName: string | null }>('SELECT objectId, folderName FROM libraryObjects');
const ignoredStmt = db.prepare<[], { ignoredFolders: string | null }>('SELECT ignoredFolders FROM libraryMeta WHERE id = 1');

function ignoredFolders(): string[] {
  try {
    const value: unknown = JSON.parse(ignoredStmt.get()?.ignoredFolders ?? '[]');
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

/** Top-level folders that belong to no object, deleted ones included: a trashed object's leftovers are not news. */
async function unclaimedFolders(): Promise<string[]> {
  const claimed = new Set(folderNamesStmt.all().map(o => (o.folderName || o.objectId).toLowerCase()));
  // A library with nothing imported yet has no folder on disk, and so no folders to adopt.
  const entries = await fs.promises.readdir(topFolder(), { withFileTypes: true }).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return [];
    throw err;
  });
  return entries
    .filter(e => e.isDirectory() && !SYSTEM_FOLDER.test(e.name) && !isReservedLibraryDir(e.name) && !isReservedObjectDir(e.name))
    .map(e => e.name)
    .filter(name => !claimed.has(name.toLowerCase()))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

async function measure(dir: string, deadline: number): Promise<{ files: number; bytes: number; partial: boolean }> {
  const total = { files: 0, bytes: 0, partial: false };
  const dirs = [dir];
  for (let next = dirs.pop(); next !== undefined; next = dirs.pop()) {
    const here = next;
    let entries: fs.Dirent[];
    try { entries = await fs.promises.readdir(here, { withFileTypes: true }); } catch { total.partial = true; continue; }
    const files = entries.filter(e => e.isFile() && !e.name.startsWith('.'));
    for (const e of entries) if (e.isDirectory() && !e.name.startsWith('.')) dirs.push(path.join(here, e.name));
    total.files += files.length;
    for (let i = 0; i < files.length; i += 32) {
      if (Date.now() > deadline) return { ...total, partial: true };
      const sizes = await Promise.all(files.slice(i, i + 32).map(f => fs.promises.stat(path.join(here, f.name)).then(s => s.size, () => 0)));
      for (const size of sizes) total.bytes += size;
    }
  }
  return total;
}

/** The object a folder belongs to. Its own manifest knows best: Nebulis wrote it when the folder was an object. */
async function objectIdFor(folder: string): Promise<string> {
  try {
    const manifest = parseJsonRecord(await fs.promises.readFile(topFolder(folder, MANIFEST_NAME), 'utf8'));
    if (typeof manifest?.objectId === 'string' && /^[^\\/]+$/.test(manifest.objectId)) return existingSpelling(manifest.objectId);
  } catch { /* no manifest: go by the name */ }
  return resolveImportObjectId(folder);
}

export async function findUnknownFolders(): Promise<UnknownFolders> {
  const ignored = new Set(ignoredFolders());
  const names = await unclaimedFolders();
  const deadline = Date.now() + MEASURE_MS;
  const folders: UnknownFolder[] = [];
  for (const name of names) {
    if (ignored.has(name)) continue;
    const size = await measure(topFolder(name), deadline);
    if (size.files === 0 && !size.partial) continue; // an empty folder holds nothing to add
    const objectId = await objectIdFor(name);
    const owner = stmts.getObject.get(objectId);
    folders.push({
      name, ...size, objectId,
      status: !owner ? 'new' : owner.deleted ? 'in-trash' : 'in-library',
      usedFolder: owner ? owner.folderName || owner.objectId : null,
    });
  }
  return { folders, ignored: names.filter(n => ignored.has(n)) };
}

/** Stop listing a folder, or list it again. */
export function setFolderIgnored(folder: string, ignore: boolean): void {
  const next = new Set(ignoredFolders());
  if (ignore) next.add(folder); else next.delete(folder);
  db.prepare('UPDATE libraryMeta SET ignoredFolders = ? WHERE id = 1').run(JSON.stringify([...next]));
}

async function hasSessionFolders(dir: string): Promise<boolean> {
  return (await fs.promises.readdir(dir, { withFileTypes: true })).some(e => e.isDirectory() && isSessionFolderEntry(e.name));
}

/** Make the folder an object of the library, with its files where they are. */
export async function addUnknownFolder(folder: string): Promise<{ objectId: string; files: number }> {
  if (isLibraryBusy()) throw new UnknownFolderError('BUSY', 'The library is busy. Wait for the running job to finish, then try again.');
  // Checked against the real listing, so no name can reach outside the library.
  if (!(await unclaimedFolders()).includes(folder)) {
    throw new UnknownFolderError('NOT_FOUND', 'That folder is not in the library any more, or an object already uses it.');
  }
  const objectId = await objectIdFor(folder);
  const nested = await hasSessionFolders(topFolder(folder));
  const owner = stmts.getObject.get(objectId);
  if (!objectId || owner) {
    throw new UnknownFolderError('OBJECT_EXISTS', `${objectId} is already in the library, in the folder ${owner?.folderName ?? ''}.`);
  }

  const cat = resolveCatalogMeta(objectId, folder);
  stmts.upsertObject.run(
    objectId, folder, 0, new Date().toISOString(), 0, null,
    cat.catalogId, cat.objectName, cat.objectType, cat.constellation,
    cat.description, cat.magnitude, cat.ra, cat.dec, cat.distanceLy,
  );
  setObjectLayout(objectId, nested ? 'nested' : 'flat');

  // A pass that was already running does not include this object, so ask again when it has not been read.
  let pass = await reconcileLibraryIndex({ objectIds: [objectId], full: true, reason: 'add folder' });
  if (pass.result === 'ok' && getLibraryFilesForObject(objectId).length === 0) {
    pass = await reconcileLibraryIndex({ objectIds: [objectId], full: true, reason: 'add folder' });
  }
  const rows = getLibraryFilesForObject(objectId);
  if (!rows.some(r => isRealFile(r.fileName))) {
    // Nothing Nebulis can show, or the share dropped. Leave no empty object behind.
    db.transaction(() => {
      for (const table of ['libraryFiles', 'libraryDirScan', 'libraryObjects']) db.prepare(`DELETE FROM ${table} WHERE objectId = ?`).run(objectId);
    })();
    throw new UnknownFolderError('NOT_READABLE', pass.error ?? 'Nebulis found no pictures or frames it can use in that folder.');
  }
  db.transaction(() => {
    for (const night of new Set(rows.map(r => sessionDateForRow(r)))) if (night) stmts.addSession.run(objectId, night);
  })();
  refreshObjectFileCount(objectId);
  runPostImport({ reason: 'adopt-library', touched: [objectId] });
  log.info({ folder, objectId, files: rows.length }, '[library-health] folder added to the library');
  return { objectId, files: rows.length };
}
