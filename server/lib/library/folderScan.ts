/**
 * Folder-import wizard — phase 1: scan (dry run).
 *
 * Walks a folder the server can read and produces a *plan*: which objects it
 * found, the catalog match for each, and the sessions each object's files
 * derive into (plus an "unsorted" bucket for files with no derivable date).
 * Copies nothing. The user reviews and edits the plan, then phase 2
 * (commitFolderImport in import.ts) applies it.
 *
 * The folder-walking + per-file date derivation here is shared with commit so
 * the two phases agree exactly: scan shows what commit will do.
 */
import fs from 'fs';
import path from 'path';
import {
  isObjectFolder,
  isSubFolder,
  getObjectFromSubFolder,
  isRealFile,
  isSidecarFile,
  observingNightDate,
} from '../telescopeFiles.js';
import { identifyObjectFromFolderName } from './objectIdentification.js';
import { getAliasesForCanonical } from '../catalogAliases.js';
import {
  classifyImportFile,
  countSkip,
  summarizeSkips,
  type ImportSkipSummary,
  type SkipTally,
} from './importFilter.js';
import { planObjectFolder, groupByTarget, targetFromFileName, isNonObjectFolder, isDeviceModelFolder } from './objectDiscovery.js';
import { deriveFileDate, confidenceForSource, type DerivedDate, type DateSource } from './dateDerivation.js';
import { isStartrailsFolder, STARTRAILS_TARGET_NAME } from './dwarfStartrails.js';
import {
  isDwarfSessionFolder,
  isDwarfMosaicFolder,
  extractTargetFromSessionFolder,
  getWalkerConfig,
} from '../walkers/index.js';
import type { TelescopeKind } from '../telescopes.js';
import { log } from '../logger.js';
import { isFitsFileName } from '../fitsIntegrity.js';
import { damageReason } from '../imageIntegrity.js';
import { fitsObjectName } from '../fitsObject.js';
import { withDeadline } from '../deadline.js';
import { createYielder } from './sourceWalk.js';

/** A source object discovered under the scan root: one library object built
 *  from one top-level folder (plus its `_sub` companion), or the root's own
 *  loose files. */
export interface ObjectSource {
  /** Folder name (or scan-root basename for loose files). Default target. */
  folderName: string;
  /** Directories whose files belong to this object (object dir + `_sub`). */
  sourceDirs: string[];
  /** When true, only top-level files of sourceDirs[0] are taken (used for the
   *  loose-files-at-root object so it doesn't swallow the object subfolders). */
  topLevelOnly: boolean;
  /** When set, only files whose basename is in this set are included. Used when
   *  a flat folder is split into per-target sources by filename parsing. */
  fileNames?: Set<string>;
  /** Folder names directly inside a source dir that are not walked: they hold no observations and are handled apart. */
  skipDirs?: Set<string>;
}

/** What `collectObjectSources` found under a scan root. */
export interface CollectedSources {
  sources: ObjectSource[];
  /** Directory names left out because they hold no observations, so callers can
   *  tell the user instead of silently returning a shorter list. Relative to
   *  `resolvedRoot`, not to the root the caller passed in. */
  excludedFolders: string[];
  /** The directory the object level was actually found in: the given root, or
   *  the vendor base path below it when one was detected. Excluded folders are
   *  children of *this*, so archive mode needs it to locate them on disk. */
  resolvedRoot: string;
  /** Set when a known telescope's vendor base path (e.g. "Astronomy" for
   *  Dwarf) was found as a direct child of the given root and the scan
   *  descended into it instead of treating the root's own children as
   *  objects. Lets the caller tell the user why: pointing the wizard at a
   *  Dwarf volume root instead of its Astronomy/ folder used to collapse
   *  every target into one pseudo-object named after the base path. */
  basePathDetected: string | null;
}

export interface WalkedFile {
  absPath: string;
  /** Path relative to its source dir, posix-style (for the folder-date hint). */
  relPath: string;
  name: string;
  size: number;
  derived: DerivedDate;
  /** True when the file was found under a `_sub` directory. The walk already
   *  knows this (it is what gates classifyImportFile); carrying it on the file
   *  lets the commit record the same directory-wins role in libraryFiles
   *  instead of re-guessing sub-frame-ness from the name. */
  fromSubFolder: boolean;
}

export interface CatalogMatch {
  /** Normalized catalog id, e.g. "M31" — also the resulting library objectId. */
  objectId: string;
  name: string;
  type: string;
  constellation: string | null;
  magnitude: number | null;
  /** Other catalog designations for the same object ("C1" for NGC188). */
  aliases: string[];
}

export interface ScannedSession {
  date: string;
  fileCount: number;
  bytes: number;
  source: DateSource;
  confidence: 'high' | 'medium' | 'low' | 'none';
}

export interface ScannedObject {
  folderName: string;
  fileCount: number;
  bytes: number;
  sessions: ScannedSession[];
  unsortedCount: number;
  unsortedBytes: number;
  catalogMatch: CatalogMatch | null;
  /** The id the object is stored under by default: the catalog match, keeping an imaging variant
   *  (`M16_Ha`, `M31_mosaic`) so it lands as its own object like a telescope sync stores it. Null when
   *  nothing matched (the wizard then falls back to the folder name). */
  targetObjectId: string | null;
}

/** One reason files under the scan root will not be imported, and how many.
 *  Alias of the shared shape so the wizard and the telescope import can't
 *  drift into reporting the same skip two different ways. */
export type ScanSkip = ImportSkipSummary;

