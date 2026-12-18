/**
 * Library import: what a telescope holds for one object, in one shape.
 *
 * Each device lays its files out differently (SeeStar flat folders and `_sub` companions, Dwarf
 * session folders, ASIAIR capture-mode trees, the documented generic session layout). This module
 * turns each of them into `ImportFile[]`, applying the device's naming and session-folder rules, so
 * `runImport` only has to filter, download and record. Split out of import.ts; behavior unchanged.
 */
import type { TelescopeProfile } from '../telescopes.js';
import { smbListDir, type SmbEntry } from '../smb.js';
import {
  isDwarfKind,
  listDwarfObjectFiles,
  buildDwarfFilePath,
  listDwarfVideoFiles,
  buildDwarfVideoFilePath,
  VIDEOS_TARGET_NAME,
  listGenericObjectFiles,
  buildGenericFilePath,
  listAsiairObjectFiles,
  buildAsiairFilePath,
  asiairLocalName,
  buildObjectFilePath,
  type WalkerConfig,
  discoverDwarfObjects,
  discoverAsiairObjects,
  discoverGenericObjects,
  extractDateFromSessionFolder,
  type GenericDiscoveredObject,
  type AsiairDiscoveredObject,
} from '../walkers/index.js';
import { isAsiairKind } from '../types/telescopeKind.js';
import { parseFilename, sessionNightFor, isSubFolder, getObjectFromSubFolder } from '../telescopeFiles.js';
import { debugLog } from '../debugLogger.js';
import { activeSiteTimeZone } from '../siteTimeZone.js';
import { mtimeNight } from './dateDerivation.js';
import { resolveImportObjectId } from './importObjectId.js';
import { log } from '../logger.js';
import { sessionFolderFor, type LibraryLayout } from './libraryLayout.js';
import { countSkip, type SkipTally } from './importFilter.js';
import { isSafeRemoteFileName, sanitizeDwarfSubPath, dwarfLocalName, dwarfFolderNightDate } from './dwarfNaming.js';
import type { loadSettings } from './objects.js';

// Per-file shape after vendor-specific discovery. `localName` is what we
// save the file as on disk; `remotePath` is what we pass to smbGetFile.
// `date` is the session date (Dwarf reads it from the session folder name;
// SeeStar reads it from the filename's timestamp).
export interface ImportFile {
  localName: string;
  /** Session directory to place this file in, for a nested object. null puts
   *  it at object level, which is what every flat object does. */
  sessionFolder: string | null;
  /** The name the device gave the file, before any rename on the way in.
   *  Recorded in libraryFiles so the original is never lost even while
   *  dwarfLocalName still rewrites the handful of names that carry no date. */
  originalName: string;
  remotePath: string;
  size?: number;
  fromSub: boolean;
  date: string | null;
}

export interface ObjectToImport {
  objectName: string;
  subFolderName: string | null;
  // Only set for Dwarf: the real session folders under Astronomy/.
  dwarfSessionFolders: string[];
  // Only set for the synthetic Star Trails object: base path
  // dwarfSessionFolders are joined against (Astronomy/STARTRAILS rather
  // than Astronomy/ directly).
  dwarfSessionBase?: string;
  // Only set for a generic ('other') object using the documented
  // Generic SMB Layout: the <YYYY-MM-DD>_<HHMM> session folders found
  // under it, each already verified to hold a non-empty lights/.
  genericSessionFolders: string[];
  // Only set for ASIAIR: where this target's files were found, since one
  // target can appear under Autorun, Plan and Live at once.
  asiairObject?: AsiairDiscoveredObject;
  // Set when this entry was expanded from a container folder (e.g. Planetary_Photo).
  // Used as the SMB path for file listing; objectName becomes the library destination.
  remoteFolderName?: string;
  // When set, only filenames in this set are imported (used with remoteFolderName).
  fileNameFilter?: Set<string>;
}

export interface ListObjectContext {
  profile: TelescopeProfile;
  obj: ObjectToImport;
  objectName: string;
  objectLayout: LibraryLayout;
  /** The run's effective settings: global settings with the telescope's own overrides on top. */
  settings: ReturnType<typeof loadSettings>;
  walker: WalkerConfig;
  /** Files left out here are counted into the run's skip tally. */
  skips: SkipTally;
}

/** `files: null` means this object is skipped; `error` says why when the person should be told. */
export type ObjectListing = { files: ImportFile[] } | { files: null; error: string | null };

