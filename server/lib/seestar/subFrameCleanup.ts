/**
 * Frees space on a Seestar by removing its `_sub` folders: the raw sub-frames the scope keeps beside each target's stacked pictures.
 * They are by far the biggest thing on its storage, and once they are copied to Nebulis they are only taking room.
 *
 * Deletion is the one thing here that cannot be undone, so it is fenced in:
 *  - Only a folder that is listed right now, directly under the share's base path, and named like a sub-frame folder is ever touched.
 *    The caller names folders; the module never builds a path from anything but a live listing.
 *  - A folder that holds another folder is left alone, and each file is deleted one by one, then the empty folder. Nothing is removed
 *    recursively, so a path that is wrong in some way nobody thought of fails rather than taking more with it.
 *  - The listing is live. The cached listing falls back to a stale copy when the scope is unreachable, which is wrong for this.
 * Deleting is never blocked on what the library holds: people may not want every sub-frame synced. The scan reports how many files
 * have no copy so the page can warn; the choice stays with the person.
 * Routes add the rest: admin only, the scope idle, and no import running.
 *
 * UNVERIFIED on hardware: the scan and delete are covered by tests against a fake share and a real temporary folder. The SMB folder
 * removal (`smbRemoveDir`) has not been run against a Seestar.
 */
import { smbDelete, smbListDir, smbRemoveDir, BASE_PATH } from '../smb.js';
import { isSubFolder } from '../telescopeFiles.js';
import type { SmbEntry } from '../smb.shared.js';

export interface SubFolderInfo {
  name: string;
  files: number;
  bytes: number;
  /** The folder holds another folder, so it is shown but never deleted. */
  hasFolders: boolean;
  /** Files with a copy in the library (same name and size). The rest exist only on the scope. */
  copied: number;
  notCopied: number;
  notCopiedBytes: number;
}

export interface SubFolderScan {
  folders: SubFolderInfo[];
  totalBytes: number;
}

export interface SubFolderResult {
  name: string;
  /** Files removed from the scope. */
  files: number;
  bytesFreed: number;
  /** Of the removed files, how many had no copy in the library. Only counted when a copy check is passed; it never changes what is deleted. */
  uncopied: number;
  /** Set when the folder could not be fully removed. What was already deleted stays deleted. */
  error: string | null;
}

/** The scope's storage as these functions see it. A test swaps it for a fake. */
export interface ShareIO {
  basePath: string;
  list: (path: string) => Promise<SmbEntry[]>;
  remove: (path: string) => Promise<void>;
  removeDir: (path: string) => Promise<void>;
}

export function shareIO(profile: Parameters<typeof smbListDir>[1]): ShareIO {
  return {
    basePath: BASE_PATH,
    list: path => smbListDir(path, profile),
    remove: path => smbDelete(path, profile),
    removeDir: path => smbRemoveDir(path, profile),
  };
}

const join = (base: string, name: string) => (base ? `${base}/${name}` : name);
/** A folder name from outside is one path segment or it is nothing. */
const isPlainName = (name: string) => name !== '' && name !== '.' && name !== '..' && !/[\\/\0]/.test(name);

async function liveSubFolders(io: ShareIO): Promise<string[]> {
  const entries = await io.list(io.basePath);
  return entries.filter(e => e.type === 'dir' && isPlainName(e.name) && isSubFolder(e.name)).map(e => e.name);
}

/** Answers which of a folder's files already have a copy in the library, by name. The scan only reports; it never blocks a delete. */
export type CopyCheck = (files: ReadonlyArray<{ name: string; size?: number }>) => Set<string>;

export async function scanSubFolders(io: ShareIO, copyCheck: CopyCheck): Promise<SubFolderScan> {
  const names = await liveSubFolders(io);
  const folders: SubFolderInfo[] = [];
  for (const name of names) {
    const inside = await io.list(join(io.basePath, name));
    const files = inside.filter(e => e.type === 'file');
    const copiedNames = copyCheck(files.map(f => ({ name: f.name, size: f.size })));
    const missing = files.filter(f => !copiedNames.has(f.name));
    folders.push({
      name,
      files: files.length,
      bytes: files.reduce((sum, f) => sum + (f.size ?? 0), 0),
      hasFolders: inside.some(e => e.type === 'dir'),
      copied: files.length - missing.length,
      notCopied: missing.length,
      notCopiedBytes: missing.reduce((sum, f) => sum + (f.size ?? 0), 0),
    });
  }
  folders.sort((a, b) => b.bytes - a.bytes);
  return { folders, totalBytes: folders.reduce((sum, f) => sum + f.bytes, 0) };
}

/**
 * Deletes the named folders. A name that is not a sub-frame folder on the scope right now is reported and skipped, never deleted.
 */
export async function deleteSubFolders(io: ShareIO, names: string[], copyCheck?: CopyCheck): Promise<SubFolderResult[]> {
  const live = new Set(await liveSubFolders(io));
  const results: SubFolderResult[] = [];
  for (const name of [...new Set(names)]) {
    if (!isPlainName(name) || !live.has(name)) {
      results.push({ name, files: 0, bytesFreed: 0, uncopied: 0, error: 'not-found' });
      continue;
    }
    const path = join(io.basePath, name);
    const result: SubFolderResult = { name, files: 0, bytesFreed: 0, uncopied: 0, error: null };
    try {
      const inside = await io.list(path);
      if (inside.some(e => e.type === 'dir')) {
        result.error = 'has-folders';
      } else {
        if (copyCheck) {
          const have = copyCheck(inside.map(f => ({ name: f.name, size: f.size })));
          result.uncopied = inside.filter(f => !have.has(f.name)).length;
        }
        for (const file of inside) {
          if (!isPlainName(file.name)) throw new Error('unexpected file name');
          await io.remove(join(path, file.name));
          result.files++;
          result.bytesFreed += file.size ?? 0;
        }
        await io.removeDir(path);
      }
    } catch (err) {
      result.error = err instanceof Error ? err.message : String(err);
    }
    results.push(result);
  }
  return results;
}