export interface ScanResult {
  rootPath: string;
  objects: ScannedObject[];
  totals: {
    objects: number;
    files: number;
    sessions: number;
    unsorted: number;
    bytes: number;
  };
  /** Files found but not importable, grouped by why, largest group first. Lets
   *  the review screen account for the gap between what the user picked and
   *  what will land, instead of just showing a shorter list. */
  skipped: ScanSkip[];
  /** Names of the top-level folders left out because they hold no observations
   *  (CALI_FRAME, RESTACKED, ...). The `non-observation-folder` skip line only
   *  carries a count, and a count with no names reads as a bug rather than a
   *  decision: the user knows exactly which folders they pointed us at. */
  excludedFolders: string[];
  /** True when the file cap was hit and the scan is incomplete. */
  truncated: boolean;
  /** Set when the scan detected the given root was a device volume root and
   *  descended into the telescope's vendor base path (e.g. "Astronomy") to
   *  find objects. Null when no descent happened, including when no
   *  telescope kind was supplied. */
  basePathDetected: string | null;
}

/** One object's decisions in the edited plan the user sends back to commit.
 *  Identified by `folderName`, which commit re-matches against the sources it
 *  re-derives from the root (the client's paths are never trusted). */
export interface CommitObjectPlan {
  folderName: string;
  /** Exclude this object entirely. */
  skip?: boolean;
  /** Library objectId to store under (a catalog id like "M31", or a name).
   *  Sanitized + normalized server-side. */
  targetObjectId: string;
  /** Display/folder name for the library object. Sanitized server-side. */
  targetFolderName: string;
  /** Maps each derived session date (or the literal "unknown" bucket) to a
   *  final date, or null to drop those files. Dates absent from the map keep
   *  their derived date; "unknown" defaults to dropped. Merging two sessions
   *  is expressed by pointing both at the same final date. */
  sessionMap: Record<string, string | null>;
}

export interface CommitPlan {
  rootPath: string;
  objects: CommitObjectPlan[];
  /** Per-import override for the importSubFrames app setting. */
  importSubFrames?: boolean;
  /** Per-import override for the importFits app setting. */
  importFits?: boolean;
  /** Per-import override for archive mode: keep files Nebulis has no use for,
   *  so the imported folder can be a complete copy. See classifyImportFile. */
  archiveAllFiles?: boolean;
  /** Telescope to stamp every session created by this import with, or null/
   *  absent to leave sessions untagged. */
  telescopeId?: string | null;
  /** Optical configuration of that telescope the files were shot through
   *  (e.g. the reducer), stamped on the same sessions. Absent = let the FITS
   *  focal length decide (see sessionOptics.ts). Ignored without telescopeId
   *  or when it is not one of that telescope's configurations. */
  opticalConfigId?: string | null;
}

/** Key used for the unsorted (no-derivable-date) bucket in a sessionMap. */
export const UNSORTED_KEY = 'unknown';

// Bounds so a user pointed at a huge tree (or a symlink loop) can't hang the
// server or exhaust memory. A real astrophotography library is well under this.
const MAX_FILES_PER_OBJECT = 50_000;
const MAX_DEPTH = 8;
/** One filesystem call on the folder being imported. A stalled network mount ends the walk of that
 *  directory instead of hanging the request. */
const IO_DEADLINE_MS = 30_000;

/** Top-level real filenames in a directory, or none if it cannot be read. */
function readRealFileNames(dirPath: string): string[] {
  try {
    return fs.readdirSync(dirPath, { withFileTypes: true })
      .filter(e => e.isFile() && isRealFile(e.name))
      .map(e => e.name);
  } catch {
    return [];
  }
}

/** Priority order used to pick the dominant date source for a session. */
const SOURCE_RANK: Record<DateSource, number> = {
  fits: 4, filename: 3, folder: 2, mtime: 1, none: 0,
};

/**
 * Discover the object sources under `rootPath`:
 *   - each top-level folder that looks like an object (M31, NGC7000, ...),
 *     merged with its `_sub` companion folder;
 *   - any `_sub` folder with no sibling object folder, as its own object;
 *   - the root's own loose files as a single object named after the root.
 *
 * Sources are deliberately generous: they say which files *belong* to an
 * object, not which will be imported. That is why this takes no settings —
 * classifyImportFile makes the keep/drop call during the walk, so the two can
 * never disagree and the scan can report what it skipped and why.
 *
 * When `telescopeKind` is known, this first checks whether the given root is
 * actually the *device's* root (e.g. a Dwarf volume mount) rather than the
 * folder that directly contains object folders — recognizable because the
 * vendor's base path (`Astronomy` for every Dwarf model) exists as a direct
 * child. If so, it descends into that child before classifying anything as
 * an object folder. Without this, pointing the wizard at a Dwarf volume root
 * finds one child ("Astronomy"), which passes as a single object folder and
 * swallows every target's every session into one pseudo-object. Omitting
 * `telescopeKind` (the wizard's "Not sure / mixed sources" case) preserves
 * the previous behavior exactly: the given root's direct children are
 * always the object level.
 */
/** Case-insensitive child-directory lookup. ASIAIR's own casing is consistent,
 *  but a tree copied through a case-preserving share or restored from a backup
 *  may not be. Returns the real on-disk name. */
function findChildDir(dirPath: string, name: string): string | null {
  try {
    const hit = fs.readdirSync(dirPath, { withFileTypes: true })
      .find(e => e.isDirectory() && e.name.toLowerCase() === name.toLowerCase());
    return hit ? hit.name : null;
  } catch {
    return null;
  }
}

function readChildDirs(dirPath: string): string[] {
  try {
    return fs.readdirSync(dirPath, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name);
  } catch {
    return [];
  }
}

