/**
 * The single source of truth for turning a directory of captures into library
 * objects: which folders are containers rather than objects, which target a
 * filename names, and how a folder's files divide into objects.
 *
 * This exists because the rules were previously reimplemented per import path.
 * `folderScan.ts` and `import.ts` each kept their own copy of the container
 * list and their own target-grouping loop, then drifted: the scanner grew a
 * "split a flat folder by target" rule the SMB path never got, and that rule
 * quietly dropped `_sub` companions and nested session folders. Rules that must
 * agree belong in one place, so keep new ones here rather than at a call site.
 *
 * Everything here is pure: callers do their own I/O (local fs, SMB) and hand in
 * plain names. That is what lets one set of rules serve both.
 */
import { parseFilename } from '../telescopeFiles.js';
import { isCalibrationFolderName } from './calibrationFolders.js';
import { kindFromModel, type TelescopeKind } from '../types/telescopeKind.js';

/** Folders that are purely containers: SeeStar dumps all planetary images here
 *  regardless of which planet was imaged. They must never appear as library
 *  objects — always expand into individual per-planet objects. */
const CONTAINER_FOLDERS = new Set(['planetary_photo', 'planetary_photos', 'planetary_video', 'planetary_videos']);

export function isContainerFolder(name: string): boolean {
  return CONTAINER_FOLDERS.has(name.toLowerCase());
}

/**
 * Strip a trailing SeeStar capture-mode suffix from an object folder name.
 *
 *   "Lunar_video" -> "Lunar"    "Jupiter_Photo" -> "Jupiter"
 *
 * SeeStar writes a separate `<target>_video` (and, on older firmware,
 * `<target>_Photo`) folder for the same target depending on capture mode. Those
 * are one object to the user, so discovery collapses them the same way it maps
 * `Lunar` -> `Moon` or `M 31` -> `M31`. This renames the folder-to-object
 * mapping only; the files inside keep their names and land flat in the object
 * folder like every other SeeStar capture. `normalizeCatalogId` already strips
 * the same `photo|video` tokens for catalog lookup, so this only aligns the
 * discovery step with a rule the rest of the pipeline already applies.
 */
export function stripCaptureModeSuffix(folderName: string): string {
  return folderName.replace(/_(photo|video)$/i, '');
}

/**
 * Folders that sit alongside the observation folders on a Dwarf volume (and so
 * in any replicated copy of one) but are not observations of a target.
 *
 * Without this, pointing the folder-import wizard at a replicated Dwarf tree
 * created library objects literally named "CALI_FRAME" and "RESTACKED" — and in
 * the calibration case imported dark and flat frames as though they were light
 * frames of an object by that name. `isObjectFolder` accepts any directory that
 * is not dot-prefixed, `Samples`, or a `_sub` companion, so the exclusion has to
 * be explicit.
 *
 *   CALI_FRAME    Dwarf 3 / Dwarf Mini calibration frames
 *   DWARF_DARK    Dwarf II dark library
 *   RESTACKED     MegaStack output, one subfolder per stack version
 *   STARTRAILS    star-trail composites, one output per capture run
 *   Normal_Photos / Panoramas / Burst / Videos
 *                 daytime and terrestrial capture modes
 *   Dark / Flat / Bias / Darks / Flats / FlatDark / ...
 *                 calibration frames, no target of their own — see
 *                 calibrationFolders.ts for the full recognized name list
 *                 (singular, plural, and the flat-dark variants it adds)
 *   Preview / Snapshot / log
 *                 ASIAIR working output and device logs
 *
 * These are excluded from *object discovery* only, and the scan reports them so
 * the user is told rather than left to notice a shorter list. Calibration frames
 * and restacks are real data that deserve a home; they do not have one yet, and
 * inventing an object per folder was worse than leaving them out.
 */
const NON_OBJECT_FOLDERS = new Set([
  'restacked',
  'startrails',
  'normal_photos',
  'panoramas',
  'burst',
  'videos',
  // ASIAIR. `live` is deliberately absent: Live/<Target> holds real stacked
  // output and is discovered as an object like any other target folder.
  'preview',
  'snapshot',
  'log',
]);

/**
 * A user's hand-organized library commonly numbers its folders for a fixed
 * viewing order ("1. Seestar S50", "01 - Caldwell Objects", "3) Messier").
 * Stripped before any exact-name folder classification below, so the ordering
 * doesn't have to be enumerated alongside every name it might prefix. Object
 * folders never need this: `identifyObjectFromFolderName` already matches a
 * designation embedded anywhere in a longer name (see its own docs), so
 * "1. M 1 - Crab Nebula" resolves to M1 without stripping anything.
 */
export function stripOrderingPrefix(name: string): string {
  return name.replace(/^\s*\(?\d+[.)-]\s*/, '').trim();
}

/**
 * Device-model folder names, for a hand-organized tree that groups captures by
 * which telescope took them (e.g. "MyWorks/1. Seestar S50/1. Caldwell Objects/...").
 * These name a telescope, never an object, and the linked-library attribution
 * engine (treeAttribution.ts) climbs straight through them while noting the
 * telescope kind to stamp on the files beneath. `kindFromModel`
 * (telescopeKind.ts) is the canonical model-string -> kind mapping used for a
 * telescope profile's own `model` field; this reuses the same literal strings
 * case-insensitively, since a user's folder name may differ only in case
 * ("Seestar S50" vs the canonical "SeeStar S50"). Keep this list in sync with
 * `kindFromModel`'s switch if a new device model is ever added there.
 */