export async function listObjectImportFiles(ctx: ListObjectContext): Promise<ObjectListing> {
  const { profile, obj, objectName, objectLayout, settings, walker, skips } = ctx;
  const isDwarf = isDwarfKind(profile.kind);
  // 'other' also supports the documented "Generic SMB Layout" (nested <object>/<YYYY-MM-DD>_<HHMM>/
  // lights|subframes session folders); an object with no such session folders is listed flat.
  const isGeneric = profile.kind === 'other';
  const isAsiair = isAsiairKind(profile.kind);
  const walkerBase = walker.basePath;

  let allFiles: ImportFile[] = [];
  // The synthetic Videos object has no real session folders to list (see
  // listDwarfVideoFiles) — checked once here rather than inside every
  // downstream branch that would otherwise need to re-derive it.
  const isDwarfVideosObject = isDwarf && objectName === VIDEOS_TARGET_NAME;
  if (isDwarf) {
    // One unreadable Dwarf session folder (corrupt directory entry, a
    // transient USB read error) must not abort every remaining object —
    // the SeeStar branch below already isolates per-folder listing
    // failures the same way.
    let files: Array<{ name: string; size?: number; mtime?: string }>;
    let subFiles: Array<{ name: string; size?: number; mtime?: string }>;
    try {
      ({ files, subFiles } = isDwarfVideosObject
        ? await listDwarfVideoFiles(profile, { includeThumbnails: settings.importVideos === true })
        : await listDwarfObjectFiles(
            profile,
            {
              folderName: objectName,
              subFolderName: null,
              _dwarfSessionFolders: obj.dwarfSessionFolders,
              _dwarfSessionBase: obj.dwarfSessionBase,
            },
            // Archive mode means everything, including the per-frame previews
            // the device keeps in a session sub-directory.
            { includeSubDirs: settings.archiveAllFiles === true },
          ));
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      debugLog('import:error', `Failed to list Dwarf session files for "${objectName}" — ${reason}`);
      console.error('[import] Failed to list Dwarf session files for', objectName, reason);
      return { files: null, error: `Could not read session files for "${objectName}" (${reason}).` };
    }
    const toImportFile = (e: { name: string; size?: number; mtime?: string }, fromSub: boolean): ImportFile | null => {
      // listDwarfObjectFiles tags entries as `<sessionFolder>/<basename>`, or
      // `<sessionFolder>/<subDir>/<basename>` for a file inside a session
      // sub-directory (archive mode only). The sub-directory is preserved on
      // disk so the copy mirrors the device instead of flattening it.
      const parts = e.name.split('/');
      const sessionFolder = parts.length > 1 ? parts[0] : '';
      const subPath = sanitizeDwarfSubPath(parts.slice(1, -1));
      const basename = parts[parts.length - 1];
      // The synthetic Star Trails object's capture folders carry no
      // target and may carry no parseable timestamp either (unverified
      // real layout) — fall back to the file's own mtime rather than
      // leaving the capture undated when a perfectly good date is
      // sitting right there. A *file's* mtime, not the folder's: local
      // directory listings never populate mtime for directory entries
      // (only files), so a folder-level fallback would silently never
      // fire on local/USB transports.
      const night = dwarfFolderNightDate(sessionFolder)
        ?? (e.mtime ? mtimeNight(e.mtime, activeSiteTimeZone()) : null);

      // Nested: mirror the device's own session directory and keep the file
      // name exactly as the Dwarf wrote it. dwarfLocalName is not consulted
      // at all — everything it was stamping into the name (target, session
      // timestamp, uniqueness across sessions) is now carried by the path.
      // A session folder we cannot decode is no longer a reason to refuse
      // the file either: the folder is copied verbatim, so the files land
      // intact and simply carry no date until something better turns up.
      if (objectLayout === 'nested') {
        if (!isSafeRemoteFileName(basename) || subPath === null) {
          debugLog('import:dwarf', `Skipping Dwarf file (unsafe path): ${e.name}`);
          countSkip(skips, 'unsupported-type', 1, 0, [basename]);
          return null;
        }
        const sessionDir = sessionFolderFor(sessionFolder || null, night, null);
        const dir = sessionDir && subPath ? `${sessionDir}/${subPath}` : sessionDir;
        if (!dir) {
          debugLog('import:dwarf', `Skipping Dwarf file (unusable session folder): ${e.name}`);
          countSkip(skips, 'undecodable-session-folder', 1, 0, [basename]);
          return null;
        }
        return {
          localName: basename,
          sessionFolder: dir,
          originalName: basename,
          remotePath: isDwarfVideosObject ? buildDwarfVideoFilePath(e.name) : buildDwarfFilePath(e.name, obj.dwarfSessionBase),
          size: e.size,
          fromSub,
          date: night,
        };
      }

      const named = dwarfLocalName(basename, sessionFolder);
      if (named.name === null) {
        debugLog('import:dwarf', `Skipping Dwarf file (${named.reason}): ${e.name}`);
        countSkip(skips, named.reason, 1, 0, [basename]);
        return null;
      }
      return {
        localName: named.name,
        sessionFolder: null,
        originalName: basename,
        remotePath: isDwarfVideosObject ? buildDwarfVideoFilePath(e.name) : buildDwarfFilePath(e.name, obj.dwarfSessionBase),
        size: e.size,
        fromSub,
        date: night,
      };
    };
    const isImportFile = (f: ImportFile | null): f is ImportFile => f !== null;
    // Sub-frames are dropped here rather than fed through the filter below
    // so we never pay to name thousands of files we already know we are not
    // importing. They are still counted: this listing is already in hand, so
    // reporting the exact number is free.
    // Archive mode keeps everything, so sub-frames must not be dropped here
    // before classifyImportFile is ever consulted.
    const wantSubFrames = settings.importSubFrames === true || settings.archiveAllFiles === true;
    if (!wantSubFrames) {
      countSkip(skips, 'sub-frames-disabled', subFiles.length,
        subFiles.reduce((sum, f) => sum + (f.size ?? 0), 0),
        subFiles.map(f => f.name));
    }
    allFiles = [
      ...files.map(f => toImportFile(f, false)).filter(isImportFile),
      ...(wantSubFrames ? subFiles.map(f => toImportFile(f, true)).filter(isImportFile) : []),
    ];
  } else if (isGeneric && obj.genericSessionFolders.length > 0) {
    // The documented Generic SMB Layout: one unreadable session folder
    // must not abort every remaining object, matching the isolation the
    // Dwarf and SeeStar branches already give their own per-folder reads.
    let files: SmbEntry[];
    let subFiles: SmbEntry[];
    try {
      ({ files, subFiles } = await listGenericObjectFiles(profile, {
        folderName: objectName,
        subFolderName: null,
        _genericSessionFolders: obj.genericSessionFolders,
      }));
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      debugLog('import:error', `Failed to list generic session files for "${objectName}" — ${reason}`);
      console.error('[import] Failed to list generic session files for', objectName, reason);
      return { files: null, error: `Could not read session files for "${objectName}" (${reason}).` };
    }
    const toImportFile = (e: { name: string; size?: number }, fromSub: boolean): ImportFile | null => {
      // listGenericObjectFiles tags entries as `<session>/<basename>`
      // (meta.json and any other loose file in the session folder) or
      // `<session>/lights|subframes/<basename>`.
      const parts = e.name.split('/');
      const session = parts[0];
      const basename = parts[parts.length - 1];
      if (!isSafeRemoteFileName(basename)) {
        debugLog('import:generic', `Skipping generic file (unsafe name): ${e.name}`);
        countSkip(skips, 'unsupported-type', 1, 0, [basename]);
        return null;
      }
      // Session folder is <YYYY-MM-DD>_<HHMM> by construction (discoverGenericObjects
      // only keeps folders matching that pattern), so the date is always its first 10 chars.
      const date = session.slice(0, 10);

      if (objectLayout === 'nested') {
        return {
          localName: basename,
          sessionFolder: sessionFolderFor(session, date, null),
          originalName: basename,
          remotePath: buildGenericFilePath({ folderName: objectName }, e.name),
          size: e.size,
          fromSub,
          date,
        };
      }

      // Flat layout (an existing object created before this feature, or
      // before it had any nested session): prefix the session folder onto
      // the basename so files from different sessions never collide
      // inside the one flat directory a flat object stores everything in.
      return {
        localName: `${session}_${basename}`,
        sessionFolder: null,
        originalName: basename,
        remotePath: buildGenericFilePath({ folderName: objectName }, e.name),
        size: e.size,
        fromSub,
        date,
      };
    };
    const isImportFile = (f: ImportFile | null): f is ImportFile => f !== null;
    const wantSubFrames = settings.importSubFrames === true || settings.archiveAllFiles === true;
    if (!wantSubFrames) {
      countSkip(skips, 'sub-frames-disabled', subFiles.length,
        subFiles.reduce((sum, f) => sum + (f.size ?? 0), 0),
        subFiles.map(f => f.name));
    }
    allFiles = [
      ...files.map(f => toImportFile(f, false)).filter(isImportFile),
      ...(wantSubFrames ? subFiles.map(f => toImportFile(f, true)).filter(isImportFile) : []),
    ];
  } else if (isAsiair && obj.asiairObject) {
    // ASIAIR: Autorun/Plan light frames are sub-frames, Live/ output is the
    // finished image. One unreadable source directory must not abort the
    // remaining objects, matching the isolation the branches above give
    // their own per-folder reads.
    let files: SmbEntry[];
    let subFiles: SmbEntry[];
    try {
      ({ files, subFiles } = await listAsiairObjectFiles(profile, obj.asiairObject));
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      debugLog('import:error', `Failed to list ASIAIR files for "${objectName}" — ${reason}`);
      console.error('[import] Failed to list ASIAIR files for', objectName, reason);
      return { files: null, error: `Could not read files for "${objectName}" (${reason}).` };
    }
    const toImportFile = (e: { name: string; size?: number }, fromSub: boolean): ImportFile | null => {
      // listAsiairObjectFiles tags entries with the full source directory
      // (`Autorun/Light/M42/<basename>`), which is already the remote path.
      const basename = asiairLocalName(e.name);
      if (!isSafeRemoteFileName(basename)) {
        debugLog('import:asiair', `Skipping ASIAIR file (unsafe name): ${e.name}`);
        countSkip(skips, 'unsupported-type', 1, 0, [basename]);
        return null;
      }
      const night = sessionNightFor(parseFilename(basename));
      return {
        // ASIAIR names carry the target and a full timestamp, so they are
        // unique across capture modes and nights and need no rewriting.
        // The file keeps the name the device gave it: the importer
        // catalogs files, it never renames them.
        localName: basename,
        // Like SeeStar, ASIAIR has no session directory of its own: frames
        // from many nights sit flat in one target folder. A nested object
        // gets a canonical session folder built from the frame's own
        // observing night.
        sessionFolder: objectLayout === 'nested' ? sessionFolderFor(null, night, null) : null,
        originalName: basename,
        remotePath: buildAsiairFilePath(e.name),
        size: e.size,
        fromSub,
        date: night,
      };
    };
    const isImportFile = (f: ImportFile | null): f is ImportFile => f !== null;
    const wantSubFrames = settings.importSubFrames === true || settings.archiveAllFiles === true;
    if (!wantSubFrames) {
      // Worth counting loudly here: for ASIAIR this is not a slice of the
      // run, it is almost all of it. New ASIAIR profiles are created with
      // importSubFrames on for exactly this reason (telescopes.ts), so a
      // user seeing this number has turned it off deliberately.
      countSkip(skips, 'sub-frames-disabled', subFiles.length,
        subFiles.reduce((sum, f) => sum + (f.size ?? 0), 0),
        subFiles.map(f => f.name));
    }
    allFiles = [
      ...files.map(f => toImportFile(f, false)).filter(isImportFile),
      ...(wantSubFrames ? subFiles.map(f => toImportFile(f, true)).filter(isImportFile) : []),
    ];
  } else {
    // For entries expanded from a container folder (e.g. Planetary_Photo/Jupiter),
    // the remote SMB folder differs from the local object name.
    const remoteFolderName = obj.remoteFolderName ?? objectName;
    const smbObjectPath = walkerBase ? `${walkerBase}/${remoteFolderName}` : remoteFolderName;
    debugLog('import:discover', `SeeStar: listing ${smbObjectPath} for object "${objectName}"`);
    let files: Array<{ name: string; size?: number }> = [];
    try {
      const entries = await smbListDir(smbObjectPath, profile);
      files = entries
        .filter(e => e.type === 'file')
        .filter(e => isSafeRemoteFileName(e.name))
        .filter(e => !obj.fileNameFilter || obj.fileNameFilter.has(e.name));
      debugLog('import:discover', `SeeStar: ${files.length} file(s) in ${smbObjectPath}`);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      debugLog('import:error', `Failed to list ${smbObjectPath} for "${objectName}" (${reason})`);
      return { files: null, error: `Could not list ${smbObjectPath} (${reason}).` };
    }
    let subFiles: Array<{ name: string; size?: number }> = [];
    // Unlike the Dwarf branch above, a disabled sub-frame setting is not
    // reported with a count here: the `_sub` folder is never listed, and
    // listing one per object on every run purely to report a number the
    // user's own setting explains would add an SMB round trip per object to
    // every auto-import.
    // Archive mode wants the `_sub` companion listed too, so it is not gated
    // on importSubFrames alone.
    if ((settings.importSubFrames === true || settings.archiveAllFiles === true) && obj.subFolderName) {
      const smbSubPath = walkerBase ? `${walkerBase}/${obj.subFolderName}` : obj.subFolderName;
      try {
        debugLog('import:discover', `SeeStar: listing sub-frames from ${smbSubPath}`);
        const subEntries = await smbListDir(smbSubPath, profile);
        subFiles = subEntries.filter(e => e.type === 'file' && isSafeRemoteFileName(e.name));
        debugLog('import:discover', `SeeStar: ${subFiles.length} sub-file(s) in ${smbSubPath}`);
      } catch (err) {
        log.warn({ err: err instanceof Error ? err.message : String(err), objectName, smbSubPath }, '[import] sub-frame listing failed; continuing without sub-frames for this object');
      }
    }
    const toImportFile = (e: { name: string; size?: number }, fromSub: boolean): ImportFile => ({
      localName: e.name,
      // SeeStar has no session directory of its own — files sit flat in the
      // target folder — so a nested object gets a canonical one built from
      // the file's own observing night. sessionFolderFor falls back to that
      // form whenever there is no source folder to mirror.
      sessionFolder: objectLayout === 'nested'
        ? sessionFolderFor(null, sessionNightFor(parseFilename(e.name)), null)
        : null,
      // SeeStar names already parse, so this path never renames — original
      // and local are the same string by construction.
      originalName: e.name,
      remotePath: buildObjectFilePath(
        walker,
        { folderName: remoteFolderName, subFolderName: obj.subFolderName },
        e.name,
        fromSub,
      ),
      size: e.size,
      fromSub,
      date: sessionNightFor(parseFilename(e.name)),
    });
    allFiles = [
      ...files.map(f => toImportFile(f, false)),
      ...subFiles.map(f => toImportFile(f, true)),
    ];
  }

  return { files: allFiles };
}