/**
 * ASIAIR layout, for the folder-import wizard.
 *
 *   <root>/Autorun/Light/<Target>/     frames
 *   <root>/Plan/Light/<Target>/        frames
 *   <root>/Live/<Target>/              live-stacked output
 *   <root>/Autorun|Plan/Dark|Flat|Bias calibration, excluded
 *
 * One target appearing in several of those is one object, so its directories
 * are grouped into a single ObjectSource. That is the same mechanism the Dwarf
 * pass uses to merge two nights of one target, just seeded from a different
 * shape of tree.
 *
 * Returns null when the tree has none of the ASIAIR capture-mode folders, so a
 * caller can fall back to ordinary folder handling.
 */
function collectAsiairObjectSources(rootPath: string): CollectedSources | null {
  // Removable media nests everything under `ASIAir/`; an SMB share is already
  // inside. Only descend when the child actually holds the capture-mode
  // folders, so a user folder that happens to be named "ASIAir" cannot
  // silently redirect the scan.
  let resolvedRoot = rootPath;
  let basePathDetected: string | null = null;
  const usbRoot = findChildDir(rootPath, 'ASIAir');
  if (usbRoot) {
    const inner = path.join(rootPath, usbRoot);
    if (['Autorun', 'Plan', 'Live'].some(n => findChildDir(inner, n))) {
      resolvedRoot = inner;
      basePathDetected = usbRoot;
    }
  }

  const modeDirs = ['Autorun', 'Plan']
    .map(name => findChildDir(resolvedRoot, name))
    .filter((n): n is string => n !== null);
  const liveDir = findChildDir(resolvedRoot, 'Live');
  if (modeDirs.length === 0 && !liveDir) return null;

  /** space-stripped lowercase target -> raw display name + its directories */
  const groups = new Map<string, { raw: string; dirs: string[] }>();
  const addDir = (raw: string, dir: string): void => {
    const key = raw.replace(/\s+/g, '').toLowerCase();
    const group = groups.get(key) ?? { raw, dirs: [] };
    group.dirs.push(dir);
    groups.set(key, group);
  };

  const excludedFolders: string[] = [];
  const sources: ObjectSource[] = [];

  for (const mode of modeDirs) {
    const modePath = path.join(resolvedRoot, mode);
    for (const child of readChildDirs(modePath)) {
      // Dark/Flat/Bias carry no target and are never observations. They are
      // reported as excluded so the user is told, and archive mode picks them
      // up from resolvedRoot by that same relative name.
      if (isNonObjectFolder(child)) excludedFolders.push(`${mode}/${child}`);
    }
    const lightDir = findChildDir(modePath, 'Light');
    if (!lightDir) continue;
    const lightPath = path.join(modePath, lightDir);

    for (const target of readChildDirs(lightPath)) {
      if (!isObjectFolder(target) || isNonObjectFolder(target)) continue;
      addDir(target, path.join(lightPath, target));
    }

    // Older firmware wrote frames straight into Light/ with no target folder.
    // The filename still carries the target, so group by that rather than
    // dropping them or creating one object literally named "Light".
    const loose = readRealFileNames(lightPath);
    if (loose.length > 0) {
      const byTarget = new Map<string, string[]>();
      for (const name of loose) {
        const target = targetFromFileName(name);
        if (!target) continue;
        const bucket = byTarget.get(target) ?? [];
        bucket.push(name);
        byTarget.set(target, bucket);
      }
      for (const [target, fileNames] of byTarget) {
        sources.push({
          folderName: target,
          sourceDirs: [lightPath],
          topLevelOnly: true,
          fileNames: new Set(fileNames),
        });
      }
    }
  }

  if (liveDir) {
    const livePath = path.join(resolvedRoot, liveDir);
    for (const target of readChildDirs(livePath)) {
      if (!isObjectFolder(target) || isNonObjectFolder(target)) continue;
      addDir(target, path.join(livePath, target));
    }
  }

  for (const child of readChildDirs(resolvedRoot)) {
    if (isNonObjectFolder(child)) excludedFolders.push(child);
  }

  for (const { raw, dirs } of groups.values()) {
    sources.push({ folderName: raw, sourceDirs: dirs, topLevelOnly: false });
  }

  if (sources.length === 0 && excludedFolders.length === 0) return null;
  return { sources, excludedFolders: excludedFolders.sort(), resolvedRoot, basePathDetected };
}

/** A catalog designation opening a file name, as in "M101_final_edit.jpg". */
const LEADING_DESIGNATION = /^((?:M|NGC|IC|Sh2-)\s?\d+)(?=[_\s.-])/i;

/** Add each file that names a catalog object to that object's group, and return the ones that name none. */
function fileByOwnObject(dir: string, names: readonly string[], groups: Map<string, string[]>): string[] {
  const identified = (name: string): string | undefined => identifyObjectFromFolderName(name)?.targetObjectId;
  const groupOf = new Map([...groups.keys()].map(key => [identified(key) ?? key, key]));
  const rest: string[] = [];
  for (const name of names) {
    const said = (isFitsFileName(name) ? fitsObjectName(path.join(dir, name)) : null) ?? LEADING_DESIGNATION.exec(name)?.[1];
    const object = said ? identified(said) : undefined;
    if (!object) {
      rest.push(name);
      continue;
    }
    const key = groupOf.get(object) ?? object;
    groupOf.set(object, key);
    groups.set(key, [...(groups.get(key) ?? []), name]);
  }
  return rest;
}