const DEVICE_MODEL_NAMES = [
  'SeeStar S50', 'SeeStar S50 Pro', 'SeeStar S30', 'SeeStar S30 Pro',
  'Dwarf 3', 'Dwarf II', 'Dwarf Mini', 'ASIAIR',
];
const DEVICE_MODEL_LOOKUP = new Map(DEVICE_MODEL_NAMES.map(n => [n.toLowerCase(), n]));

/** The canonical model string a folder name (after stripping an ordering
 *  prefix) names, or null when it names no known device model. */
export function deviceModelFromFolderName(name: string): string | null {
  return DEVICE_MODEL_LOOKUP.get(stripOrderingPrefix(name).toLowerCase()) ?? null;
}

export function isDeviceModelFolder(name: string): boolean {
  return deviceModelFromFolderName(name) !== null;
}

/** The telescope kind a device-model folder name implies, or null when the
 *  name doesn't identify a device model at all. Distinct from `kindFromModel`
 *  returning `'other'`: that means "a model string, but not one we recognize";
 *  this means "not a device-model folder in the first place". */
export function telescopeKindFromFolderName(name: string): TelescopeKind | null {
  const model = deviceModelFromFolderName(name);
  return model ? kindFromModel(model) : null;
}

/** Calibration folder names (cali_frame, dwarf_dark, dark/darks, flat/flats,
 *  bias/biases, flatdark and its variants, ...) live in calibrationFolders.ts
 *  rather than in NON_OBJECT_FOLDERS directly, since that module also owns
 *  their per-frame-type classification and filename metadata parse. Both are
 *  "this folder holds no observations" in the end, so isNonObjectFolder
 *  remains the one function every caller checks. */
export function isNonObjectFolder(name: string): boolean {
  return NON_OBJECT_FOLDERS.has(name.toLowerCase()) || isCalibrationFolderName(name);
}

/** The target a filename names, or null when it encodes none. parseFilename
 *  falls back to the whole filename when nothing matches, which is not a
 *  target; the `_thn` suffix is stripped so a thumbnail groups with the image
 *  it belongs to. */
export function targetFromFileName(name: string): string | null {
  // The planet camera also writes `Video_Stacked_<target>_<stamp>`, `<stamp>-<target>-RAW` and a `.avi.txt` beside it.
  const planet = name.match(/^Video_Stacked_(.+?)_\d{8}-\d{6}/i)
    ?? name.match(/^\d{4}-\d{2}-\d{2}-\d{6}-([A-Za-z]+?)(?:-RAW)?(?:_thn)?(?:\.avi)?\.[a-z0-9]+$/i);
  if (planet) return planet[1];
  const parsed = parseFilename(name);
  if (!parsed.target || parsed.target === name) return null;
  return parsed.target.replace(/_thn$/i, '');
}

export interface TargetGrouping {
  /** Target name to the files naming it, for files that name one. */
  byTarget: Map<string, string[]>;
  /** Files whose names encode no target. */
  unnamed: string[];
}

export function groupByTarget(fileNames: readonly string[]): TargetGrouping {
  const byTarget = new Map<string, string[]>();
  const unnamed: string[] = [];
  for (const name of fileNames) {
    const target = targetFromFileName(name);
    if (target === null) {
      unnamed.push(name);
      continue;
    }
    const group = byTarget.get(target) ?? [];
    group.push(name);
    byTarget.set(target, group);
  }
  return { byTarget, unnamed };
}

/** What a folder's top-level files say the folder actually contains. */
export type FolderPlan =
  /** One object holding everything in the folder. `folderName` may differ from
   *  the directory name when every file agrees on a different target. */
  | { kind: 'whole'; folderName: string }
  /** Several objects, each pinned to its own subset of the top-level files. */
  | {
      kind: 'split';
      groups: Array<{ folderName: string; fileNames: string[] }>;
      /** Files naming no target. Null when there are none, or when the folder is
       *  a container (where they are meaningless and get dropped). */
      leftover: { folderName: string; fileNames: string[] } | null;
    };

/**
 * Decide what objects a folder's top-level files represent.
 *
 * Only a folder holding genuinely different targets splits. A folder whose
 * files all name one target does not: it needs at most a *rename*, and stays
 * whole so its nested session folders and `_sub` companion come along. Splitting
 * such a folder is what dropped them before.
 *
 * Used by the folder-import wizard, where the user can point at any folder. The
 * SMB path deliberately does NOT apply this: a telescope already names each
 * folder for its target, so re-deriving names there would risk renaming objects
 * already in the library, and peeking inside every folder would cost a round
 * trip each. It uses `isContainerFolder` + `groupByTarget` directly instead.
 */
export function planObjectFolder(
  dirName: string,
  topLevelFileNames: readonly string[],
): FolderPlan {
  if (topLevelFileNames.length === 0) return { kind: 'whole', folderName: dirName };

  const isContainer = isContainerFolder(dirName);
  const { byTarget, unnamed } = groupByTarget(topLevelFileNames);

  if (isContainer || byTarget.size > 1) {
    return {
      kind: 'split',
      groups: Array.from(byTarget, ([folderName, fileNames]) => ({ folderName, fileNames })),
      // Unnamed files in a container are ignored (they name no planet, so there
      // is nothing to attribute them to); in a mixed folder they fall back to
      // the folder's own name so nothing is silently lost.
      leftover: !isContainer && unnamed.length > 0
        ? { folderName: dirName, fileNames: unnamed }
        : null,
    };
  }

  // Every file agrees on one target, so the whole folder is that object. This is
  // what lets a folder called "session1" full of M 27 frames land on M 27.
  if (byTarget.size === 1 && unnamed.length === 0) {
    return { kind: 'whole', folderName: [...byTarget.keys()][0] };
  }
  return { kind: 'whole', folderName: dirName };
}
