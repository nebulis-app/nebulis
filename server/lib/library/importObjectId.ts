/**
 * The one answer to "which library object is this device folder?" for every import path.
 *
 * The telescope sync used to stop at `resolveCanonicalId(normalizeObjectId(folderName))`, which only knows designations.
 * The folder wizard also reads common names and designations embedded in a longer name. So a Dwarf folder called
 * "California Nebula" became an `Unknown` object named `CaliforniaNebula` through a sync and `NGC1499` through the
 * wizard, and a "Remember this" reclassify redirect was honored by the wizard and ignored by the next sync.
 *
 * Order:
 *  1. The catalog's own alias resolution, exactly as before.
 *  2. If that did not recognize the name, the wizard's identification (embedded designation, common name). An object
 *     already stored under the unrecognised id keeps it: a library that imported "CaliforniaNebula" before this
 *     existed must not grow a second object on its next sync.
 *  3. A user's reclassify redirect wins over all of it, because it exists to correct a wrong catalog answer.
 *  4. A comet is one object however it is spelled, and so is any name that differs only in capitals. Two ids that
 *     differ only in capitals would share one folder on macOS and Windows, and deleting one would delete the other.
 */
import db from '../db.js';
import { resolveCanonicalId } from '../catalogAliases.js';
import { normalizeObjectId } from '../telescopeFiles.js';
import { getDesignationRedirect } from './designationRedirects.js';
import { identifyObjectFromFolderName } from './objectIdentification.js';
import { cometKey } from './movingObject.js';
import { nebulisMosaicTarget } from './nebulisMosaic.js';

const objectExists = db.prepare<[string], { one: number }>('SELECT 1 AS one FROM libraryObjects WHERE objectId = ?');

const sameLetters = db.prepare<[string, string], { objectId: string }>(
  'SELECT objectId FROM libraryObjects WHERE objectId = ? COLLATE NOCASE ORDER BY objectId = ? DESC, deleted LIMIT 1',
);
const allObjectIds = db.prepare<[], { objectId: string }>('SELECT objectId FROM libraryObjects ORDER BY deleted');

/** The library's own spelling of `objectId`, when it already holds one that differs only in capitals. */
export function existingSpelling(objectId: string): string {
  return sameLetters.get(objectId, objectId)?.objectId ?? objectId;
}

/** The id for a comet's name, or null for anything else. A comet the library already has keeps its id. */
function cometObjectId(rawName: string): string | null {
  const keyOf = (name: string) => cometKey(name.trim().replace(/^comet[\s_-]*/i, ''));
  const key = keyOf(rawName);
  if (!key) return null;
  const held = allObjectIds.all().find(r => keyOf(r.objectId) === key);
  if (held) return held.objectId;
  // `C/2023 A3` is written `C-2023A3`, as the telescope's own folder name normalizes. Others keep their spelling.
  return key.includes('/') ? key.replace('/', '-').replace(' ', '') : null;
}

/** "Horsehead" for "Horsehead Nebula": a short name that finishes only one way. */
function shortName(rawName: string): string | null {
  const found = new Set(['Nebula', 'Galaxy']
    .map(kind => identifyObjectFromFolderName(`${rawName.trim()} ${kind}`)?.targetObjectId)
    .filter((id): id is string => !!id));
  return found.size === 1 ? [...found][0] : null;
}

export function resolveImportObjectId(
  rawName: string,
  isKnownObject: (objectId: string) => boolean = id => objectExists.get(id) !== undefined,
): string {
  // A Nebulis mosaic panel is imported as its mosaic, unless the user has redirected that exact panel.
  const mosaic = nebulisMosaicTarget(rawName);
  if (mosaic) return getDesignationRedirect(normalizeObjectId(rawName)) ?? resolveImportObjectId(mosaic, isKnownObject);
  const normalized = normalizeObjectId(rawName);
  let objectId = resolveCanonicalId(normalized);
  if (objectId === normalized && !isKnownObject(objectId)) {
    const identified = identifyObjectFromFolderName(rawName.trim())?.targetObjectId
      ?? cometObjectId(rawName)
      ?? (existingSpelling(objectId) === objectId ? shortName(rawName) : null);
    if (identified) objectId = resolveCanonicalId(identified);
  }
  return getDesignationRedirect(normalized) ?? getDesignationRedirect(objectId) ?? existingSpelling(objectId);
}

/**
 * A per-run memo over `resolveImportObjectId`.
 *
 * One import resolves the same device folder name several times — the target
 * filter, the tombstone filter and the per-object loop each ask again — and
 * every call costs up to three prepared SQLite lookups plus the regex work.
 * The catalogue is fixed data, and a redirect edited in the middle of a run is
 * not worth re-resolving every folder for, so one Map per run gives the same
 * answers for a fraction of the work.
 */
export function createImportObjectIdResolver(): (rawName: string) => string {
  const memo = new Map<string, string>();
  // The spelling used first in this run, so two new folders that differ only in capitals become one object.
  const spelling = new Map<string, string>();
  return (rawName: string): string => {
    const hit = memo.get(rawName);
    if (hit !== undefined) return hit;
    const found = resolveImportObjectId(rawName);
    const resolved = spelling.get(found.toLowerCase()) ?? found;
    spelling.set(found.toLowerCase(), resolved);
    memo.set(rawName, resolved);
    return resolved;
  };
}