export function collectObjectSources(rootPath: string, telescopeKind?: TelescopeKind): CollectedSources {
  containerProbesLeft = CONTAINER_PROBE_BUDGET;
  // ASIAIR nests targets two levels down under a capture-mode and frame-type
  // pair, and the same target can appear under several of them at once. That
  // is not something `basePath` can describe, so it gets its own pass. It
  // returns null for a tree that turns out not to be ASIAIR-shaped (a user who
  // picked the kind but pointed at a plain folder of images), which falls
  // through to the ordinary handling below rather than erroring.
  if (telescopeKind === 'asiair') {
    const asiair = collectAsiairObjectSources(rootPath);
    if (asiair) return asiair;
  }

  let basePathDetected: string | null = null;
  if (telescopeKind) {
    const { basePath } = getWalkerConfig(telescopeKind);
    if (basePath) {
      const candidate = path.join(rootPath, basePath);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
        rootPath = candidate;
        basePathDetected = basePath;
      }
    }
  }

  // Per-object listings below (readRealFileNames) already tolerate a failed
  // read by treating it as "no files". The root listing can't do that — it
  // has nothing to fall back to — but it also shouldn't abort the whole
  // commit over one transient hiccup (a flaky network-mounted share, a
  // momentary lock on the staged upload dir): commitFolderImport deletes the
  // staged upload on any failure, so losing that over a blip is expensive
  // for the user. One immediate retry before propagating the error.
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(rootPath, { withFileTypes: true });
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err), rootPath }, '[folder-scan] root listing failed, retrying once');
    entries = fs.readdirSync(rootPath, { withFileTypes: true });
  }
  // Folders that are not observations (CALI_FRAME, RESTACKED, Panoramas, ...)
  // are pulled out before anything else so they can never become library
  // objects. Excluding them here rather than at either call site is what keeps
  // the scan's plan and commit's re-derivation in agreement.
  const { sources, excludedFolders } = collectLevel(rootPath, entries, '', 0);

  // Guarantee a unique folderName per source. Nothing above prevents two
  // independently-discovered sources landing on the same name — e.g. a split
  // target from one folder's filenames colliding with a literal top-level
  // directory of that name, or a loose-file target colliding with an object
  // folder. commitFolderImport's planByFolder keys the user's per-object
  // decisions (targetObjectId, sessionMap, skip) by folderName in a plain
  // Map, so two sources sharing a name used to silently collapse onto one
  // plan entry: both got processed, but only one's session-date decisions
  // applied, and the other's files were session-mapped by a plan that never
  // saw their actual dates (usually landing in date-dropped). Disambiguating
  // here keeps a strict 1:1 between what the scan shows the user and what a
  // commit plan entry can address; the user can still merge them by hand
  // afterward (rename one to the other's target) same as any other alias.
  const nameCounts = new Map<string, number>();
  for (const source of sources) {
    nameCounts.set(source.folderName, (nameCounts.get(source.folderName) ?? 0) + 1);
  }
  const nameSeen = new Map<string, number>();
  for (const source of sources) {
    if ((nameCounts.get(source.folderName) ?? 0) <= 1) continue;
    const seen = (nameSeen.get(source.folderName) ?? 0) + 1;
    nameSeen.set(source.folderName, seen);
    if (seen > 1) source.folderName = `${source.folderName} (${seen})`;
  }

  return { sources, excludedFolders, resolvedRoot: rootPath, basePathDetected };
}

// How many folder levels of category folders ("Astro/2025/Q3/Clusters/Globular/M92") the scan will look
// through to find the object level. Deep archives exist, so this is generous, but the probe walks every
// non-object folder it meets, so it is also capped by a budget of directory reads per scan: picking a huge
// folder (a whole photos drive) can never turn into an exhaustive crawl. Past the budget a folder is treated
// as an object, which is what every folder past the depth limit already was.
const MAX_CONTAINER_DEPTH = 8;
const CONTAINER_PROBE_BUDGET = 2000;
let containerProbesLeft = CONTAINER_PROBE_BUDGET;

/**
 * Whether a folder only groups objects rather than being one. True for a
 * telescope-model folder ("1. Seestar S50"), and for a folder whose own name
 * identifies no catalog object but which holds folders that do (directly, or
 * through another container). Deliberately false for anything that names an
 * object itself, so "M 31 - Andromeda" holding dated session folders stays one
 * object.
 */
function isContainerDir(absDir: string, name: string, depth: number): boolean {
  if (isDeviceModelFolder(name)) return true;
  if (isDwarfSessionFolder(name) || identifyObjectFromFolderName(name)) return false;
  if (depth + 1 >= MAX_CONTAINER_DEPTH) return false;
  if (containerProbesLeft <= 0) return false;
  containerProbesLeft--;
  return readChildDirs(absDir)
    .filter(k => !k.startsWith('.') && isObjectFolder(k) && !isSubFolder(k) && !isNonObjectFolder(k))
    .some(k => identifyObjectFromFolderName(k) !== null || isContainerDir(path.join(absDir, k), k, depth + 1));
}

/**
 * True when `name` identifies a catalog object and no folder or file under `dir` names a different one. A folder directly
 * inside that names the same object is the object's folder, and `dir` just holds it ("M31 backup" with "M31" in it).
 */
function holdsOnlyItsOwnObject(dir: string, name: string): boolean {
  const own = identifyObjectFromFolderName(name)?.targetObjectId;
  if (!own) return false;
  const isOther = (target: string | null): boolean => {
    if (!target) return false;
    const found = identifyObjectFromFolderName(target)?.targetObjectId;
    return found !== undefined && found !== own;
  };
  const visit = (current: string, depth: number): boolean => {
    if (readRealFileNames(current).some(f => isOther(targetFromFileName(f)))) return false;
    return readChildDirs(current)
      .filter(k => !k.startsWith('.') && !isNonObjectFolder(k))
      .every(k => {
        // A session folder names its target even when the catalog does not know it.
        if (isDwarfSessionFolder(k)) return false;
        if (isOther(isSubFolder(k) ? getObjectFromSubFolder(k) : k)) return false;
        if (depth + 1 >= MAX_CONTAINER_DEPTH || containerProbesLeft <= 0) return true;
        containerProbesLeft--;
        return visit(path.join(current, k), depth + 1);
      });
  };
  const holdsOwnFolder = readChildDirs(dir)
    .some(k => !isSubFolder(k) && identifyObjectFromFolderName(k)?.targetObjectId === own);
  return !holdsOwnFolder && visit(dir, 0);
}

