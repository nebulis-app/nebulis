/**
 * Library import: deciding what to do with one object, before touching anything.
 *
 * `planObjectImport` takes what the telescope lists for an object and what the library already
 * knows, and returns the files worth considering, the files left out and why, and one of three
 * actions. It reads no disk, no database and no clock, so every rule here is testable with plain
 * data and no telescope. `runImport` applies the plan: it tallies the skips, then either moves on
 * (nothing to do) or downloads.
 */
import { classifyImportFile, type ImportSkipReason } from './importFilter.js';
import type { ImportFile } from './importListing.js';

/** What the library holds for a copied file, by its path relative to the library root. */
export interface RecordedFile {
  bytes: number;
  /** The file was seen missing by a library index pass. */
  missing: boolean;
}

export interface ObjectPlanInput {
  /** What the telescope lists for the object. */
  files: readonly ImportFile[];
  /** Settings for deciding which files to take (the run's, with any per-object override applied). */
  settings: Record<string, unknown>;
  /** Nights the user deleted: never fetched again. */
  tombstonedDates: ReadonlySet<string>;
  /** {@link deletedFileKey} of every file a deleted night held. */
  tombstonedFiles?: ReadonlySet<string>;
  /** A per-night sync asks for one date only; every other file is out by the user's request. */
  targetDate?: string;
  /** The library already has this object. */
  hasPriorImport: boolean;
  /** Nights the library already has for the object. */
  priorSessionDates: ReadonlySet<string>;
  /** The folder the object's files live in (its basename), or null when it has no usable one. */
  localFolder: string | null;
  /** The object's recorded files by relPath. Read only when the plan needs it. */
  recordedFiles: () => ReadonlyMap<string, RecordedFile>;
}

/** A file the plan leaves out for a reason worth telling the person. */
export interface PlannedSkip {
  reason: ImportSkipReason;
  size: number;
  /** Name to show as an example, when there is one. */
  name: string | null;
}

export type ObjectAction =
  /** Nothing importable and the library has no such object: do not create an empty one. */
  | 'skip-empty'
  /** Every file is already recorded at the listed size and its night is known: do nothing. */
  | 'up-to-date'
  /** Something may be new: download what is missing. */
  | 'transfer';

export interface ObjectPlan {
  /** Files that survive the filters. */
  files: ImportFile[];
  /** Left out and worth reporting. A date mismatch is not here: see `targetDate`. */
  skips: PlannedSkip[];
  /** How many each filter removed, for the debug log. */
  removed: { byType: number; byTombstone: number; byDate: number };
  action: ObjectAction;
}

/** Name and size together: a DWARF reuses names such as `stacked.jpg` every night. */
export function deletedFileKey(fileName: string, bytes: number): string {
  return `${fileName}|${bytes}`;
}

/** The recorded path of a file about to be copied: `<folder>/<session>/<name>`, or `<folder>/<name>`. */
export function recordedPathFor(folder: string, file: Pick<ImportFile, 'sessionFolder' | 'localName'>): string {
  return `${folder}/${file.sessionFolder ? `${file.sessionFolder}/` : ''}${file.localName}`;
}

export function planObjectImport(input: ObjectPlanInput): ObjectPlan {
  const skips: PlannedSkip[] = [];
  const removed = { byType: 0, byTombstone: 0, byDate: 0 };

  const files = input.files.filter(f => {
    // `fromSubFolder` makes the directory the authority over the filename, matching the folder-import
    // wizard: a JPG preview the firmware dropped into a `_sub` folder must not ride in under the JPG setting.
    const decision = classifyImportFile(f.localName, input.settings, { fromSubFolder: f.fromSub });
    if (!decision.import) {
      removed.byType++;
      skips.push({ reason: decision.reason, size: f.size ?? 0, name: f.originalName ?? f.localName });
      return false;
    }
    // Never re-import tombstoned sessions (strict policy).
    if ((f.date && input.tombstonedDates.has(f.date))
      || (f.size !== undefined && input.tombstonedFiles?.has(deletedFileKey(f.localName, f.size)))) {
      removed.byTombstone++;
      skips.push({ reason: 'deleted-session', size: 0, name: null });
      return false;
    }
    // Deliberately not reported: a per-session sync asks for exactly one date, so every other file is
    // out by the user's own request. Counting it would report the whole telescope as "left behind"
    // on every single-session sync.
    if (input.targetDate && f.date !== input.targetDate) {
      removed.byDate++;
      return false;
    }
    return true;
  });

  // SeeStar sometimes creates an object folder before any frames are captured, or leaves a husk after
  // a failed session. Without a prior import there is nothing to attach to: do not create an empty
  // object, or the gallery fills with placeholders that have no sessions.
  if (files.length === 0 && !input.hasPriorImport) return { files, skips, removed, action: 'skip-empty' };

  return { files, skips, removed, action: isUpToDate(input, files) ? 'up-to-date' : 'transfer' };
}

/**
 * Everything listed is already recorded at the size the telescope reports and its night is already
 * known. The full path would still list the local folder, upsert every file row and the object,
 * re-insert every session and rewrite the manifest, only to conclude nothing changed. On a scheduled
 * tick that is most objects, every hour. Anything doubtful (no size, no row, a size that differs, a
 * row flagged missing, an unknown night, no usable folder) takes the full path.
 */
function isUpToDate(input: ObjectPlanInput, files: readonly ImportFile[]): boolean {
  if (!input.hasPriorImport || files.length === 0 || input.localFolder === null) return false;
  const recorded = input.recordedFiles();
  const folder = input.localFolder;
  return files.every(f => {
    if (!f.size || f.size <= 0) return false;
    if (f.date && !input.priorSessionDates.has(f.date)) return false;
    const row = recorded.get(recordedPathFor(folder, f));
    return row !== undefined && !row.missing && row.bytes === f.size;
  });
}
