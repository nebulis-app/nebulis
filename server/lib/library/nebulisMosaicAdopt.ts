/**
 * Panels of a Nebulis mosaic that an earlier import filed one object per panel, or under the plain target. Their files
 * move to the `_mosaic` object. The recorded source folder says which files came from which panel, so this needs no
 * telescope and leaves the target's other frames where they are.
 */
import fs from 'fs';
import path from 'path';
import db from '../db.js';
import { getLibraryDir } from '../libraryPath.js';
import { isRealFile } from '../telescopeFiles.js';
import { adoptAsiairMosaicPanels } from './asiairMosaicAdopt.js';
import { getLibraryFilesForObject } from './libraryFiles.js';
import { rekeyLibraryObject } from './libraryRekey.js';
import { nebulisMosaicTarget } from './nebulisMosaic.js';

const fromPanelFolders = db.prepare<[], { objectId: string; sourcePath: string }>(
  `SELECT f.objectId, f.sourcePath FROM libraryFiles f JOIN libraryObjects o ON o.objectId = f.objectId
    WHERE f.sourcePath LIKE '% r%c%' AND f.missingSince IS NULL AND o.deleted = 0`,
);
const isDeleted = db.prepare<[string], { one: number }>('SELECT 1 AS one FROM libraryObjects WHERE objectId = ? AND deleted = 1');
const forgetNightTombstones = db.prepare<[string]>('DELETE FROM libraryDeletedSessions WHERE objectId = ?');

/** An object that exists only because a panel was imported on its own. */
const PANEL_OBJECT_ID = /r[1-9]\d?c[1-9]\d?$/;

/** Returns the objects whose contents changed. */
export function adoptNebulisMosaicPanels(objectIdOf: (name: string) => string): string[] {
  const moves = new Map<string, { from: string; to: string; panels: Set<string> }>();
  for (const { objectId, sourcePath } of fromPanelFolders.all()) {
    const folder = path.posix.basename(path.posix.dirname(sourcePath));
    const mosaic = nebulisMosaicTarget(folder);
    if (!mosaic) continue;
    const to = objectIdOf(folder);
    // The user's own redirect can keep a panel where it is, and a mosaic they deleted stays deleted.
    if (to === objectId || !/_mosaic$/i.test(to) || isDeleted.get(to)) continue;
    const key = `${objectId}\n${to}`;
    const move = moves.get(key) ?? { from: objectId, to, panels: new Set<string>() };
    move.panels.add(folder);
    moves.set(key, move);
  }

  const changed = new Set<string>();
  for (const { from, to, panels } of moves.values()) {
    if (adoptAsiairMosaicPanels(from, to, panels) === 0) continue;
    changed.add(to);
    if (PANEL_OBJECT_ID.test(from) && removeIfEmptied(from, to)) continue;
    changed.add(from);
  }
  return [...changed];
}

/** Folds a panel object with no files left into the mosaic, so its notes and favorite follow. */
function removeIfEmptied(from: string, to: string): boolean {
  if (getLibraryFilesForObject(from).length > 0) return false;
  // Moving a night tombstones it on the source. Carried over, that would hide the same night on the mosaic.
  forgetNightTombstones.run(from);
  const folder = db.prepare<[string], { folderName: string }>('SELECT folderName FROM libraryObjects WHERE objectId = ?').get(from)?.folderName;
  rekeyLibraryObject(from, to);
  if (folder) removeLeftoverFolder(folder);
  return true;
}

/** Deletes an object folder that holds nothing but bookkeeping files. Only ever a direct child of the library. */
function removeLeftoverFolder(folderName: string): void {
  if (folderName !== path.basename(folderName) || folderName === '.' || folderName === '..') return;
  const dir = path.join(getLibraryDir(), folderName);
  try {
    const entries = fs.readdirSync(dir, { recursive: true, withFileTypes: true });
    if (entries.some(e => e.isFile() && isRealFile(e.name))) return;
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[library] could not remove the emptied mosaic panel folder %s:', folderName, err);
  }
}