/** A folder named for a night: `2025-03-01`, `2025-03-01_2126`, `20250301`. */
const NIGHT_FOLDER_NAME = /^(?:(?:19|20)\d{2}-\d{2}-\d{2}|(?:19|20)\d{6})(?!\d)/;
/** The random id an upload is staged under (a UUID). */
const STAGING_FOLDER_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One directory level of object discovery: its object folders (with `_sub`
 *  companions), Dwarf session groups and loose files, plus recursion into any
 *  container folders. `relPrefix` keeps excluded-folder names relative to the
 *  scan's resolved root. */
function collectLevel(
  rootPath: string,
  entries: fs.Dirent[],
  relPrefix: string,
  depth: number,
): { sources: ObjectSource[]; excludedFolders: string[] } {
  // A Dwarf mosaic capture is one observation, not one object per panel. When
  // the wizard is pointed at the mosaic parent itself, its direct children are
  // the panel folders; without this they each became a separate
  // "IC 1805(1)" / "IC 1805(2)" source, and the parent's own loose preview was
  // a third object that could be imported on its own with no panel data.
  const selfName = path.basename(rootPath);
  if (depth === 0 && isDwarfMosaicFolder(selfName)) {
    const target = extractTargetFromSessionFolder(selfName) ?? selfName;
    const excluded = entries
      .filter(e => e.isDirectory() && isNonObjectFolder(e.name))
      .map(e => relPrefix + e.name)
      .sort();
    return {
      sources: [{ folderName: target, sourceDirs: [rootPath], topLevelOnly: false }],
      excludedFolders: excluded,
    };
  }

  const allDirs = entries.filter(e => e.isDirectory());
  const candidateDirs = allDirs.filter(e => !isNonObjectFolder(e.name));

  // A folder whose only sub-folders are nights (`2025-03-01_2126`, `20250301`) is one object's pictures: those
  // folders are its sessions, not objects of their own. Without this, pointing the wizard at `NGC1499` offered one
  // object per night. An import's staging folder is named by a random id, which says nothing about the object, so
  // it keeps the per-night reading.
  // The same goes for a folder named for one object whose sub-folders say nothing else ("M31" holding LIGHTS and
  // stacked): each of those became an object, and the night was split between them.
  if (depth === 0 && candidateDirs.length > 0 && !STAGING_FOLDER_NAME.test(selfName)
    && (candidateDirs.every(e => NIGHT_FOLDER_NAME.test(e.name)) || holdsOnlyItsOwnObject(rootPath, selfName))) {
    const excluded = allDirs.filter(e => isNonObjectFolder(e.name)).map(e => e.name).sort();
    return {
      sources: [{ folderName: selfName, sourceDirs: [rootPath], topLevelOnly: false, skipDirs: new Set(excluded) }],
      excludedFolders: excluded.map(name => relPrefix + name),
    };
  }
  // Hand-organized trees group objects under category folders ("1. Caldwell
  // Objects") and telescope folders ("1. Seestar S50"). Those are containers,
  // not objects: descend into them so the object level is found at any depth.
  const containerDirs = depth < MAX_CONTAINER_DEPTH
    ? candidateDirs.filter(e => isObjectFolder(e.name) && isContainerDir(path.join(rootPath, e.name), e.name, depth))
    : [];
  const containerNames = new Set(containerDirs.map(d => d.name));
  const objectDirs = candidateDirs.filter(e => isObjectFolder(e.name) && !containerNames.has(e.name));
  const subDirs = candidateDirs.filter(e => isSubFolder(e.name));

  const sources: ObjectSource[] = [];
  /** `_sub` dirs claimed by an object folder below. Whatever is left over has
   *  no sibling object folder and becomes an object in its own right, rather
   *  than being dropped for lack of a parent. */
  const claimedSubDirs = new Set<string>();

  // Dwarf session folders: extract the target name and group multiple sessions
  // of the same target (e.g. two nights on M31) into one ObjectSource.
  const dwarfGroups = new Map<string, string[]>();
  const nonDwarfDirs: fs.Dirent[] = [];

  // STARTRAILS: not itself a Dwarf session folder (isNonObjectFolder already
  // excludes it from objectDirs above, same as CALI_FRAME/DWARF_DARK), but
  // each immediate subfolder is one capture with no target of its own. Fold
  // them into the same dwarfGroups map under one fixed synthetic target —
  // this reuses the exact mechanism that already merges multiple session
  // dirs of one real target into one ObjectSource, just seeded from a
  // different directory. An unreadable STARTRAILS folder falls through to
  // being reported as an ordinary excluded folder rather than aborting the
  // scan.
  let startrailsFolded = false;
  const startrailsDir = allDirs.find(e => isStartrailsFolder(e.name));
  if (startrailsDir) {
    try {
      const startrailsPath = path.join(rootPath, startrailsDir.name);
      const captures = fs.readdirSync(startrailsPath, { withFileTypes: true }).filter(e => e.isDirectory());
      if (captures.length > 0) {
        dwarfGroups.set(STARTRAILS_TARGET_NAME, captures.map(c => path.join(startrailsPath, c.name)));
        startrailsFolded = true;
      }
    } catch (err) {
      log.warn({ err: err instanceof Error ? err.message : String(err), folder: startrailsDir.name }, '[folder-scan] STARTRAILS folder unreadable — leaving it excluded');
    }
  }

  const excludedFolders = allDirs
    .filter(e => isNonObjectFolder(e.name))
    .filter(e => !(startrailsFolded && isStartrailsFolder(e.name)))
    .map(e => relPrefix + e.name).sort();

  for (const dir of objectDirs) {
    if (isDwarfSessionFolder(dir.name)) {
      const parsedTarget = extractTargetFromSessionFolder(dir.name);
      if (!parsedTarget) {
        // The folder name matched a known Dwarf session-prefix (that's what
        // isDwarfSessionFolder checked), but the target substring after the
        // prefix didn't parse — a firmware/naming change should be visible,
        // not silently produce a garbage-named object from the raw folder
        // name. Every such folder also gets its own unique "target" (the
        // full folder name, timestamp included), so same-target sessions
        // that would normally group together each become a separate object.
        log.warn(
          { folder: dir.name },
          '[folder-scan] Dwarf session folder matched a known prefix but its target name could not be parsed; using the raw folder name',
        );
      }
      const target = parsedTarget ?? dir.name;
      const group = dwarfGroups.get(target) ?? [];
      group.push(path.join(rootPath, dir.name));
      dwarfGroups.set(target, group);
    } else {
      nonDwarfDirs.push(dir);
    }
  }

  for (const [target, dirs] of dwarfGroups) {
    sources.push({ folderName: target, sourceDirs: dirs, topLevelOnly: false });
  }

  for (const dir of nonDwarfDirs) {
    const dirPath = path.join(rootPath, dir.name);

    // The `_sub` companion belongs to this object folder however its files end
    // up grouped, so resolve it before the split/whole fork rather than inside
    // either arm: a companion only one arm knows how to claim is a companion
    // the other arm silently discards.
    //
    // Attached regardless of the importSubFrames setting: the walk knows it is
    // inside a `_sub` dir and classifyImportFile gates on that, so keeping one
    // authority for the decision beats two that can disagree, and it lets the
    // scan report what it skipped and why.
    const companion = subDirs.find(s => getObjectFromSubFolder(s.name) === dir.name);
    const companionDir = companion ? path.join(rootPath, companion.name) : null;
    if (companion) claimedSubDirs.add(companion.name);

    const plan = planObjectFolder(dir.name, readRealFileNames(dirPath));

    if (plan.kind === 'split') {
      // Split the companion along the same lines. With one target every
      // sub-frame belongs to it whatever its own name parses to (the same rule
      // the loose-file branch below applies to unnamed files); with several,
      // each sub-frame follows its own target.
      const soleTarget = plan.groups.length === 1 ? plan.groups[0].folderName : null;
      const subGroups = new Map<string, string[]>();
      for (const name of companionDir ? readRealFileNames(companionDir) : []) {
        const target = soleTarget ?? targetFromFileName(name) ?? dir.name;
        const group = subGroups.get(target) ?? [];
        group.push(name);
        subGroups.set(target, group);
      }

      for (const group of plan.groups) {
        const subNames = subGroups.get(group.folderName);
        subGroups.delete(group.folderName);
        sources.push({
          folderName: group.folderName,
          sourceDirs: subNames && companionDir ? [dirPath, companionDir] : [dirPath],
          topLevelOnly: true,
          fileNames: new Set(subNames ? [...group.fileNames, ...subNames] : group.fileNames),
        });
      }
      // Sub-frames for a target with no counterpart in the parent folder still
      // get an object rather than being dropped.
      if (companionDir) {
        for (const [target, fileNames] of subGroups) {
          sources.push({ folderName: target, sourceDirs: [companionDir], topLevelOnly: true, fileNames: new Set(fileNames) });
        }
      }
      if (plan.leftover) {
        sources.push({
          folderName: plan.leftover.folderName,
          sourceDirs: [dirPath],
          topLevelOnly: true,
          fileNames: new Set(plan.leftover.fileNames),
        });
      }
      continue;
    }

    const sourceDirs = [dirPath];
    if (companionDir) sourceDirs.push(companionDir);
    sources.push({ folderName: plan.folderName, sourceDirs, topLevelOnly: false });
  }

  // `_sub` dirs with no sibling object folder: the user pointed us at (or
  // uploaded) just the sub-frames. They are still an object.
  for (const sub of subDirs) {
    if (claimedSubDirs.has(sub.name)) continue;
    sources.push({
      folderName: getObjectFromSubFolder(sub.name),
      sourceDirs: [path.join(rootPath, sub.name)],
      topLevelOnly: false,
    });
  }

  // Loose real files directly under the root.
  // When filenames embed a target name (e.g. 2026-03-31-194930-Jupiter.jpg from
  // SeeStar planetary sessions), split into one ObjectSource per target instead
  // of lumping everything under the root folder name.
  const looseFiles = entries.filter(e => e.isFile() && isRealFile(e.name));
  if (looseFiles.length > 0) {
    const rootName = path.basename(rootPath.replace(/(?<![\\/])[\\/]+$/, '')) || 'Imported';
    const { byTarget: targetGroups, unnamed } = groupByTarget(looseFiles.map(e => e.name));
    // Beside named targets, a file can still say it is something else: a FITS header, or a designation at the start of
    // its name. Only what says nothing goes along with a sole target.
    const soleTarget = targetGroups.size === 1 ? [...targetGroups.keys()][0] : null;
    const unnamedFiles = targetGroups.size > 0 ? fileByOwnObject(rootPath, unnamed, targetGroups) : unnamed;

    if (targetGroups.size > 0) {
      // When there's exactly one target and some files have no parseable target,
      // merge unnamed files into that group rather than creating a separate object.
      // This handles Dwarf session folders where utility files (stacked.jpg,
      // stacked_thumbnail.jpg, etc.) don't encode the target name.
      if (soleTarget !== null && unnamedFiles.length > 0) {
        for (const [target, fileNames] of targetGroups) {
          const names = new Set(target === soleTarget ? [...fileNames, ...unnamedFiles] : fileNames);
          sources.push({ folderName: target, sourceDirs: [rootPath], topLevelOnly: true, fileNames: names });
        }
      } else {
        for (const [target, fileNames] of targetGroups) {
          sources.push({ folderName: target, sourceDirs: [rootPath], topLevelOnly: true, fileNames: new Set(fileNames) });
        }
        if (unnamedFiles.length > 0) {
          sources.push({ folderName: rootName, sourceDirs: [rootPath], topLevelOnly: true, fileNames: new Set(unnamedFiles) });
        }
      }
    } else {
      sources.push({ folderName: rootName, sourceDirs: [rootPath], topLevelOnly: true });
    }
  }

  for (const dir of containerDirs) {
    const childPath = path.join(rootPath, dir.name);
    let childEntries: fs.Dirent[];
    try {
      childEntries = fs.readdirSync(childPath, { withFileTypes: true });
    } catch {
      continue;
    }
    const nested = collectLevel(childPath, childEntries, `${relPrefix}${dir.name}/`, depth + 1);
    sources.push(...nested.sources);
    excludedFolders.push(...nested.excludedFolders);
  }

  return { sources, excludedFolders };
}