// ─── Sub-frames of one night ────────────────────────────────────────────────

/**
 * Wording of the two "nothing to sync for this night" answers, next to the predicate that reads them.
 * "Sync all sub-frames" tells these apart from a real failure by their text, so the text and the
 * check live in one place and a test pins that they agree. (A typed outcome on the wire would be
 * better; it needs a field every client ignores safely, which is a separate change.)
 */
const NO_SUBFRAME_FOLDER_PHRASE = 'has no sub-frame folder for';
const NO_DWARF_SESSION_PHRASE = 'has no Dwarf session folder';

export function noSubFrameFolderError(deviceName: string, objectId: string): string {
  return `${deviceName} ${NO_SUBFRAME_FOLDER_PHRASE} "${objectId}". The telescope only keeps sub-frames for sessions where you enabled that option.`;
}
export function noDwarfSessionFoldersError(deviceName: string, objectId: string): string {
  return `${deviceName} ${NO_DWARF_SESSION_PHRASE}s for "${objectId}". Capture the object on the telescope first, then sync.`;
}
export function noDwarfSessionFolderForDateError(deviceName: string, objectId: string, date: string): string {
  return `${deviceName} ${NO_DWARF_SESSION_PHRASE} for "${objectId}" on ${date}. Confirm the date matches one of the captured sessions.`;
}

