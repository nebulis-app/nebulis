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
 * have no copy so the page can warn; the choice stays with the person. Automatic cleanup while imaging (`scopeAutoCleanup.ts`) passes a
 * `DeleteFence` instead: `deleteSubFolders` then re-lists each folder immediately before deleting and refuses any with an uncopied
 * file, the active folder (or an unknown one), or a folder changed too recently. The manual route adds admin only, the scope idle,
 * and no import running.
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
  /** The raw sub-frames among them: every file that is not a preview picture. This is the number people know a folder by. */
  frames: number;
  bytes: number;
  /** The folder holds another folder, so it is shown but never deleted. */
  hasFolders: boolean;
  /** When the folder was last changed on the scope (folder mtime, in ms), or null when the listing carries none. Used to order oldest first. */
  mtimeMs: number | null;
  /**
   * Files with a copy in the library (same name and size), and the ones that exist only on the scope. Preview pictures are in neither
   * count (see `isPreview`), so the two do not add up to `files`.
   */
  copied: number;
  notCopied: number;
  /** How many of `notCopied` are raw sub-frames. */
  framesNotCopied: number;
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
  /** Of the removed files, how many had no copy in the library, previews aside. Only counted when a copy check is passed; it never changes what is deleted. */
  uncopied: number;
  /** Set when the folder could not be fully removed. What was already deleted stays deleted. */
  error: string | null;
}

/**
 * Extra rules for automatic cleanup while imaging, checked live right before each folder is deleted:
 * every expected file must already have a copy, the folder must not be the one being captured (or unknown),
 * and its folder time must be known and at least `minAgeMs` old. A folder failing any of these is left alone.
 */
export interface DeleteFence {
  requireCopied: boolean;
  activeFolder: string | null;
  minAgeMs: number;
  now: number;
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

const mtimeOf = (entry: SmbEntry): number | null => {
  const ms = Date.parse(entry.mtime ?? '');
  return Number.isFinite(ms) && ms > 0 ? ms : null;
};

async function liveSubFolders(io: ShareIO): Promise<Array<{ name: string; mtimeMs: number | null }>> {
  const entries = await io.list(io.basePath);
  return entries
    .filter(e => e.type === 'dir' && isPlainName(e.name) && isSubFolder(e.name))
    .map(e => ({ name: e.name, mtimeMs: mtimeOf(e) }));
}

/** Answers which of a folder's files already have a copy in the library, by name. The scan only reports; it never blocks a delete. */
export type CopyCheck = (files: ReadonlyArray<{ name: string; size?: number }>) => Set<string>;

/**
 * The JPG or PNG the scope writes beside each raw frame. A sync leaves these behind on purpose (`sub-folder-preview` in importFilter.ts),
 * so one without a copy is not a missing file, unless the telescope is set to archive everything. Only pictures are exempt: any other
 * file with no copy still warns.
 */
const isPreview = (name: string) => /\.(jpe?g|png)$/i.test(name);

/** The files in a folder that should have a copy in the library. */
const expectedCopies = (files: SmbEntry[], archiveAll: boolean) => (archiveAll ? files : files.filter(f => !isPreview(f.name)));

export async function scanSubFolders(io: ShareIO, copyCheck: CopyCheck, archiveAll = false): Promise<SubFolderScan> {
  const names = await liveSubFolders(io);
  const folders: SubFolderInfo[] = [];
  for (const { name, mtimeMs } of names) {
    const inside = await io.list(join(io.basePath, name));
    const files = inside.filter(e => e.type === 'file');
    const expected = expectedCopies(files, archiveAll);
    const copiedNames = copyCheck(expected.map(f => ({ name: f.name, size: f.size })));
    const missing = expected.filter(f => !copiedNames.has(f.name));
    folders.push({
      name,
      files: files.length,
      frames: files.filter(f => !isPreview(f.name)).length,
      bytes: files.reduce((sum, f) => sum + (f.size ?? 0), 0),
      hasFolders: inside.some(e => e.type === 'dir'),
      mtimeMs,
      copied: expected.length - missing.length,
      notCopied: missing.length,
      framesNotCopied: missing.filter(f => !isPreview(f.name)).length,
      notCopiedBytes: missing.reduce((sum, f) => sum + (f.size ?? 0), 0),
    });
  }
  folders.sort((a, b) => b.bytes - a.bytes);
  return { folders, totalBytes: folders.reduce((sum, f) => sum + f.bytes, 0) };
}

/**
 * Deletes the named folders. A name that is not a sub-frame folder on the scope right now is reported and skipped, never deleted.
 * When `fence` is given, the folder is re-listed and checked against it (and its files against `copyCheck`) immediately before
 * anything is removed; a folder that fails is refused with an error and nothing in it is touched.
 */
export async function deleteSubFolders(io: ShareIO, names: string[], copyCheck?: CopyCheck, archiveAll = false, fence?: DeleteFence): Promise<SubFolderResult[]> {
  const live = new Map((await liveSubFolders(io)).map(f => [f.name, f.mtimeMs] as const));
  const results: SubFolderResult[] = [];
  for (const name of [...new Set(names)]) {
    if (!isPlainName(name) || !live.has(name)) {
      results.push({ name, files: 0, bytesFreed: 0, uncopied: 0, error: 'not-found' });
      continue;
    }
    const path = join(io.basePath, name);
    const result: SubFolderResult = { name, files: 0, bytesFreed: 0, uncopied: 0, error: null };
    try {
      if (fence) {
        const mtimeMs = live.get(name) ?? null;
        if (fence.activeFolder === null) {
          result.error = 'active-folder-unknown';
          results.push(result);
          continue;
        }
        if (name === fence.activeFolder) {
          result.error = 'active-folder';
          results.push(result);
          continue;
        }
        if (mtimeMs === null || mtimeMs <= 0 || fence.now - mtimeMs < fence.minAgeMs) {
          result.error = 'too-recent';
          results.push(result);
          continue;
        }
      }
      const inside = await io.list(path);
      if (inside.some(e => e.type === 'dir')) {
        result.error = 'has-folders';
      } else {
        if (copyCheck) {
          const expected = expectedCopies(inside, archiveAll);
          const have = copyCheck(expected.map(f => ({ name: f.name, size: f.size })));
          result.uncopied = expected.filter(f => !have.has(f.name)).length;
        } else if (fence?.requireCopied) {
          result.uncopied = expectedCopies(inside, archiveAll).length;
        }
        if (fence?.requireCopied && result.uncopied > 0) {
          result.error = 'not-copied';
          results.push(result);
          continue;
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