/** Walk an object's source dirs, gating by import settings and deriving a
 *  session date for every kept file. `timeZone` is the site's zone for FITS
 *  UTC times and mtimes (callers pass activeSiteTimeZone()). */
export async function walkObjectFiles(
  source: ObjectSource,
  settings: Record<string, unknown>,
  timeZone?: string,
): Promise<{ files: WalkedFile[]; truncated: boolean; skipped: SkipTally }> {
  const files: WalkedFile[] = [];
  const skipped: SkipTally = new Map();
  let truncated = false;
  // Reads go through fs.promises with a deadline, and the walk hands the event loop a turn every so
  // often. It used to be synchronous, so a folder of tens of thousands of files (or a stalled network
  // mount) froze every other request, including the Control page's polling and /health, for as long
  // as the walk took. The linked-folder walker (sourceWalk.ts) already works this way.
  const yielder = createYielder(100);

  /** `inSub` is sticky: once we are under a `_sub` dir everything below it is a
   *  sub-frame, so a nested layout (M 27/M 27_sub/2025-10-01/...) is gated the
   *  same as a sibling one. */
  const visit = async (baseDir: string, current: string, depth: number, inSub: boolean): Promise<void> => {
    if (truncated) return;
    let dirents: fs.Dirent[];
    try {
      dirents = await withDeadline(fs.promises.readdir(current, { withFileTypes: true }), IO_DEADLINE_MS, 'readdir');
    } catch {
      return;
    }
    for (const ent of dirents) {
      await yielder.tick();
      if (files.length >= MAX_FILES_PER_OBJECT) { truncated = true; return; }
      if (ent.name.startsWith('.')) continue;
      const abs = path.join(current, ent.name);
      if (ent.isDirectory()) {
        if (source.topLevelOnly) continue;
        if (depth === 0 && source.skipDirs?.has(ent.name)) continue;
        if (depth >= MAX_DEPTH) continue;
        // A `Thumbnail/` directory holds per-frame previews the app has no use
        // for, so it is skipped normally. Archive mode wants a complete copy, so
        // it is walked then.
        if (/^thumbnails?$/i.test(ent.name) && settings.archiveAllFiles !== true) continue;
        await visit(baseDir, abs, depth + 1, inSub || isSubFolder(ent.name));
        continue;
      }
      if (!ent.isFile()) continue;
      // fileNames is checked first so a pinned split source doesn't report the
      // *other* target's files as skipped — they aren't skipped, they belong to
      // a different object.
      if (source.fileNames && !source.fileNames.has(ent.name)) continue;
      const decision = classifyImportFile(ent.name, settings, { fromSubFolder: inSub });
      if (!decision.import) {
        // Size the rejection so the report can say how much was left behind,
        // which is what makes "turn on archiving?" an informed choice. A stat
        // on a local file is the same order of cost as the readdir above.
        let skippedBytes = 0;
        try { skippedBytes = (await withDeadline(fs.promises.stat(abs), IO_DEADLINE_MS, 'stat')).size; } catch { /* size unknown */ }
        countSkip(skipped, decision.reason, 1, skippedBytes,
          [path.relative(baseDir, abs).split(path.sep).join('/')]);
        continue;
      }
      let stat: fs.Stats;
      try {
        stat = await withDeadline(fs.promises.stat(abs), IO_DEADLINE_MS, 'stat');
      } catch {
        continue;
      }
      const relPath = path.relative(baseDir, abs).split(path.sep).join('/');
      const damage = await damageReason(ent.name, abs);
      if (damage) {
        countSkip(skipped, damage, 1, stat.size, [relPath]);
        continue;
      }
      const useMtimeFallback = settings.importMtimeFallback !== false;
      const derived = deriveFileDate(abs, relPath, stat, { useMtimeFallback, timeZone });
      files.push({ absPath: abs, relPath, name: ent.name, size: stat.size, derived, fromSubFolder: inSub });
    }
  };

  for (const dir of source.sourceDirs) {
    if (truncated) break;
    // For DWARF session folders the observation date is encoded in the folder
    // name (e.g. DWARF_RAW_TELE_Moon_..._2026-04-27-...). Using the parent as
    // baseDir makes the session folder name appear in each file's relPath, so
    // deriveFromPath can extract that date for files like stacked.jpg that have
    // no date in their own name and would otherwise fall through to mtime.
    //
    // A STARTRAILS capture folder is dated the same way. Its name carries the capture's start time
    // (STARTRAILS_DWARF_RAW_WIDE_EXP_10_GAIN_0_2026-04-05-00-22-28-967) but doesn't begin with a session
    // prefix, so without this its files fell through to their modification time, which on a copied card is
    // the day it was copied.
    const isStartrailsCapture = isStartrailsFolder(path.basename(path.dirname(dir)));
    const baseDir = isDwarfSessionFolder(path.basename(dir)) || isStartrailsCapture ? path.dirname(dir) : dir;
    await visit(baseDir, dir, 0, isSubFolder(path.basename(dir)));
  }
  return { files, truncated, skipped };
}