/** True when a sub-frame sync's error only means this night has no sub-frames on the telescope. */
export function isNoSubFramesForNight(message: string): boolean {
  return message.includes(NO_SUBFRAME_FOLDER_PHRASE) || message.includes(NO_DWARF_SESSION_PHRASE);
}

export interface SubFrameCandidate {
  remotePath: string;
  localName: string;
  originalName: string;
  size?: number;
  /** Session directory inside the object folder, for a nested object.
   *  null puts the file at object level, matching a flat object. */
  sessionFolder: string | null;
}

export interface SubFrameListContext {
  profile: TelescopeProfile;
  targetObjectId: string;
  targetDate: string;
  objectLayout: LibraryLayout;
  walkerBase: string;
  /** Loads a device listing once per sweep (see cachedListing in import.ts). */
  cached: <T>(key: string, load: () => Promise<T>) => Promise<T>;
}

export type SubFrameListing = { candidates: SubFrameCandidate[] } | { candidates: null; error: string };

/** The raw sub-frames the telescope holds for one object and night. */
export async function listSubFrameCandidates(ctx: SubFrameListContext): Promise<SubFrameListing> {
  const { profile, targetObjectId, targetDate, objectLayout, walkerBase, cached } = ctx;
  const isDwarf = isDwarfKind(profile.kind);
  const isGeneric = profile.kind === 'other';
  const isAsiair = isAsiairKind(profile.kind);
  let candidates: SubFrameCandidate[] = [];

  // Generic SMB Layout: tried first (for kind 'other' only) so a matching
  // nested session takes priority, but a source with no matching nested
  // session — including the pre-existing "any SMB share" flat layout,
  // which has no session folders at all — falls through to the flat
  // SeeStar-style `_sub` lookup below instead of erroring here.
  let genericMatch: { obj: GenericDiscoveredObject; sessions: string[] } | null = null;
  if (isGeneric) {
    debugLog('subframe-sync:discover', `Generic: scanning for sub-frames of "${targetObjectId}" on ${targetDate}`);
    const discovered = await cached(`generic:${profile.id}`, () => discoverGenericObjects(profile));
    const obj = discovered.find(o => resolveImportObjectId(o.folderName) === targetObjectId);
    // Session folders are <YYYY-MM-DD>_<HHMM> by construction, so the date
    // is always the first 10 characters — same rule runImport applies.
    const sessions = (obj?._genericSessionFolders ?? []).filter(s => s.slice(0, 10) === targetDate);
    if (obj && sessions.length > 0) {
      genericMatch = { obj, sessions };
    } else {
      debugLog('subframe-sync:discover', `Generic: no session folder found for "${targetObjectId}" on ${targetDate} — falling back to flat layout`);
    }
  }

  if (isAsiair) {
    // ASIAIR has no _sub companion folder and no session folders: the light
    // frames under Autorun|Plan/Light/<Target> are the sub-frames, and the
    // night comes from each filename's own timestamp.
    debugLog('subframe-sync:discover', `ASIAIR: scanning for sub-frames of "${targetObjectId}" on ${targetDate}`);
    const discovered = await cached(`asiair:${profile.id}`, () => discoverAsiairObjects(profile));
    // Resolve aliases the same way the branches below do: the device's folder
    // name is a raw target string that may differ from the canonical id once
    // catalog aliasing is applied.
    const obj = discovered.find(o => resolveImportObjectId(o.folderName) === targetObjectId);
    if (!obj) {
      debugLog('subframe-sync:discover', `ASIAIR: no target folder found for "${targetObjectId}"`);
      return { candidates: null, error: `${profile.name} has no ASIAIR frames for "${targetObjectId}". Capture the object first, then sync.` };
    }
    const { subFiles } = await cached(`asiair-files:${profile.id}:${obj.folderName}`, () => listAsiairObjectFiles(profile, obj));
    debugLog('subframe-sync:discover', `ASIAIR: ${subFiles.length} frame(s) found for "${targetObjectId}"`);
    candidates = subFiles
      .filter(e => /\.f(?:it|its|ts)$/i.test(e.name))
      .map((e): SubFrameCandidate | null => {
        const basename = asiairLocalName(e.name);
        if (!isSafeRemoteFileName(basename)) return null;
        const night = sessionNightFor(parseFilename(basename));
        if (night !== targetDate) return null;
        return {
          remotePath: buildAsiairFilePath(e.name),
          // Names are unique across capture modes and nights on their own, so
          // nothing is prefixed here even for a flat object. Mirrors
          // runImport's ASIAIR branch, which does not rename either.
          localName: basename,
          originalName: basename,
          size: e.size,
          sessionFolder: objectLayout === 'nested' ? sessionFolderFor(null, night, null) : null,
        };
      })
      .filter((c): c is SubFrameCandidate => c !== null);
    debugLog('subframe-sync:discover', `ASIAIR: ${candidates.length} sub-frame candidate(s) matching date ${targetDate}`);
  } else if (isDwarf) {
    // Dwarf has no _sub companion folder. Subframes are the numbered files
    // (001-..., 002-...) sitting next to the rolling stack inside each
    // session folder. Match session folders by target name and by the
    // session date encoded in the folder name.
    debugLog('subframe-sync:discover', `Dwarf: scanning for sub-frames of "${targetObjectId}" on ${targetDate}`);
    const discovered = await cached(`dwarf:${profile.id}`, () => discoverDwarfObjects(profile));
    // Resolve aliases the same way runImport does (import.ts's toImport
    // filter): the device's own folder name is a raw target string (e.g.
    // "C 5"), which may differ from the canonical id this sync was asked
    // for (e.g. "IC342") once catalog aliasing is applied. Without this,
    // sub-frame sync for any object whose canonical id differs from its
    // device folder name silently found no match and synced nothing.
    const obj = discovered.find(o => resolveImportObjectId(o.folderName) === targetObjectId);
    if (!obj) {
      debugLog('subframe-sync:discover', `Dwarf: no session folder found for "${targetObjectId}"`);
      return { candidates: null, error: noDwarfSessionFoldersError(profile.name, targetObjectId) };
    }
    // Audit 1.44: include folders whose own encoded date matches targetDate
    // PLUS any folder containing files whose own timestamp matches
    // targetDate. Multi-night sessions that span UTC midnight live inside a
    // folder named for night N-1 but emit files timestamped N — filtering by
    // folder name alone misses them. We do a broader scan and then re-filter
    // each candidate file by its own parsed date.
    const allFolders = obj._dwarfSessionFolders ?? [];
    debugLog('subframe-sync:discover', `Dwarf: ${allFolders.length} total session folder(s) for "${targetObjectId}", filtering for date ±1 day of ${targetDate}`);
    // Heuristic: keep folders dated targetDate, plus folders dated targetDate
    // minus or plus one day (sessions spanning UTC midnight). Falling back
    // to "all folders for this object" would scale badly on heavy users.
    const targetMs = Date.parse(targetDate + 'T00:00:00Z');
    const folderCandidates = allFolders.filter(name => {
      const fd = extractDateFromSessionFolder(name);
      if (!fd) return false;
      if (fd === targetDate) return true;
      const folderMs = Date.parse(fd + 'T00:00:00Z');
      if (Number.isNaN(folderMs) || Number.isNaN(targetMs)) return false;
      const dayDiff = Math.abs(folderMs - targetMs) / 86_400_000;
      return dayDiff <= 1;
    });
    debugLog('subframe-sync:discover', `Dwarf: ${folderCandidates.length} candidate folder(s) matching date range: ${folderCandidates.join(', ')}`);
    if (folderCandidates.length === 0) {
      return { candidates: null, error: noDwarfSessionFolderForDateError(profile.name, targetObjectId, targetDate) };
    }
    const { subFiles } = await listDwarfObjectFiles(profile, {
      folderName: obj.folderName,
      subFolderName: null,
      _dwarfSessionFolders: folderCandidates,
      _dwarfSessionBase: obj._dwarfSessionBase,
    });
    debugLog('subframe-sync:discover', `Dwarf: ${subFiles.length} sub-file(s) found across candidate folders`);
    const mapped: Array<SubFrameCandidate | null> = subFiles
      .filter(e => /\.f(?:it|its|ts)$/i.test(e.name))
      .map(e => {
        // Tagged as `<sessionFolder>/<basename>`, or
        // `<sessionFolder>/<panel>/<basename>` for a mosaic panel.
        const parts = e.name.split('/');
        const sessionFolder = parts[0] ?? '';
        const subPath = sanitizeDwarfSubPath(parts.slice(1, -1));
        const basename = parts[parts.length - 1];

        if (objectLayout === 'nested') {
          // Mirror runImport's nested-Dwarf branch (import.ts, toImportFile
          // above): keep the device's own basename and mirror its session
          // folder instead of renaming through dwarfLocalName, which is a
          // flat-layout naming scheme. Using the renamed form here would
          // save a second, differently-named copy of the same frame at the
          // object root instead of inside the session folder the rest of
          // this object's files already live in.
          if (!isSafeRemoteFileName(basename) || subPath === null) return null;
          // No per-file date re-derivation here, matching runImport's own
          // nested-Dwarf branch: the renamed, parse-friendly name that
          // would let sessionNightFor look at the file's own embedded time
          // only exists on the flat-layout path below.
          const night = dwarfFolderNightDate(sessionFolder);
          if (night !== targetDate) return null;
          const sessionDir = sessionFolderFor(sessionFolder || null, night, null);
          const dir = sessionDir && subPath ? `${sessionDir}/${subPath}` : sessionDir;
          if (!dir) return null;
          return {
            remotePath: buildDwarfFilePath(e.name, obj._dwarfSessionBase),
            localName: basename,
            originalName: basename,
            size: e.size,
            sessionFolder: dir,
          };
        }

        // After dwarfLocalName, the file parses cleanly. Filter by the file's
        // own embedded date rolled to its observing night, not the folder's
        // raw date, so cross-midnight captures are assigned to the night
        // they were actually exposed.
        const named = dwarfLocalName(basename, sessionFolder);
        // No skip tally here: this path syncs one session's raw frames on
        // explicit request, so anything it cannot name is reported through the
        // sync modal's own error/empty state rather than a run-wide summary.
        if (named.name === null) return null;
        const night = sessionNightFor(parseFilename(named.name));
        if (night !== targetDate) return null;
        return {
          remotePath: buildDwarfFilePath(e.name, obj._dwarfSessionBase),
          localName: named.name,
          originalName: basename,
          size: e.size,
          sessionFolder: null,
        };
      });
    candidates = mapped.filter((c): c is SubFrameCandidate => c !== null);
    debugLog('subframe-sync:discover', `Dwarf: ${candidates.length} sub-frame candidate(s) after date filtering`);
  } else if (genericMatch) {
    const { obj, sessions } = genericMatch;
    const { subFiles } = await listGenericObjectFiles(profile, {
      folderName: obj.folderName,
      subFolderName: null,
      _genericSessionFolders: sessions,
    });
    debugLog('subframe-sync:discover', `Generic: ${subFiles.length} sub-file(s) found for ${targetDate}`);
    candidates = subFiles
      .map((e): SubFrameCandidate | null => {
        const parts = e.name.split('/');
        const session = parts[0];
        const basename = parts[parts.length - 1];
        if (!isSafeRemoteFileName(basename)) return null;
        // Flat layout: prefix the session so files from different sessions
        // never collide in the one flat directory, matching runImport's
        // own generic-flat naming.
        return {
          remotePath: buildGenericFilePath(obj, e.name),
          localName: objectLayout === 'nested' ? basename : `${session}_${basename}`,
          originalName: basename,
          size: e.size,
          sessionFolder: objectLayout === 'nested' ? sessionFolderFor(session, session.slice(0, 10), null) : null,
        };
      })
      .filter((c): c is SubFrameCandidate => c !== null);
    debugLog('subframe-sync:discover', `Generic: ${candidates.length} sub-frame candidate(s) after filtering`);
  } else {
    debugLog('subframe-sync:discover', `SeeStar: listing ${walkerBase} for sub-frame folders`);
    const entries = await cached(`dir:${profile.id}:${walkerBase}`, () => smbListDir(walkerBase, profile));
    const subFolders = entries.filter(e => e.type === 'dir' && isSubFolder(e.name));
    debugLog('subframe-sync:discover', `SeeStar: ${subFolders.length} sub-folder(s) found`);
    // Resolve aliases the same way the Dwarf/Generic branches above (and
    // runImport's toImport filter) do: the device's `_sub` folder is named
    // for the raw target string (e.g. "C 30"), which may differ from the
    // canonical id this sync was asked for (e.g. "NGC7331") once catalog
    // aliasing is applied. Without resolveCanonicalId here, sub-frame sync
    // for any alias-folded object silently found no match and synced nothing.
    // A reclassify redirect (see designationRedirects.ts) applies too: the
    // device's folder still carries the old, wrong designation, so a plain
    // resolveCanonicalId would never match the object it was reclassified
    // into.
    // A mosaic sent from Nebulis has one `_sub` folder per panel, so every match is read.
    const matching = subFolders.filter(s => resolveImportObjectId(getObjectFromSubFolder(s.name)) === targetObjectId);
    if (matching.length === 0) {
      debugLog('subframe-sync:discover', `SeeStar: no sub-frame folder for "${targetObjectId}"`);
      return { candidates: null, error: noSubFrameFolderError(profile.name, targetObjectId) };
    }
    for (const subFolder of matching) {
      const smbSubPath = walkerBase ? `${walkerBase}/${subFolder.name}` : subFolder.name;
      debugLog('subframe-sync:discover', `SeeStar: listing sub-frames from ${smbSubPath}`);
      const subEntries = await cached(`dir:${profile.id}:${smbSubPath}`, () => smbListDir(smbSubPath, profile));
      const rawSubFiles = subEntries.filter(e => e.type === 'file' && isSafeRemoteFileName(e.name));
      debugLog('subframe-sync:discover', `SeeStar: ${rawSubFiles.length} file(s) in ${subFolder.name}`);
      candidates.push(...rawSubFiles
        .filter(e => /\.f(?:it|its|ts)$/i.test(e.name) && sessionNightFor(parseFilename(e.name)) === targetDate)
        .map(e => ({
          remotePath: `${smbSubPath}/${e.name}`,
          localName: e.name,
          originalName: e.name,
          size: e.size,
          // SeeStar has no session directory of its own — mirrors runImport's
          // SeeStar branch, which synthesizes one from the file's own
          // observing night for a nested object.
          sessionFolder: objectLayout === 'nested'
            ? sessionFolderFor(null, sessionNightFor(parseFilename(e.name)), null)
            : null,
        })));
    }
    debugLog('subframe-sync:discover', `SeeStar: ${candidates.length} sub-frame candidate(s) matching date ${targetDate}`);
  }

  return { candidates };
}
