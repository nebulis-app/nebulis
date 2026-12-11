/**
 * Panel frames of an ASIAIR mosaic that an import filed under the plain target.
 *
 * Before the walker knew the ASIAIR's panel folders (`M 31_1-1`, `M 31_1-2`, ...),
 * each one resolved to the plain target (`M31`), so its frames sit there next to
 * the target's ordinary nights. Now that the panels make one `M31_mosaic` object,
 * the next import would copy every frame a second time into it and leave the old
 * copies behind. Moving them first lets that import find them already in place.
 */
import path from 'path';
import { getLibraryFilesForObject, objectRelativePath, resolverFor } from './libraryFiles.js';
import { libraryHasObject, moveObservation } from './observations.js';
import { asiairMosaicTarget } from '../walkers/asiairWalker.js';

/** The panel folders among a discovered target's sources, and the plain target they were once filed under.
 *  Null for a target with no panels. */
export function asiairPanelsOf(sources: ReadonlyArray<{ dir: string }>): { base: string; panels: Set<string> } | null {
  const panels = new Set(sources.map(s => path.posix.basename(s.dir)).filter(n => asiairMosaicTarget(n)));
  const [first] = panels;
  return first === undefined ? null : { base: first.replace(/_[^_]+$/, ''), panels };
}

/**
 * Move to `mosaicObjectId` the files of `baseObjectId` that were copied from one
 * of `panelFolders` (the panel folder names on the device, `M 31_1-1`). The
 * recorded source path tells them apart from the target's other frames, so a
 * night that holds both moves only its panel frames. Returns how many files moved.
 */
export function adoptAsiairMosaicPanels(
  baseObjectId: string,
  mosaicObjectId: string,
  panelFolders: ReadonlySet<string>,
): number {
  if (baseObjectId === mosaicObjectId || panelFolders.size === 0 || !libraryHasObject(baseObjectId)) return 0;
  const identity = resolverFor(baseObjectId);
  const byNight = new Map<string, Set<string>>();
  for (const row of getLibraryFilesForObject(baseObjectId)) {
    if (!row.sourcePath || row.missingSince) continue;
    if (!panelFolders.has(path.posix.basename(path.posix.dirname(row.sourcePath)))) continue;
    const rel = objectRelativePath(row.relPath);
    const night = identity.session(rel);
    if (!night) continue;
    const files = byNight.get(night) ?? new Set<string>();
    files.add(rel);
    byNight.set(night, files);
  }
  let moved = 0;
  for (const [night, files] of byNight) moved += moveObservation(baseObjectId, night, mosaicObjectId, files).moved;
  return moved;
}