/** Group walked files into sessions + an unsorted bucket.
 *
 *  Buckets by observing night (see `observingNightDate`), not the raw derived
 *  calendar date, so a session that runs past local midnight (e.g. 11pm-1am)
 *  shows as one session instead of two the user would otherwise have to
 *  manually merge. `resolveTargetDate` in import.ts computes the same bucket
 *  for its default (no-override) case, so scan and commit agree. */
export function summarizeSessions(files: WalkedFile[]): {
  sessions: ScannedSession[];
  unsortedCount: number;
  unsortedBytes: number;
} {
  const map = new Map<string, { fileCount: number; bytes: number; bestSource: DateSource }>();
  let unsortedCount = 0;
  let unsortedBytes = 0;

  for (const file of files) {
    if (!file.derived.date) {
      unsortedCount++;
      unsortedBytes += file.size;
      continue;
    }
    const night = observingNightDate(file.derived.date, file.derived.time, file.name);
    const existing = map.get(night);
    if (existing) {
      existing.fileCount++;
      existing.bytes += file.size;
      if (SOURCE_RANK[file.derived.source] > SOURCE_RANK[existing.bestSource]) {
        existing.bestSource = file.derived.source;
      }
    } else {
      map.set(night, { fileCount: 1, bytes: file.size, bestSource: file.derived.source });
    }
  }

  const sessions: ScannedSession[] = Array.from(map.entries())
    .map(([date, s]) => ({
      date,
      fileCount: s.fileCount,
      bytes: s.bytes,
      source: s.bestSource,
      confidence: confidenceForSource(s.bestSource),
    }))
    .sort((a, b) => b.date.localeCompare(a.date));

  return { sessions, unsortedCount, unsortedBytes };
}

/** Best-effort catalog match for a folder name, using the same lookup the
 *  import enrichment uses (so a match here means enrichment will resolve it).
 *  Returns null when nothing matches — the UI then offers a manual search. */
export function matchCatalog(folderName: string): CatalogMatch | null {
  const identified = identifyObjectFromFolderName(folderName);
  if (!identified) return null;
  return {
    objectId: identified.objectId,
    name: identified.name,
    type: identified.type,
    constellation: identified.constellation,
    magnitude: identified.magnitude,
    aliases: getAliasesForCanonical(identified.objectId),
  };
}

/** Scan a folder and produce the import plan. Read-only. */
export async function scanImportFolder(
  rootPath: string,
  settings: Record<string, unknown>,
  telescopeKind?: TelescopeKind,
  timeZone?: string,
): Promise<ScanResult> {
  const { sources, excludedFolders, basePathDetected } = collectObjectSources(rootPath, telescopeKind);
  const objects: ScannedObject[] = [];
  const skipTotals: SkipTally = new Map();
  let truncated = false;

  // Counted per folder rather than per file: "3 folders that hold no
  // observations" tells the user more than a raw dark-frame count would, and it
  // avoids walking directories we are going to discard anyway.
  //
  // Not counted at all under archive mode: these folders are copied into the
  // library's archive rather than dropped, so reporting them as skipped would
  // say the opposite of what is about to happen. The wizard reports the archive
  // separately, off `excludedFolders`.
  if (settings.archiveAllFiles !== true) {
    countSkip(skipTotals, 'non-observation-folder', excludedFolders.length, 0, excludedFolders);
  }

  for (const source of sources) {
    const { files, truncated: t, skipped } = await walkObjectFiles(source, settings, timeZone);
    if (t) truncated = true;
    // Tallied before the empty check: an object that is *entirely* skipped is
    // exactly the case the user most needs explained.
    for (const [reason, v] of skipped) {
      countSkip(skipTotals, reason, v.count, v.bytes, v.samples);
    }
    if (files.length === 0) continue;
    // Notes and logs beside the pictures are kept with them, but alone they are not an observation of anything.
    if (settings.archiveAllFiles !== true && files.every(f => isSidecarFile(f.name))) {
      countSkip(skipTotals, 'unsupported-type', files.length, files.reduce((sum, f) => sum + f.size, 0), files.map(f => f.relPath));
      continue;
    }

    const { sessions, unsortedCount, unsortedBytes } = summarizeSessions(files);
    const bytes = files.reduce((sum, f) => sum + f.size, 0);
    objects.push({
      folderName: source.folderName,
      fileCount: files.length,
      bytes,
      sessions,
      unsortedCount,
      unsortedBytes,
      catalogMatch: matchCatalog(source.folderName),
      targetObjectId: identifyObjectFromFolderName(source.folderName)?.targetObjectId ?? null,
    });
  }

  objects.sort((a, b) => a.folderName.localeCompare(b.folderName));

  const totals = objects.reduce(
    (acc, o) => {
      acc.objects += 1;
      acc.files += o.fileCount;
      acc.sessions += o.sessions.length;
      acc.unsorted += o.unsortedCount;
      acc.bytes += o.bytes;
      return acc;
    },
    { objects: 0, files: 0, sessions: 0, unsorted: 0, bytes: 0 },
  );

  return {
    rootPath,
    objects,
    totals,
    skipped: summarizeSkips(skipTotals),
    excludedFolders,
    truncated,
    basePathDetected,
  };
}
