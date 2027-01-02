import type { AstroObject, Session, ProcessedImage, ProcessedImagePublication, ProjectArchive, ProjectArchiveContents, ProcessingStatus, GalleryCrop, SessionFile } from '../../types';
export type { ProcessedImage, ProjectArchive, ProjectArchiveContents, ProcessingStatus };
import { fetchJSON, authHeaders, BASE, ApiRequestError, errorMessage } from './client';
import type { ConnectionType as TransportKind } from './telescopes';
import { currentThemeId } from '../catalogImage';
import { libText } from '../libText';

// FITS header inspection
type FitsValue = string | number | boolean;
interface FitsHeaderData {
  cards: Array<{ key: string; value: FitsValue; comment: string; raw: string }>;
  values: Record<string, FitsValue>;
  categorized: Record<string, Array<{ key: string; value: FitsValue; comment: string }>>;
}


/** Mirrors ImportSkipReason in server/lib/library/importFilter.ts — kept as an
 *  explicit union (not `string`) so a reason renamed or added server-side is a
 *  compile error here instead of a silently-unhandled string. There's no
 *  shared module across the server/client boundary yet, so this list must be
 *  updated by hand alongside the server's. */
export type ImportSkipReason =
  | 'not-a-real-file'
  | 'processing-artifact'
  | 'failed-frame'
  | 'non-observation-folder'
  | 'undecodable-session-folder'
  | 'deleted-session'
  | 'date-dropped'
  | 'sub-frames-disabled'
  | 'sub-folder-preview'
  | 'thumbnails-disabled'
  | 'jpg-disabled'
  | 'fits-disabled'
  | 'videos-disabled'
  | 'damaged-fits'
  | 'damaged-image'
  | 'unsupported-type';

/** One reason files were left out of an import, and how many. `label` is
 *  server-authored and reads as "<count> <label>". Produced identically by the
 *  folder-import scan, the folder-import commit, and the telescope import, so
 *  one renderer covers all three. */
export interface ImportSkip {
  reason: ImportSkipReason;
  label: string;
  count: number;
  /** Total size of the group. Always present on the wire (parseSkipped
   *  normalizes it), but optional here so a hand-built ImportSkip in a test
   *  doesn't need to fill in a field it isn't testing. */
  bytes?: number;
  /** Up to 200 of the skipped filenames, so the UI can list which files a
   *  reason covers. Always present on the wire (parseSkipped normalizes it to
   *  `[]`); optional here for the same reason as `bytes` above. Absent
   *  semantically only for `deleted-session` (which routes to the restore
   *  view instead). `count > samples.length` means the list was truncated. */
  samples?: string[];
}

export interface FailedFile {
  /** Path as it appears in the source. */
  name: string;
  reason: string;
  /** Set for the common causes; the UI words these itself. */
  code?: 'permission' | 'missing' | 'diskFull' | 'readError';
}

export interface ImportStatus {
  running: boolean;
  /** Unique id for the active run. Pass to cancelImport(runId) to cancel
   *  exactly this run instead of whatever import happens to be active. */
  runId: string | null;
  currentObject: string | null;
  /** Telescope driving the current import. Null for folder imports and
   *  drag-and-drop uploads — those have no telescope context. */
  telescopeId: string | null;
  /** Display name for the telescope (e.g. "Dwarf II"). Null when
   *  telescopeId is null. */
  telescopeName: string | null;
  /** Which transport this run is using. Null when there's no telescope context
   *  (folder import or upload). */
  transportKind: TransportKind | null;
  objectsTotal: number;
  objectsDone: number;
  filesTotal: number;
  filesDone: number;
  currentObjectFilesTotal: number;
  currentObjectFilesDone: number;
  bytesTotal: number;
  bytesDone: number;
  /** Files that were already present locally, so nothing was transferred.
   *  Rendered as "already synced" — not the same thing as `skipped`. */
  skippedFiles: number;
  /** Files the run tried to copy and could not. `filesDone` includes them. */
  filesErrored?: number;
  /** The first of those, by name. */
  failedFiles?: FailedFile[];
  /** Files a folder import added to the library. */
  filesImported?: number;
  /** Files the run found but will not import, grouped by why. Empty when
   *  nothing was left behind. */
  skipped: ImportSkip[];
  lastRun: string | null;
  error: string | null;
  /** Set with `error` when a USB drive was refused and no telescope owns it. */
  driveMismatch?: { profileId: string; transportId: string; path: string } | null;
  /** True when `error` describes a user-requested cancellation rather than a
   *  genuine failure — a canceled run is expected, not something that needs
   *  a "something went wrong" treatment. */
  cancelled: boolean;
  /** The same value as `cancelled`, under its American spelling. */
  canceled: boolean;
  startedAt: string | null;
  warmingThumbnails: { done: number; total: number } | null;
  /** Files this run copied into the library's archive folder, and where it is
   *  on disk. Only set by a folder import with archive mode on. */
  archivedFiles?: number;
  archivePath?: string | null;
  /** Same idea, for RESTACKED files that never matched a library object —
   *  a separate count/path since these land in the shared RESTACKED/ folder
   *  at the library root, not the telescope-scoped archive above. */
  restackArchivedFiles?: number;
  restackArchivePath?: string | null;
}

export const getLibraryObjects = () => fetchJSON<AstroObject[]>('/library/objects');

/** The product tour's demo object. Planted when the tour starts so the tour
 *  has something real to walk through on an install with an empty library,
 *  and removed when it ends — it is a stage prop, never left behind. Both are
 *  no-ops when the library already holds real objects. */
export interface TourDemoState {
  /** The demo library object was planted / removed. */
  object: boolean;
  /** Coordinates were filled in on the observing site / handed back. */
  location: boolean;
}
export const plantTourSampleObject = () =>
  fetchJSON<TourDemoState>('/library/sample-object', { method: 'POST' });
export const purgeTourSampleObject = () =>
  fetchJSON<TourDemoState>('/library/sample-object', { method: 'DELETE' });

/** One non-observation folder archive mode kept but did not model. */
export interface ArchivedFolder {
  name: string;
  fileCount: number;
  bytes: number;
  /** Absolute path on the server, so it can be opened in a stacking app. */
  path: string;
}
/** Omit telescopeId for the shared unscoped bucket (a folder-import run with
 *  no telescope assigned, or pre-scoping data — see archiveFolders.ts). */
export const getLibraryArchive = (telescopeId?: string) =>
  fetchJSON<{ path: string; folders: ArchivedFolder[] }>(
    telescopeId ? `/library/archive?telescopeId=${encodeURIComponent(telescopeId)}` : '/library/archive',
  );

/** Mirrors server/lib/library/calibrationFolders.ts's CalibrationFrameType,
 *  plus 'mixed' for Dwarf's blended CALI_FRAME folder. */
export type CalibrationFrameType = 'bias' | 'dark' | 'flat' | 'flatDark' | 'mixed';

/** Metadata parsed from a calibration frame's own filename, when it matched
 *  the recognized ASIAIR/NINA-style or Dwarf-style pattern — see
 *  calibrationFolders.ts. */
export interface CalibrationFrameInfo {
  exposureSec?: number;
  binning?: number;
  gain?: number;
  filterLabel?: string;
  sensorTempC?: number;
  /** ASIAIR's "Camera Angle" field (degrees of sensor/field rotation), not a
   *  temperature — see server/lib/library/calibrationFolders.ts. */
  cameraAngleDeg?: number;
  capturedAt?: string;
  /** ASIAIR-only frame sequence number. */
  sequence?: number;
  /** Dwarf 3 only: which optical path (`cam_0`/`cam_1`) this master came from. */
  camera?: string;
  /** Dwarf-only: how many raw frames its firmware combined into this master. */
  stackCount?: number;
}

export interface CalibrationFile {
  name: string;
  size: number;
  modifiedAt: string;
  /** Absolute path on the server — see server/lib/library/calibrationScan.ts. */
  path: string;
  info: CalibrationFrameInfo | null;
}

export interface CalibrationSubfolder {
  name: string;
  fileCount: number;
  bytes: number;
  modifiedAt: string | null;
  files: CalibrationFile[];
}

/** A bundle of frames sharing the same exposure/binning/gain/TEC temperature
 *  — the grouping that actually matters for matching calibration frames in
 *  Siril/PixInsight, regardless of which subfolder they physically sit in.
 *  `null` in any field means the filename didn't encode it. */
export interface CalibrationSettingsGroup {
  key: string;
  exposureSec: number | null;
  binning: number | null;
  gain: number | null;
  /** Dwarf 3 only: `cam_0`/`cam_1`. `null` for every non-Dwarf bundle. */
  camera: string | null;
  /** This bundle's real bias/dark/flat/flat-dark type — only ever set within
   *  a `mixed` (Dwarf CALI_FRAME) group, where it disambiguates a group whose
   *  own `type` is the generic `'mixed'`. `null` when the group isn't
   *  `mixed` (use the group's own `type` instead) or a `mixed` group's files
   *  didn't parse cleanly enough to resolve one. */
  frameType: CalibrationFrameType | null;
  sensorTempC: number | null;
  /** Flats only: the camera angle on a rotator they were shot at. Flats at different angles are different
   *  bundles. Absent on older servers, null without an angle. */
  cameraAngleDeg?: number | null;
  fileCount: number;
  bytes: number;
  modifiedAt: string | null;
  files: CalibrationFile[];
  /** Latest capture timestamp among this bundle's files. */
  capturedAt: string | null;
  /** True once older than Settings → Telescopes → "Dark/bias validity" — bias/
   *  dark bundles only (resolved per-bundle for a `mixed` group), always
   *  false for flat/flat-dark. */
  isExpired: boolean;
  /** Where this bundle is attached — flat/flat-dark bundles only. Absent
   *  (not just empty) for bias/dark/mixed groups, which can't be attached at
   *  all — see calibrationAttachments.ts. */
  attachments?: CalibrationAttachmentSummary[];
}

/** Flats (and their matching flat-darks) correct for the optical train's
 *  state at capture time, so — unlike bias/darks, which stay valid across
 *  sessions on a cooled camera — a flat set really only applies to the
 *  session(s) it was shot for. This points one bundle at the object (and,
 *  optionally, one specific session date) it belongs to. Mirrors
 *  server/lib/library/calibrationAttachments.ts's CalibrationAttachmentSummary. */
export interface CalibrationAttachmentSummary {
  id: string;
  objectId: string;
  objectName: string;
  /** '' means "applies to every session of this object with no more
   *  specific attachment of its own". */
  date: string;
  calibrationType: 'flat' | 'flatDark';
  scope: string | null;
  folderName: string;
  settingsKey: string;
  createdAt: string;
}

export interface CalibrationGroup {
  type: CalibrationFrameType;
  typeLabel: string;
  folderName: string;
  /** A telescope id, null for the shared bucket, or `@src/<sourceId>` for a linked folder. */
  scope: string | null;
  scopeLabel: string;
  /** Read in place from a linked folder: it can be browsed, downloaded and used for stacking, but not deleted here. */
  linked: boolean;
  fileCount: number;
  bytes: number;
  modifiedAt: string | null;
  subfolders: CalibrationSubfolder[];
  settingsGroups: CalibrationSettingsGroup[];
}

/** The Calibration Library: every bias/dark/flat/flat-dark folder currently
 *  archived, grouped by telescope scope and frame type. See
 *  server/lib/library/calibrationScan.ts. */
export const getCalibrationLibrary = () =>
  fetchJSON<{ groups: CalibrationGroup[] }>('/library/calibrations');

export type CalibrationNeedKind = 'dark' | 'flat' | 'flatCalibration';

export interface CalibrationNeedNight {
  objectId: string;
  objectName: string | null;
  night: string;
  frames: number;
}

/** A calibration set to shoot, and the nights waiting for it (server/lib/library/calibrationNeeds.ts). */
export interface CalibrationNeed {
  kind: CalibrationNeedKind;
  camera: string | null;
  telescope: string | null;
  focalLengthMm: number | null;
  binning: number | null;
  exposureSec: number | null;
  gain: number | null;
  offset: number | null;
  sensorTempC: number | null;
  filter: string | null;
  cameraAngleDeg: number | null;
  nights: CalibrationNeedNight[];
  frames: number;
  nearest?: NearestCalibrationSet;
}

export interface CalibrationNeeds {
  since: string;
  days: number;
  nights: number;
  needs: CalibrationNeed[];
  warnings: (CalibrationNeedNight & { codes: StackingIssueCode[] })[];
}

/** What the calibration library is missing for the nights of the last `days`. */
export const getCalibrationNeeds = (days: number) =>
  fetchJSON<CalibrationNeeds>(`/library/calibrations/needs?days=${days}`);

/** Mints a short-lived signed URL for one calibration bundle's ZIP — same
 *  two-step flow `requestObjectDownloadUrl` uses (a plain `<a download>`
 *  click can't send an Authorization header): call this first, then point a
 *  synthetic `<a>` at `url` and click it. */
export const requestCalibrationBundleUrl = (scope: string | null, folderName: string, key: string) =>
  fetchJSON<{ url: string; filename: string; expiresInMs: number }>(
    '/library/calibrations/download/link',
    { method: 'POST', body: JSON.stringify({ scope, folderName, key }) },
  );

/** Attach (or reattach — replaces whatever previously occupied this exact
 *  object/date/type slot) a flat or flat-dark bundle to an object, optionally
 *  scoped to one specific session date. Rejected server-side (400
 *  NOT_ATTACHABLE) for a bias/dark/mixed bundle. */
export const attachCalibrationBundle = (input: {
  scope: string | null;
  folderName: string;
  key: string;
  objectId: string;
  date?: string;
}) =>
  fetchJSON<{ attachment: CalibrationAttachmentSummary }>(
    '/library/calibrations/attach',
    { method: 'POST', body: JSON.stringify(input) },
  );

export const detachCalibrationBundle = (attachmentId: string) =>
  fetchJSON<{ detached: boolean }>(
    `/library/calibrations/attach/${encodeURIComponent(attachmentId)}`,
    { method: 'DELETE' },
  );

/** Permanently deletes one bundle's files from the archive, whatever its type — irreversible. A flat or flat-dark
 *  bundle's attachments to objects go with it (`detached`). Rejected server-side for a linked folder's frames. */
export const deleteCalibrationBundle = (scope: string | null, folderName: string, key: string) =>
  fetchJSON<{ deleted: number; failed: number; detached: number }>(
    '/library/calibrations/bundle',
    { method: 'DELETE', body: JSON.stringify({ scope, folderName, key }) },
  );

export interface LibraryObjectFilter {
  id: string;
  label: string;
  matchTypes: string[];
  matchMode?: 'exact' | 'contains';
}
export const getLibraryObjectFilters = () =>
  fetchJSON<LibraryObjectFilter[]>('/library/object-filters');
/** Trigger a manual import.
 *  - `triggerImport()` → all auto-import-enabled telescopes, sequentially.
 *  - `triggerImport({ telescopeId })` → that telescope only.
 *  - `triggerImport({ objectId, telescopeId })` → that object on that telescope.
 *  Pass a bare string for backwards compatibility (treated as `objectId`). */
export const triggerImport = (
  opts?: string | { objectId?: string; telescopeId?: string; all?: boolean },
) => {
  const normalized = typeof opts === 'string' ? { objectId: opts } : opts ?? {};
  const query = normalized.all ? '?all=1' : '';
  const body: Record<string, string> = {};
  if (normalized.objectId) body.objectId = normalized.objectId;
  if (normalized.telescopeId) body.telescopeId = normalized.telescopeId;
  return fetchJSON<{ started: boolean; objectId: string | null; telescopeId: string | null; all: boolean }>(
    `/library/import${query}`,
    { method: 'POST', body: JSON.stringify(body) },
  );
};
export const getImportStatus = () => fetchJSON<ImportStatus>('/library/import/status');

/** Format a transport kind for user-facing copy. Used in import progress
 *  strings and history rows so a Seestar reached via USB reads as "via USB"
 *  rather than "local" or "smb".
 *
 *  Both network protocols read as "Wi-Fi". We never say "SMB" to a user, so
 *  saying "FTP" only for Dwarf owners leaked one vendor's wire protocol while
 *  hiding the other's. The distinction a Dwarf owner actually needs (was this
 *  run over the air or over the cable?) survives intact as Wi-Fi vs USB. */
export function formatTransport(kind: TransportKind | null | undefined): string {
  if (kind === 'local') return 'USB';
  if (kind === 'ftp' || kind === 'smb') return 'Wi-Fi';
  return '';
}

/** Build the "from <name> via <transport>" suffix used in progress messages. */
export function formatTransportSuffix(
  telescopeName: string | null | undefined,
  transportKind: TransportKind | null | undefined,
): string {
  const parts: string[] = [];
  if (telescopeName) parts.push(`from ${telescopeName}`);
  const label = formatTransport(transportKind);
  if (label) parts.push(`via ${label}`);
  return parts.length > 0 ? ` ${parts.join(' ')}` : '';
}
/** Cancel the active import. Pass `runId` (from a prior getImportStatus()
 *  call) to cancel only if that specific run is still active — a caller
 *  that doesn't own the currently-running import must not kill it. Omit to
 *  cancel whatever is running (the main library import cancel button). */
export const cancelImport = (runId?: string) => fetchJSON<{ cancelled: boolean }>('/library/import/cancel', {
  method: 'POST',
  body: JSON.stringify(runId ? { runId } : {}),
});

/** A catalog object touched by one sync run: at least one new file landed in
 *  it, with a flag for whether the run created the object outright. */
export interface TouchedObject {
  objectId: string;
  name: string;
  isNew: boolean;
}

/** An observation night (object + date) touched by one sync run. */
export interface TouchedSession {
  objectId: string;
  objectName: string;
  date: string;
  isNew: boolean;
}

export interface ImportHistoryEntry {
  id: number;
  startedAt: string;
  finishedAt: string;
  objectsTotal: number;
  filesTotal: number;
  newFiles: number;
  bytesTotal: number;
  bytesNew: number;
  error: string | null;
  /** True when `error` describes a user-requested cancellation rather than a
   *  genuine failure. False (including rows recorded before this existed)
   *  otherwise. */
  cancelled: boolean;
  /** The same value as `cancelled`, under its American spelling. */
  canceled: boolean;
  files: string[] | null;
  /** Telescope that ran this import (null for folder/upload imports, and for
   *  sub-frame syncs written before the telescope was recorded on them). */
  telescopeId: string | null;
  /** Name snapshotted at run time — survives later profile renames. */
  telescopeName: string | null;
  /** Transport used for this run. */
  transportKind: TransportKind | null;
  /** What the run left behind and why. Null on rows recorded before this was
   *  tracked, and on runs that skipped nothing. */
  skipped: ImportSkip[] | null;
  /** Objects that got new files this run. Null on rows recorded before this
   *  was tracked, and on runs that added no files. */
  objectsTouched: TouchedObject[] | null;
  /** Observation nights that got new files this run. Same null rule as
   *  objectsTouched. */
  sessionsTouched: TouchedSession[] | null;
  /** Which import path wrote the row. Null on rows written before it was recorded. */
  source?: 'telescope' | 'subframe' | 'folder' | null;
  /** Files the run could not copy, and the first of them by name. */
  filesErrored?: number;
  failedFiles?: FailedFile[] | null;
}
export const getImportHistory = (limit = 10, offset = 0) =>
  fetchJSON<{ entries: ImportHistoryEntry[]; total: number }>(`/library/import/history?limit=${limit}&offset=${offset}`);

export const getLibrarySessions = (objectId: string, opts?: { includeVariants?: boolean }) =>
  fetchJSON<Session[]>(
    `/library/objects/${encodeURIComponent(objectId)}/sessions${opts?.includeVariants ? '?includeVariants=true' : ''}`
  );

export const getLibraryFitsHeaders = (path: string) =>
  fetchJSON<FitsHeaderData>(`/library/headers?path=${encodeURIComponent(path)}`);
/** `deleteLinked` is the caller saying the user knows a file from a linked folder is
 *  their own original and wants it removed from disk. The server refuses without it. */
export const deleteLibraryFile = (path: string, opts?: { deleteLinked?: boolean }) =>
  fetchJSON<{ deleted: boolean }>(
    `/library/file?path=${encodeURIComponent(path)}${opts?.deleteLinked ? '&deleteLinked=1' : ''}`,
    { method: 'DELETE' },
  );
/** `deleteLinkedFiles` also deletes the object's originals from any linked folder.
 *  Without it the object leaves Nebulis and those files stay where they are. */
export const deleteLibraryObject = (objectId: string, opts?: { deleteLinkedFiles?: boolean }) =>
  fetchJSON<{ deleted: boolean; objectId: string }>(
    `/library/objects/${encodeURIComponent(objectId)}${opts?.deleteLinkedFiles ? '?deleteLinkedFiles=1' : ''}`,
    { method: 'DELETE' }
  );
export const deleteLibrarySession = (objectId: string, date: string, opts?: { deleteLinkedFiles?: boolean }) =>
  fetchJSON<{ deleted: boolean; objectId: string; date: string }>(
    `/library/objects/${encodeURIComponent(objectId)}/sessions/${encodeURIComponent(date)}${opts?.deleteLinkedFiles ? '?deleteLinkedFiles=1' : ''}`,
    { method: 'DELETE' }
  );
export interface LinkedFilesSummary { files: number; bytes: number; folders: string[] }
export const getLinkedFilesSummary = (objectId: string, date?: string) =>
  fetchJSON<LinkedFilesSummary>(
    `/library/objects/${encodeURIComponent(objectId)}/linked-files${date ? `?date=${encodeURIComponent(date)}` : ''}`,
  );

/** A deleted object still shown in the trash, awaiting restore or a permanent
 *  cleanup. Local files are already gone; restoring only re-enables sync. */
export interface DeletedObject {
  objectId: string;
  folderName: string;
  objectName: string | null;
  deletedAt: string | null;
}
export const getDeletedObjects = () => fetchJSON<DeletedObject[]>('/library/objects/deleted');
export const restoreLibraryObject = (objectId: string) =>
  fetchJSON<{ restored: boolean; objectId: string }>(
    `/library/objects/${encodeURIComponent(objectId)}/restore`,
    { method: 'POST' },
  );

export interface DeletedSession {
  objectId: string;
  folderName: string;
  objectName: string | null;
  date: string;
  deletedAt: string | null;
}
export const getDeletedSessions = () => fetchJSON<DeletedSession[]>('/library/objects/deleted-sessions');
export const restoreLibrarySession = (objectId: string, date: string) =>
  fetchJSON<{ restored: boolean; objectId: string; date: string }>(
    `/library/objects/${encodeURIComponent(objectId)}/sessions/${encodeURIComponent(date)}/restore`,
    { method: 'POST' },
  );
export const deleteSessionSubFrames = (objectId: string, date: string) =>
  fetchJSON<{ deleted: number; objectId: string; date: string }>(
    `/library/objects/${encodeURIComponent(objectId)}/sessions/${encodeURIComponent(date)}/subframes`,
    { method: 'DELETE' }
  );

export const moveObservation = (objectId: string, date: string, toObjectId: string) =>
  fetchJSON<{ moved: number; fromObjectId: string; toObjectId: string; date: string }>(
    `/library/objects/${encodeURIComponent(objectId)}/sessions/${encodeURIComponent(date)}/move`,
    { method: 'POST', body: JSON.stringify({ toObjectId }) }
  );

export async function createManualObservation(params: {
  objectName: string;
  date: string;
  notes?: string;
  image?: File | null;
  telescopeId?: string;
  /** Set by the page of an object in the library: the server refuses the save if it has since been deleted. */
  existingObjectId?: string;
}): Promise<{ objectId: string; date: string }> {
  const formData = new FormData();
  formData.append('objectName', params.objectName);
  formData.append('date', params.date);
  if (params.notes) formData.append('notes', params.notes);
  if (params.image) formData.append('image', params.image, params.image.name);
  if (params.telescopeId) formData.append('telescopeId', params.telescopeId);
  if (params.existingObjectId) formData.append('existingObjectId', params.existingObjectId);

  const res = await fetch(`${BASE}/library/manual-observations`, { method: 'POST', headers: authHeaders(), body: formData });
  // errorMessage translates the server's error code; readUploadResult would show its English text.
  if (!res.ok) throw new Error(errorMessage(await res.json().catch(() => ({})), res.statusText));
  return parseObjectDateResult(await readUploadResult(res), 'Manual observation');
}

export const toggleFavorite = (objectId: string, isFavorite: boolean) =>
  fetchJSON<{ objectId: string; isFavorite: boolean }>(
    `/library/objects/${encodeURIComponent(objectId)}/favorite`,
    { method: isFavorite ? 'POST' : 'DELETE' }
  );

export const syncSessionSubFrames = (objectId: string, date: string, options?: { force?: boolean }) =>
  fetchJSON<{ started: boolean; objectId: string; date: string }>(
    `/library/objects/${encodeURIComponent(objectId)}/sessions/${encodeURIComponent(date)}/sync-subframes`,
    { method: 'POST', ...(options?.force ? { body: JSON.stringify({ force: true }) } : {}) }
  );

/** Sync raw sub-frames for every session of the object in one pass. */
export const syncObjectSubFrames = (objectId: string, options?: { force?: boolean }) =>
  fetchJSON<{ started: boolean; objectId: string }>(
    `/library/objects/${encodeURIComponent(objectId)}/sync-subframes`,
    { method: 'POST', ...(options?.force ? { body: JSON.stringify({ force: true }) } : {}) }
  );

/** Reclassify an object to a different catalog identity. Renames it if the
 *  target has no library object yet, or merges into it if one already does. */
export const reclassifyObject = (objectId: string, targetCatalogId: string, remember: boolean) =>
  fetchJSON<{ mode: 'rename' | 'merge'; objectId: string }>(
    `/library/objects/${encodeURIComponent(objectId)}/reclassify`,
    { method: 'POST', body: JSON.stringify({ targetCatalogId, remember }) }
  );

// ─── Folder-import wizard (scan → review → commit) ───────────────────────────
// Mirrors the server types in server/lib/library/folderScan.ts.

interface ImportCatalogMatch {
  objectId: string;
  name: string;
  type: string;
  constellation: string | null;
  magnitude: number | null;
  /** Other catalog designations for the same object ("C1" for NGC188). */
  aliases: string[];
}

interface ImportScannedSession {
  date: string;
  fileCount: number;
  bytes: number;
  source: 'fits' | 'filename' | 'folder' | 'mtime' | 'none';
  confidence: 'high' | 'medium' | 'low' | 'none';
}

interface ImportScannedObject {
  folderName: string;
  fileCount: number;
  bytes: number;
  sessions: ImportScannedSession[];
  unsortedCount: number;
  unsortedBytes: number;
  catalogMatch: ImportCatalogMatch | null;
  /** Default id to store the object under; keeps an imaging variant such as `M16_Ha`. Optional for older servers. */
  targetObjectId?: string | null;
}

export interface ImportScanResult {
  rootPath: string;
  objects: ImportScannedObject[];
  totals: { objects: number; files: number; sessions: number; unsorted: number; bytes: number };
  /** Files found but not importable, grouped by why, largest group first. */
  skipped: ImportSkip[];
  /** Top-level folders left out because they hold no observations, by name, so
   *  the skip notice can say which ones instead of only how many. */
  excludedFolders: string[];
  truncated: boolean;
  /** Set when the scan detected the given root was a device volume root and
   *  descended into the telescope's vendor base path (e.g. "Astronomy") to
   *  find objects, so the UI can tell the user why. */
  basePathDetected: string | null;
}

interface ImportCommitObject {
  folderName: string;
  skip?: boolean;
  targetObjectId: string;
  targetFolderName: string;
  /** derived session date (or "unknown") → final date, or null to drop. */
  sessionMap: Record<string, string | null>;
}

export interface ImportCommitPlan {
  rootPath: string;
  objects: ImportCommitObject[];
  /** Override the telescope profile's importSubFrames setting for this run. */
  importSubFrames?: boolean;
  /** Override the importFits app setting for this run. */
  importFits?: boolean;
  /** Keep files Nebulis has no use for, so the imported folder is a complete
   *  copy. Does not override the per-type choices above. */
  archiveAllFiles?: boolean;
  /** Telescope to tag every session created by this import with, or null to
   *  leave sessions untagged. */
  telescopeId?: string | null;
  /** Optical configuration of that telescope (e.g. the reducer); absent or
   *  null = detect it from the FITS focal length. */
  opticalConfigId?: string | null;
}

/** Phase 1: scan a server-readable folder and return the import plan.
 *  `telescopeId`, when passed, lets the scan recognize a device volume root
 *  and descend into that telescope's vendor base path automatically —
 *  otherwise identical to today's "Not sure / mixed sources" behavior. */
export const scanImportFolder = (
  rootPath: string,
  importSubFrames?: boolean,
  importFits?: boolean,
  archiveAllFiles?: boolean,
  telescopeId?: string | null,
) =>
  fetchJSON<ImportScanResult>('/library/import/scan', {
    method: 'POST',
    body: JSON.stringify({ rootPath, importSubFrames, importFits, archiveAllFiles, telescopeId }),
  });

/** Phase 2: commit a reviewed plan. Runs in the background; watch progress via
 *  getImportStatus(). */
export const commitFolderImport = (plan: ImportCommitPlan) =>
  fetchJSON<{ started: boolean; objects: number }>('/library/import/commit', {
    method: 'POST',
    body: JSON.stringify(plan),
  });

/**
 * Converts an unknown value to a `Record<string, unknown>` without a cast,
 * using `Object.fromEntries(Object.entries(...))` to bridge the `object`
 * type to an index-signature record. Returns `null` for non-objects so
 * callers can handle invalid input explicitly.
 */
function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object') return null;
  return Object.fromEntries(Object.entries(value));
}

/** Mirrors the `body?.error?.message || body?.error || fallback` chain the
 *  multipart upload helpers below used inline: the server's error envelope
 *  message, else a bare string `error`, else the HTTP status text. (Unlike
 *  `errorMessage` in client.ts this does not translate server codes; these
 *  call sites never did.) */
function uploadErrorText(body: unknown, fallback: string): string {
  return errorMessage(body, fallback);
}

/** Shared tail of the raw-`fetch` multipart uploads (fetchJSON can't be used:
 *  it forces a JSON content type). Throws the server's error text on a
 *  non-2xx, otherwise returns the unwrapped `{ ok, data }` payload — still
 *  `unknown`, for the caller's parser to validate. */
async function readUploadResult(res: Response): Promise<unknown> {
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => ({}));
    throw new Error(uploadErrorText(body, res.statusText));
  }
  const body: unknown = await res.json();
  return asRecord(body)?.data ?? body;
}

function requireRecord(value: unknown, what: string): Record<string, unknown> {
  const v = asRecord(value);
  if (!v) throw new Error(`${what} response is not an object`);
  return v;
}

function requireString(v: Record<string, unknown>, key: string, what: string): string {
  const x = v[key];
  if (typeof x !== 'string') throw new Error(`${what} response missing string \`${key}\``);
  return x;
}

function parseObjectDateResult(value: unknown, what: string): { objectId: string; date: string } {
  const v = requireRecord(value, what);
  return { objectId: requireString(v, 'objectId', what), date: requireString(v, 'date', what) };
}

/**
 * Validates the shape returned by the processed-images upload endpoint.
 */
function parseProcessedImage(value: unknown): ProcessedImage {
  const v = asRecord(value);
  if (!v) throw new Error('Processed image response is not an object');
  const reqStr = (key: string): string => {
    const x = v[key];
    if (typeof x !== 'string') {
      throw new Error(`Processed image response missing string \`${key}\``);
    }
    return x;
  };
  const { size } = v;
  if (typeof size !== 'number') {
    throw new Error('Processed image response missing number `size`');
  }
  return {
    id: reqStr('id'),
    objectId: reqStr('objectId'),
    date: typeof v.date === 'string' ? v.date : null,
    filename: reqStr('filename'),
    originalName: reqStr('originalName'),
    title: reqStr('title'),
    notes: reqStr('notes'),
    size,
    mimeType: reqStr('mimeType'),
    uploadedAt: reqStr('uploadedAt'),
    url: reqStr('url'),
    path: reqStr('path'),
    thumbUrl: typeof v.thumbUrl === 'string' ? v.thumbUrl : null,
    previewUrl: typeof v.previewUrl === 'string' ? v.previewUrl : null,
    runId: typeof v.runId === 'string' ? v.runId : null,
    runDates: Array.isArray(v.runDates) ? v.runDates.filter((d): d is string => typeof d === 'string') : null,
    source: v.source === 'dwarf-restack' || v.source === 'nebulis-stack' ? v.source : 'user',
  };
}

/** Fire-and-forget breadcrumb into the server's debug log (no-op there unless
 *  debug logging is active). Used to record the browser side of a folder upload
 *  so a client-side stall is visible in the same log the user sends us. Never
 *  throws and never blocks the upload. `keepalive` lets a final breadcrumb flush
 *  even if the tab is navigating away. */
export function reportImportDebug(message: string): void {
  try {
    void fetch(`${BASE}/library/import/debug-event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ message }),
      keepalive: true,
    }).catch(() => { /* best-effort */ });
  } catch { /* best-effort */ }
}

export interface ImportSpaceCheck {
  ok: boolean;
  /** Directory whose volume was measured (the upload staging area). */
  path: string;
  freeBytes: number;
  requiredBytes: number;
  /** Explanation to show the user. Null when `ok`. */
  message: string | null;
}

/** Ask whether the server has room to stage an upload of `bytes` before
 *  sending any of it. */
export const preflightImportSpace = (bytes: number) =>
  fetchJSON<ImportSpaceCheck>('/library/import/preflight', {
    method: 'POST',
    body: JSON.stringify({ bytes }),
  });

/** Drop a single staged upload session. Best-effort: used when the import
 *  dialog is dismissed mid-upload, where a failure just means the sweeper
 *  reclaims the space later instead. */
export function discardImportTempSession(tmpId: string): void {
  void fetchJSON(`/library/import/temp/${encodeURIComponent(tmpId)}`, { method: 'DELETE' })
    .catch(() => { /* best-effort */ });
}

/** Upload a folder's files to a server temp dir, returning the temp path for
 *  use with /import/scan and /import/commit. relativePaths should have the
 *  top-level folder name already stripped (client responsibility).
 *
 *  Large directories are split into 500 MB batches to avoid socket timeouts on
 *  single massive requests. Each batch after the first reuses the same server
 *  temp dir via the returned tmpId.
 *
 *  When `debug` is true, per-batch breadcrumbs are posted to the server debug
 *  log so a browser-side stall (the upload spinning forever) is diagnosable.
 *
 *  `signal`, if given, is checked before starting each batch and wired to
 *  abort the in-flight XHR — cancellation is cooperative between batches plus
 *  immediate mid-batch, not preemptive. Without this, a caller that dismisses
 *  the upload UI mid-upload has no way to actually stop the batch loop: it
 *  keeps POSTing into the void, and its eventual resolution can still fire
 *  `onProgress`/resolve into a caller that thinks it moved on.
 *
 *  `onTmpId` fires as soon as the server names the staging session, which is
 *  after the first batch rather than at the end. A caller that cancels partway
 *  needs that id to tell the server to drop what was already staged: without
 *  it, an abandoned upload holds its bytes until the sweeper runs.
 *
 *  `folderName` is the chosen folder's name when `relativePaths` leave it off. The server
 *  stages the files under it, so the scan knows what the folder was called. */
export async function uploadFolderTemp(
  files: File[],
  relativePaths: string[],
  onProgress?: (sent: number, total: number) => void,
  debug = false,
  signal?: AbortSignal,
  onTmpId?: (tmpId: string) => void,
  folderName?: string,
): Promise<{ tmpPath: string; tmpId: string | null; fileCount: number }> {
  // Split into batches: max 500 MB or 100 files per request.
  const BATCH_BYTES = 500 * 1024 * 1024;
  const BATCH_FILES = 100;
  const batches: Array<{ files: File[]; paths: string[] }> = [];
  let cur: { files: File[]; paths: string[] } = { files: [], paths: [] };
  let curBytes = 0;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    if (cur.files.length >= BATCH_FILES || (cur.files.length > 0 && curBytes + f.size > BATCH_BYTES)) {
      batches.push(cur);
      cur = { files: [], paths: [] };
      curBytes = 0;
    }
    cur.files.push(f);
    cur.paths.push(relativePaths[i] || f.name);
    curBytes += f.size;
  }
  if (cur.files.length > 0) batches.push(cur);

  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
  let bytesSent = 0;
  let tmpPath = '';
  let tmpId: string | null = null;
  let totalFileCount = 0;

  if (debug) {
    const mb = (b: number) => (b / 1024 / 1024).toFixed(1);
    reportImportDebug(
      `[browser] upload starting: ${files.length} files, ${mb(totalBytes)} MB, ` +
      `${batches.length} batches. UA: ${navigator.userAgent}`,
    );
  }

  for (let bi = 0; bi < batches.length; bi++) {
    if (signal?.aborted) {
      throw new DOMException('Upload canceled', 'AbortError');
    }

    const batch = batches[bi];
    const batchBytes = batch.files.reduce((sum, f) => sum + f.size, 0);
    let batchSent = 0;
    const batchStartedAt = Date.now();
    if (debug) {
      reportImportDebug(
        `[browser] batch ${bi + 1}/${batches.length} starting: ` +
        `${batch.files.length} files, ${(batchBytes / 1024 / 1024).toFixed(1)} MB`,
      );
    }

    const result = await new Promise<{ tmpPath: string; tmpId: string; fileCount: number }>((resolve, reject) => {
      const formData = new FormData();
      batch.files.forEach((f, i) => formData.append('files', f, batch.paths[i] || f.name));
      formData.append('relativePaths', JSON.stringify(batch.paths));
      // Each file's own modified time. The staged copy would otherwise be stamped with the moment of upload,
      // and the folder scan falls back to a file's mtime when nothing else dates it.
      formData.append('lastModified', JSON.stringify(batch.files.map(f => f.lastModified)));
      if (tmpId) formData.append('tmpId', tmpId);
      if (folderName) formData.append('folderName', folderName);

      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${BASE}/library/import/upload-temp`);
      const hdrs = authHeaders();
      Object.entries(hdrs).forEach(([k, v]) => xhr.setRequestHeader(k, v));
      if (onProgress) {
        xhr.upload.addEventListener('progress', e => {
          if (e.lengthComputable) {
            const delta = e.loaded - batchSent;
            batchSent = e.loaded;
            bytesSent += delta;
            onProgress(bytesSent, totalBytes);
          }
        });
      }
      xhr.onload = () => {
        // Flush any bytes not yet reported (progress events can lag at batch end).
        bytesSent += batchBytes - batchSent;
        batchSent = batchBytes;
        if (onProgress) onProgress(bytesSent, totalBytes);

        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const body: unknown = JSON.parse(xhr.responseText);
            const v = requireRecord(asRecord(body)?.data ?? body, 'Upload batch');
            const { fileCount } = v;
            if (typeof fileCount !== 'number') throw new Error('Upload batch response missing number `fileCount`');
            resolve({
              tmpPath: requireString(v, 'tmpPath', 'Upload batch'),
              tmpId: requireString(v, 'tmpId', 'Upload batch'),
              fileCount,
            });
          } catch {
            reject(new Error(libText('request.invalid')));
          }
        } else {
          try {
            const body: unknown = JSON.parse(xhr.responseText);
            reject(new Error(uploadErrorText(body, xhr.statusText)));
          } catch {
            reject(new Error(xhr.statusText));
          }
        }
      };
      xhr.onerror = () => reject(new Error(libText('request.network')));
      xhr.onabort = () => reject(new DOMException('Upload canceled', 'AbortError'));
      signal?.addEventListener('abort', () => xhr.abort(), { once: true });
      xhr.send(formData);
    }).catch((err: unknown) => {
      // A true stall fires neither onload nor onerror, so no breadcrumb lands
      // here and the last "batch N starting" line marks where it hung. This
      // path covers explicit failures (network error, non-2xx, bad response)
      // as well as a deliberate cancellation (AbortError) — skip the "FAILED"
      // breadcrumb for the latter, it isn't a failure.
      if (debug && !(err instanceof DOMException && err.name === 'AbortError')) {
        reportImportDebug(
          `[browser] batch ${bi + 1}/${batches.length} FAILED after ` +
          `${Date.now() - batchStartedAt}ms: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      throw err;
    });

    tmpPath = result.tmpPath;
    if (result.tmpId !== tmpId) onTmpId?.(result.tmpId);
    tmpId = result.tmpId;
    totalFileCount += result.fileCount;
    if (debug) {
      reportImportDebug(
        `[browser] batch ${bi + 1}/${batches.length} complete in ` +
        `${Date.now() - batchStartedAt}ms (server accepted ${result.fileCount} files)`,
      );
    }
  }

  if (debug) reportImportDebug(`[browser] upload finished: ${totalFileCount} files accepted across ${batches.length} batches`);
  return { tmpPath, tmpId, fileCount: totalFileCount };
}

// Gallery image
export const getGalleryImage = (objectId: string) =>
  fetchJSON<{ objectId: string; galleryImage: string | null; galleryCrop?: GalleryCrop | null }>(
    `/library/objects/${encodeURIComponent(objectId)}/gallery-image`
  );

export const setGalleryCrop = (objectId: string, crop: GalleryCrop | null) =>
  fetchJSON<{ objectId: string; galleryCrop: GalleryCrop | null }>(
    `/library/objects/${encodeURIComponent(objectId)}/gallery-crop`,
    { method: 'PUT', body: JSON.stringify({ crop }) }
  );

export const setGalleryImage = (objectId: string, imagePath: string | null) =>
  fetchJSON<{ objectId: string; galleryImage: string | null }>(
    `/library/objects/${encodeURIComponent(objectId)}/gallery-image`,
    { method: 'PUT', body: JSON.stringify({ imagePath }) }
  );

// Processing status (unprocessed / processing / processed)
export const setProcessingStatus = (objectId: string, status: ProcessingStatus) =>
  fetchJSON<{ objectId: string; processingStatus: ProcessingStatus }>(
    `/library/objects/${encodeURIComponent(objectId)}/processing-status`,
    { method: 'PUT', body: JSON.stringify({ status }) }
  );

export async function uploadGalleryImage(objectId: string, file: File): Promise<{ objectId: string; galleryImage: string }> {
  const formData = new FormData();
  formData.append('image', file, file.name);
  const res = await fetch(`${BASE}/library/objects/${encodeURIComponent(objectId)}/gallery-image/upload`, {
    method: 'POST',
    headers: authHeaders(),
    body: formData,
  });
  const v = requireRecord(await readUploadResult(res), 'Gallery image upload');
  return {
    objectId: requireString(v, 'objectId', 'Gallery image upload'),
    galleryImage: requireString(v, 'galleryImage', 'Gallery image upload'),
  };
}

interface StackedImage {
  name: string;
  path: string;
  date: string;
  downloadUrl: string;
}

export const getStackedImages = (objectId: string) =>
  fetchJSON<StackedImage[]>(`/library/objects/${encodeURIComponent(objectId)}/stacked-images`);

// Session image
export const setSessionImage = (objectId: string, date: string, imagePath: string | null) =>
  fetchJSON<{ objectId: string; date: string; sessionImage: string | null }>(
    `/library/objects/${encodeURIComponent(objectId)}/sessions/${encodeURIComponent(date)}/session-image`,
    { method: 'PUT', body: JSON.stringify({ imagePath }) }
  );

// Processed images
export const getProcessedImages = (objectId: string, date: string) =>
  fetchJSON<ProcessedImage[]>(
    `/library/objects/${encodeURIComponent(objectId)}/sessions/${encodeURIComponent(date)}/processed-images`
  );

export const getAllProcessedImagesForObject = (objectId: string) =>
  fetchJSON<ProcessedImage[]>(`/library/objects/${encodeURIComponent(objectId)}/processed-images`);

/** Where a processed picture was published. A field left out keeps its address; null or empty clears it. */
export const setProcessedImagePublication = (objectId: string, id: string, body: { astrobinUrl?: string | null; redditUrl?: string | null }) =>
  fetchJSON<ProcessedImage>(`/library/objects/${encodeURIComponent(objectId)}/processed-images/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });

export async function uploadProcessedImage(
  objectId: string,
  date: string,
  file: File,
  title: string,
  notes: string,
  runId?: string | null,
): Promise<ProcessedImage> {
  const formData = new FormData();
  formData.append('image', file, file.name);
  formData.append('title', title);
  formData.append('notes', notes);
  if (runId) formData.append('runId', runId);
  const res = await fetch(
    `${BASE}/library/objects/${encodeURIComponent(objectId)}/sessions/${encodeURIComponent(date)}/processed-images`,
    { method: 'POST', headers: authHeaders(), body: formData }
  );
  return parseProcessedImage(await readUploadResult(res));
}

/** Overwrite an existing processed image's file in place, keeping its id,
 *  title, notes and session date. Backs the image editor's "Save" (vs
 *  `uploadProcessedImage`, which is "Save as new version"). */
export async function overwriteProcessedImage(
  objectId: string,
  id: string,
  file: File,
): Promise<ProcessedImage> {
  const formData = new FormData();
  formData.append('image', file, file.name);
  const res = await fetch(
    `${BASE}/library/objects/${encodeURIComponent(objectId)}/processed-images/${encodeURIComponent(id)}`,
    { method: 'PUT', headers: authHeaders(), body: formData },
  );
  return parseProcessedImage(await readUploadResult(res));
}

/** Object-scoped processed-image upload, no session date. The image is filed
 *  against the object itself (date NULL) and appears in the aggregate
 *  Processed Images section, not under any one observation. Metadata is not
 *  collected on this path — just the file. */
export async function uploadObjectProcessedImage(
  objectId: string,
  file: File,
): Promise<ProcessedImage> {
  const formData = new FormData();
  formData.append('image', file, file.name);
  const res = await fetch(
    `${BASE}/library/objects/${encodeURIComponent(objectId)}/processed-images`,
    { method: 'POST', headers: authHeaders(), body: formData },
  );
  return parseProcessedImage(await readUploadResult(res));
}

/** Promote a telescope-side file already in the library to a processed image
 *  for this session (Images tab → Processed tab drag). The server moves managed
 *  files and copies linked read-only ones. */
export const markFileAsProcessed = (objectId: string, date: string, path: string) =>
  fetchJSON<{ id: string; movedOriginal: boolean }>(
    `/library/objects/${encodeURIComponent(objectId)}/sessions/${encodeURIComponent(date)}/processed-images/from-file`,
    { method: 'POST', body: JSON.stringify({ path }) }
  );

/** Move a processed image back into the night's telescope images (the undo of
 *  markFileAsProcessed). */
export const unmarkProcessedImage = (objectId: string, date: string, id: string) =>
  fetchJSON<{ id: string; path: string }>(
    `/library/objects/${encodeURIComponent(objectId)}/sessions/${encodeURIComponent(date)}/processed-images/${id}/unmark`,
    { method: 'POST' }
  );

export const deleteProcessedImage = (objectId: string, date: string, id: string) =>
  fetchJSON<{ deleted: boolean; id: string }>(
    `/library/objects/${encodeURIComponent(objectId)}/sessions/${encodeURIComponent(date)}/processed-images/${id}`,
    { method: 'DELETE' }
  );


/** Object-scoped delete, no session date — for the aggregate "Processed"
 *  section, which mixes images from many dates (and Dwarf RESTACKED imports
 *  with no date at all) in one list. */
export const deleteObjectProcessedImage = (objectId: string, id: string) =>
  fetchJSON<{ deleted: boolean; id: string }>(
    `/library/objects/${encodeURIComponent(objectId)}/processed-images/${id}`,
    { method: 'DELETE' }
  );

// Processing runs — which session dates a combined processed image draws on.
export interface ProcessingRun {
  id: string;
  objectId: string;
  title: string;
  notes: string;
  software: string;
  createdAt: string;
  dates: string[];
}

export const getProcessingRuns = (objectId: string) =>
  fetchJSON<ProcessingRun[]>(`/library/objects/${encodeURIComponent(objectId)}/processing-runs`);

export const createProcessingRun = (
  objectId: string,
  data: { dates: string[]; title?: string; notes?: string; software?: string },
) =>
  fetchJSON<ProcessingRun>(
    `/library/objects/${encodeURIComponent(objectId)}/processing-runs`,
    { method: 'POST', body: JSON.stringify(data) },
  );

/** Validates the shape returned by the project-archive upload endpoint. */
function parseProjectArchive(value: unknown): ProjectArchive {
  const v = asRecord(value);
  if (!v) throw new Error('Project archive response is not an object');
  const reqStr = (key: string): string => {
    const x = v[key];
    if (typeof x !== 'string') {
      throw new Error(`Project archive response missing string \`${key}\``);
    }
    return x;
  };
  const { size } = v;
  if (typeof size !== 'number') {
    throw new Error('Project archive response missing number `size`');
  }
  return {
    id: reqStr('id'),
    objectId: reqStr('objectId'),
    filename: reqStr('filename'),
    originalName: reqStr('originalName'),
    title: reqStr('title'),
    notes: reqStr('notes'),
    software: reqStr('software'),
    size,
    mimeType: reqStr('mimeType'),
    uploadedAt: reqStr('uploadedAt'),
    url: reqStr('url'),
    path: reqStr('path'),
  };
}

// Processing-project archives — the Siril/PixInsight project bundle behind a
// finished processed image (see ProjectArchive's own doc comment).
export const getProjectArchives = (objectId: string) =>
  fetchJSON<ProjectArchive[]>(`/library/objects/${encodeURIComponent(objectId)}/project-archives`);

/**
 * Upload a project archive, reporting progress and honoring cancellation —
 * unlike every other single-`fetch` upload in this file, a project archive
 * can be up to 20 GB, easily an hour-plus transfer on a home upload link, so
 * a plain `await fetch(...)` with no feedback and no way to stop mid-flight
 * is not good enough here (mirrors uploadFolderTemp's XHR-based approach,
 * simplified to a single request instead of that function's multi-batch
 * loop, since there's exactly one file to send).
 */
export function uploadProjectArchive(
  objectId: string,
  file: File,
  title: string,
  notes: string,
  software: string,
  onProgress?: (loaded: number, total: number) => void,
  signal?: AbortSignal,
): Promise<ProjectArchive> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Upload canceled', 'AbortError'));
      return;
    }
    const formData = new FormData();
    formData.append('archive', file, file.name);
    formData.append('title', title);
    formData.append('notes', notes);
    formData.append('software', software);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${BASE}/library/objects/${encodeURIComponent(objectId)}/project-archives`);
    const hdrs = authHeaders();
    Object.entries(hdrs).forEach(([k, v]) => xhr.setRequestHeader(k, v));
    if (onProgress) {
      xhr.upload.addEventListener('progress', e => {
        if (e.lengthComputable) onProgress(e.loaded, e.total);
      });
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const body: unknown = JSON.parse(xhr.responseText);
          resolve(parseProjectArchive(asRecord(body)?.data ?? body));
        } catch {
          reject(new Error(libText('request.invalid')));
        }
      } else {
        try {
          const body: unknown = JSON.parse(xhr.responseText);
          reject(new Error(uploadErrorText(body, xhr.statusText)));
        } catch {
          reject(new Error(xhr.statusText || libText('request.uploadFailed', { status: xhr.status })));
        }
      }
    };
    xhr.onerror = () => reject(new Error(libText('request.network')));
    xhr.onabort = () => reject(new DOMException('Upload canceled', 'AbortError'));
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(formData);
  });
}

/** What a zip project archive holds (report, finals, log, file list), read
 *  on the server from the zip's directory without unpacking it. */
export const getProjectArchiveContents = (id: string) =>
  fetchJSON<ProjectArchiveContents>(`/library/project-archives/${encodeURIComponent(id)}/contents`);

/** URL of one file inside a project archive. A safe image comes back inline
 *  unless `download` is set; anything else is always a download. */
export const projectArchiveEntryUrl = (id: string, entryPath: string, download = false) =>
  `${BASE}/library/project-archives/${encodeURIComponent(id)}/entry?path=${encodeURIComponent(entryPath)}${download ? '&download=1' : ''}`;

export const deleteProjectArchive = (objectId: string, id: string) =>
  fetchJSON<{ deleted: boolean; id: string }>(
    `/library/objects/${encodeURIComponent(objectId)}/project-archives/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );

export const getLibraryFileUrl = (filePath: string) =>
  `${BASE}/library/file?path=${encodeURIComponent(filePath)}`;

/** Library tile thumbnail URL.
 *  Pass `version` (typically `object.galleryImage`) so the URL changes when
 *  the user picks a new gallery image — defeats the browser's 24h cache for
 *  this endpoint. The server ignores the param. */
export const getLibraryObjectThumbnailUrl = (
  objectId: string,
  w = 400,
  h = 400,
  version?: string | null,
) => {
  const v = version ? `&v=${encodeURIComponent(version)}` : '';
  // Built-in artwork is drawn per theme, so the theme is part of the URL.
  const theme = version?.startsWith('builtin:') ? `&theme=${currentThemeId()}` : '';
  return `${BASE}/library/objects/${encodeURIComponent(objectId)}/thumbnail?w=${w}&h=${h}${v}${theme}`;
};

export const getLibraryFileThumbnailUrl = (filePath: string, w = 400, h = 400) =>
  `${BASE}/library/file/thumbnail?path=${encodeURIComponent(filePath)}&w=${w}&h=${h}`;

/** Where the pictured object sits (0..1 from the top left), for the slideshow's Zoom out style. */
export const getSlideFocus = (filePath: string) =>
  fetchJSON<{ focus: { x: number; y: number; size: number | null; source: 'solve' | 'image' } | null }>(
    `/library/focus?path=${encodeURIComponent(filePath)}`,
  );

/** What has been done with one object, and its best own picture. Mirrors server/lib/library/cluster.ts. */
export interface LibraryClusterItem {
  objectId: string;
  processedCount: number;
  stackedCount: number;
  subCount: number;
  image: { path: string; kind: 'processed' | 'telescope'; aspect: number } | null;
}

/** Feeds the Library's Mosaic view: sizes tiles by how much each object has been worked on. */
export const getLibraryCluster = () => fetchJSON<LibraryClusterItem[]>('/library/cluster');

/** What the image editor did to a picture's frame, in its order: crop the source, flip that part, turn it clockwise.
 *  `crop` is a rectangle of the SOURCE picture, 0 to 1 on each axis. */
export interface GeometryEdit {
  crop?: { x1: number; y1: number; x2: number; y2: number };
  flipH?: boolean;
  flipV?: boolean;
  rotation?: 0 | 90 | 180 | 270;
}

/** The image editor's save. The picture stays on the server: this says which one and what to do to it. */
export interface ImageEditRequest {
  source: { kind: 'telescope'; path: string } | { kind: 'processed'; id: string };
  edit: GeometryEdit;
  adjust: { brightness: number; contrast: number; saturation: number };
  title: string;
  save:
    | { mode: 'overwrite'; confirmLinked?: boolean }
    | { mode: 'new'; target: 'library' | 'processed'; objectId: string; date: string | null };
}

/** Edits a picture on the server and saves the result. `overlay` is a transparent PNG of the text layers. */
export async function editImageOnServer(request: ImageEditRequest, overlay?: Blob): Promise<void> {
  const formData = new FormData();
  formData.append('request', JSON.stringify(request));
  if (overlay) formData.append('overlay', overlay, 'overlay.png');
  const res = await fetch(`${BASE}/library/image-edit`, { method: 'POST', headers: authHeaders(), body: formData });
  if (!res.ok) {
    // Keep the server's error code: the editor asks the user before rewriting a file in a linked folder.
    const body: unknown = await res.json().catch(() => ({}));
    const code = asRecord(asRecord(body)?.error)?.code;
    throw new ApiRequestError(uploadErrorText(body, res.statusText), res.status, typeof code === 'string' ? code : null);
  }
}

/** A screen-sized JPEG of the picture to edit. Fetched with the login, since an <img> cannot send it. */
export async function fetchEditorPreview(source: ImageEditRequest['source']): Promise<Blob> {
  const key = source.kind === 'telescope' ? source.path : source.id;
  const res = await fetch(
    `${BASE}/library/image-edit/preview?kind=${source.kind}&key=${encodeURIComponent(key)}`,
    { headers: authHeaders() },
  );
  if (!res.ok) throw new Error(res.statusText || 'Could not load the picture');
  return res.blob();
}

export async function uploadLibraryFile(
  objectId: string,
  date: string,
  file: File,
  /** When set, overwrite this exact library-relative file (image editor
   *  "Save") instead of writing a new "…E.jpg" variant ("Save as new
   *  version"). */
  overwritePath?: string,
  /** How the edit cropped, rotated or flipped the frame, so the server can move the picture's plate solution with it.
   *  Leave unset when the frame is unchanged. */
  geometryEdit?: GeometryEdit,
): Promise<{ objectId: string; date: string; filename: string }> {
  const formData = new FormData();
  formData.append('image', file, file.name);
  if (overwritePath) formData.append('overwritePath', overwritePath);
  if (overwritePath && geometryEdit) formData.append('edit', JSON.stringify(geometryEdit));
  const res = await fetch(
    `${BASE}/library/objects/${encodeURIComponent(objectId)}/sessions/${encodeURIComponent(date)}/library-files`,
    { method: 'POST', headers: authHeaders(), body: formData }
  );
  const v = requireRecord(await readUploadResult(res), 'Library file upload');
  return {
    ...parseObjectDateResult(v, 'Library file upload'),
    filename: requireString(v, 'filename', 'Library file upload'),
  };
}

// ─── Image version history ───────────────────────────────────────────────────
// The states every in-place overwrite preserved, newest first; see
// server/lib/library/imageVersions.ts.

export interface ImageVersionSummary {
  id: string;
  createdAt: string;
  bytes: number;
  mimeType: string;
  /** True for the untouched state the first overwrite preserved. Never evicted,
   *  and deleting it through the API is refused. */
  isOriginal: boolean;
  /** Same bytes as the picture has now: nothing to restore. */
  isCurrent: boolean;
}

/** The versions of one picture: `key` is a library-relative path for a telescope
 *  picture, a processed-image id for a processed one — the same kind+key pair the
 *  editor preview takes. */
export const fetchImageHistory = (kind: 'telescope' | 'processed', key: string) =>
  fetchJSON<{ versions: ImageVersionSummary[] }>(
    `/library/image-history?kind=${kind}&key=${encodeURIComponent(key)}`,
  );

/** The file of one version, as a download URL. Authenticated by the session cookie
 *  like every picture route; never on the unauthenticated bypass. */
export const imageVersionFileUrl = (id: string) =>
  `${BASE}/library/image-history/${encodeURIComponent(id)}/file`;

/** A bounded JPEG of one version, for the History panel's row previews. The full
 *  file stays the download path. */
export const imageVersionThumbnailUrl = (id: string) =>
  `${BASE}/library/image-history/${encodeURIComponent(id)}/thumbnail`;

/** Restore one version over its picture. The displaced current state is kept, so
 *  this is reversible; identical live bytes are a no-op. */
export const restoreImageVersion = (id: string, opts: { confirmLinked?: boolean } = {}) =>
  fetchJSON<{ restored: boolean; bytes: number }>(
    `/library/image-history/${encodeURIComponent(id)}/restore${opts.confirmLinked ? '?confirmLinked=1' : ''}`,
    { method: 'POST' },
  );

/** Drop one prior state. The untouched original is refused server-side. */
export const deleteImageVersion = (id: string) =>
  fetchJSON<{ deleted: boolean; bytes: number }>(
    `/library/image-history/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );

// Whole-object ZIP download (locally-imported files, no SMB).
//
// The ZIP route needs a credential the browser can attach to a plain
// `<a download>` navigation, which cannot carry an Authorization header. So this
// makes an authenticated call to mint a short-lived signed URL; the caller then
// points an <a> at `url` and clicks it. The token in `url` expires in minutes.
export const requestObjectDownloadUrl = (
  objectId: string,
  opts?: { fileType?: string; date?: string; includeVariants?: boolean },
) =>
  fetchJSON<{ url: string; expiresInMs: number }>(
    `/library/download/objects/${encodeURIComponent(objectId)}/link`,
    {
      method: 'POST',
      body: JSON.stringify({
        ...(opts?.fileType ? { fileType: opts.fileType } : {}),
        ...(opts?.date ? { date: opts.date } : {}),
        ...(opts?.includeVariants ? { includeVariants: true } : {}),
      }),
    },
  );

/** File count + total size for the same file set `requestObjectDownloadUrl`
 *  would zip, so a confirmation prompt can show what "Download all" actually
 *  means before the user commits to it. */
export const getObjectDownloadSummary = (
  objectId: string,
  opts?: { fileType?: string; date?: string; includeVariants?: boolean },
) => {
  const params = new URLSearchParams();
  if (opts?.fileType) params.set('fileType', opts.fileType);
  if (opts?.date) params.set('date', opts.date);
  if (opts?.includeVariants) params.set('includeVariants', 'true');
  const qs = params.toString();
  return fetchJSON<{ fileCount: number; totalBytes: number }>(
    `/library/download/objects/${encodeURIComponent(objectId)}/summary${qs ? `?${qs}` : ''}`,
  );
};

// ── Async subframe ZIP (3-phase: start → poll → fetch tmp) ──
export const getSubframeFilters = (objectId: string, dates: string[], includeVariants?: boolean) =>
  fetchJSON<{ filters: string[] }>(
    `/library/download/objects/${encodeURIComponent(objectId)}/subframe-filters`,
    { method: 'POST', body: JSON.stringify({ dates, ...(includeVariants ? { includeVariants: true } : {}) }) },
  );

export const startSubframesArchive = (
  objectId: string,
  dates: string[],
  filters?: string[],
  includeVariants?: boolean,
  sirilLayout?: boolean,
  /** Leave out the sub-frames not kept (rejected, or graded bad by Frame Analysis). */
  keptOnly?: boolean,
) =>
  fetchJSON<{ jobId: string; filesTotal: number }>(
    `/library/download/objects/${encodeURIComponent(objectId)}/subframes`,
    {
      method: 'POST',
      body: JSON.stringify({
        dates,
        ...(filters ? { filters } : {}),
        ...(includeVariants ? { includeVariants: true } : {}),
        ...(sirilLayout ? { sirilLayout: true } : {}),
        ...(keptOnly ? { keptOnly: true } : {}),
      }),
    },
  );

export interface SubframesArchiveStatus {
  status: 'running' | 'done' | 'error' | 'cancelled';
  filesTotal: number;
  filesDone: number;
  elapsedMs: number;
  token?: string;
  filename?: string;
  size?: number;
  error?: string;
}

export const getSubframesArchiveStatus = (jobId: string) =>
  fetchJSON<SubframesArchiveStatus>(`/library/download/status/${encodeURIComponent(jobId)}`);

/** Stop an in-flight ZIP build server-side. Idempotent; safe to call after it finished. */
export const cancelSubframesArchive = (jobId: string) =>
  fetchJSON<{ cancelled: boolean }>(`/library/download/status/${encodeURIComponent(jobId)}/cancel`, {
    method: 'POST',
  });

export const getSubframesArchiveTmpUrl = (token: string) =>
  `${BASE}/library/download/tmp/${encodeURIComponent(token)}`;

// Image gallery
export interface LibraryImage {
  name: string;
  path: string;
  date: string;
  objectId: string;
  objectName: string;
  objectType: string | null;
  distanceLy: number | null;
  downloadUrl: string;
  /** Grid-card JPEG (server resize + disk cache). Safe for an `<img>` even when
   *  the original is a raw TIFF master. */
  thumbUrl: string;
  /** 2048 px JPEG tier for the full-screen viewer, so opening an image never
   *  fetches or decodes the multi-MB original. `downloadUrl` stays the path to
   *  the true original for the Download button. */
  previewUrl: string;
  isFavorite: boolean;
  /** True for a user-uploaded post-processing result, false for a raw
   *  telescope file. Drives the Gallery page's "Processed only" filter. */
  isProcessed: boolean;
  /** Made or changed in the image editor. */
  isEdited: boolean;
  /** The picture has recoverable prior states, so the viewer offers History. */
  hasHistory: boolean;
  /** The processed image's row id (needed to address its history and offer an in-place
   *  Save). Null for a raw telescope file. */
  recordId: string | null;
  /** What an album calls this picture; null when it cannot go in one. Absent on lists built in the browser. */
  albumImageId?: string | null;
  /** Where a processed picture was published. Absent on older responses and lists built in the browser. */
  publishedOn?: ('astrobin' | 'reddit')[];
  /** The addresses and days behind `publishedOn`. Absent on older responses and lists built in the browser. */
  publication?: ProcessedImagePublication | null;
}

/** Paginated response envelope for /library/all-images. */
interface LibraryImagesPage {
  items: LibraryImage[];
  total: number;
  /** Offset for the next page, or null when this was the last page. */
  nextOffset: number | null;
}

/**
 * Fetch the full library image list (legacy behavior). The server returns a
 * `{ items, total, nextOffset }` envelope; we unwrap `items` so existing
 * callers keep the `LibraryImage[]` shape.
 */
export const getAllLibraryImages = async (): Promise<LibraryImage[]> => {
  const page = await fetchJSON<LibraryImagesPage>('/library/all-images');
  return page.items;
};

export const getImageFavorites = () =>
  fetchJSON<string[]>('/library/image-favorites');

export const toggleImageFavorite = (imagePath: string, isFavorite: boolean) =>
  fetchJSON<{ imagePath: string; isFavorite: boolean }>(
    '/library/images/favorite',
    { method: isFavorite ? 'POST' : 'DELETE', body: JSON.stringify({ imagePath }) }
  );

// ─── Object media ("All media" object page) ─────────────────────────────────
// Mirrors server/lib/library/objectMedia.ts, which is the source of truth.

export type MediaKind = 'processed' | 'telescope' | 'sub' | 'project' | 'video';
export type MediaTabId = MediaKind | 'all';
export type MediaGroupBy = 'night' | 'observation' | 'telescope' | 'filter' | 'panel' | 'type' | 'none';
export type MediaSort = 'newest' | 'oldest' | 'time';

export interface MediaTelescope { id: string; name: string; color: string }

export interface MediaItem {
  id: string;
  kind: MediaKind;
  objectId: string;
  recordId?: string;
  name: string;
  title?: string;
  software?: string;
  date: string | null;
  runDates?: string[] | null;
  telescope: MediaTelescope | null;
  exposure: string | null;
  filter: string | null;
  /** The mosaic panel a sub-frame was shot for (`1-2`). Absent on older servers. */
  panel?: string | null;
  frameCount: number | null;
  /** Finished pictures only: the time in the stack it was made from, and the project it is the final picture of. Absent on older servers. */
  integrationSec?: number | null;
  finalOf?: { id: string; name: string } | null;
  format: string;
  size: number;
  capturedAt: string | null;
  isFavorite: boolean;
  previewable: boolean;
  path: string;
  thumbUrl: string | null;
  previewUrl: string | null;
  downloadUrl: string;
  videoUrl?: string;
  isImage: boolean;
  isFits: boolean;
  /** The picture has recoverable prior states, so the viewer offers History. */
  hasHistory: boolean;
  groupKey: string;
  file?: SessionFile;
  processed?: ProcessedImage;
  project?: ProjectArchive;
}

export interface MediaGroup {
  key: string;
  /** A display value (date, filter, telescope name), or one of the tokens
   *  `across`, `projects`, `none`, which the UI translates. */
  label: string;
  date: string | null;
  telescope: MediaTelescope | null;
  count: number;
  subCount: number;
  frames: number;
  exposure: string | null;
  integrationSec: number | null;
  /** Where the frames and integration come from: synced sub-frames, or the frame count and exposure in the stacked
   *  file's name. Null when neither is known. */
  integrationSource: 'subs' | 'stacks' | null;
  /** The mosaic panels this group's sub-frames were shot for. Absent on older servers. */
  panels?: string[];
  /** The objects (this one or its variants) the group's captures sit under. Absent on older servers. */
  objectIds?: string[];
  pinned: boolean;
}

export interface ObjectMedia {
  counts: Record<MediaTabId, number>;
  /** The same counts for the whole object, ignoring every filter (the tab badges). Absent on older servers. */
  totals?: Record<MediaTabId, number>;
  nightCount: number;
  facets: {
    telescopes: Array<MediaTelescope & { count: number }>;
    filters: Array<{ value: string; count: number }>;
    nights: Array<{ date: string; count: number }>;
    formats: Array<{ value: string; count: number }>;
    /** Mosaic panels in reading order. Absent on older servers. */
    panels?: Array<{ value: string; count: number }>;
  };
  groups: MediaGroup[];
  items: MediaItem[];
  total: number;
  nextOffset: number | null;
}

export interface ObjectMediaParams {
  kind: MediaTabId;
  group: MediaGroupBy;
  sort: MediaSort;
  telescope?: string;
  filter?: string;
  night?: string;
  from?: string;
  to?: string;
  format?: string;
  favorites?: boolean;
  offset?: number;
  limit?: number;
}

export function getObjectMedia(objectId: string, params: ObjectMediaParams): Promise<ObjectMedia> {
  // A stack made here has not been processed, so this app lists it with the images.
  const qs = new URLSearchParams({ stacks: 'images' });
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === '' || v === false) continue;
    qs.set(k, v === true ? '1' : String(v));
  }
  return fetchJSON<ObjectMedia>(`/library/objects/${encodeURIComponent(objectId)}/media?${qs}`);
}

// ─── File location ("where do these files live") ─────────────────────────────

/** The full path of one library file on the server's machine, for "Copy file path". */
export const getLibraryFileLocation = (path: string) =>
  fetchJSON<{ path: string }>(`/library/file-location?path=${encodeURIComponent(path)}`);

export interface DiskLocation {
  relPath: string;
  path: string;
  exists: boolean;
}

export interface ObjectLocation {
  storage: 'local' | 'network';
  libraryRoot: string;
  object: DiskLocation;
  session: DiskLocation | null;
  /** Folders on the user's own disk that hold this object's files, one per
   *  linked source. Empty for an object that is only in the managed library. */
  linked: Array<{ sourceId: string; sourceLabel: string; path: string; exists: boolean }>;
  /** Other objects in the same variant family (Mosaic/Hα/...). Only populated
   *  for the object-level view (no date). */
  variants: Array<DiskLocation & { objectId: string; label: string }>;
}

export const getObjectLocation = (objectId: string, date?: string) =>
  fetchJSON<ObjectLocation>(
    `/library/objects/${encodeURIComponent(objectId)}/location${date ? `?date=${encodeURIComponent(date)}` : ''}`,
  );

// ─── Integration per filter + goals ──────────────────────────────────────────
// Mirrors server/lib/library/integration.ts. `filter: null` is the "no filter"
// bucket (one-shot color camera without a wheel, or no FILTER keyword).

export interface NightIntegration {
  date: string;
  frames: number;
  exposureSec: number;
}

export interface FilterIntegration {
  filter: string | null;
  frames: number;
  exposureSec: number;
  goalSec: number | null;
  nights: NightIntegration[];
  /** Mosaic panels the time is spread over, when two or more. Absent otherwise, and from an older server. */
  panels?: number;
  /** What counts toward the goal on a mosaic: what each panel has. Absent when all of `exposureSec` counts. */
  goalExposureSec?: number;
}

/** What counts toward a filter's goal: its whole integration, or on a mosaic what each panel has. */
export const goalExposureOf = (f: Pick<FilterIntegration, 'exposureSec' | 'goalExposureSec'>): number => f.goalExposureSec ?? f.exposureSec;

export interface IntegrationBreakdown {
  objectId: string;
  totalFrames: number;
  totalExposureSec: number;
  unreadableFrames: number;
  filters: FilterIntegration[];
}

export interface IntegrationGoal {
  filter: string | null;
  goalSec: number;
}

export interface FilterAlias {
  alias: string;
  canonical: string;
}

export const getIntegrationByFilter = (objectId: string, includeVariants = true) =>
  fetchJSON<IntegrationBreakdown>(`/library/objects/${encodeURIComponent(objectId)}/integration/filters${includeVariants ? '?includeVariants=true' : ''}`);

/** An object's nights with what was shot on each, its variants included. Only nights with a picture are in the totals. */
export interface ObjectNightTotals {
  totalFrames: number;
  totalExposureSec: number;
  /** Oldest first. `date` is 'unknown' for sub-frames with no date; `subFrames` are those in the library. */
  sessions: { date: string; frames: number; exposureSec: number; subFrames: number; subFrameSec: number }[];
  nightsWithoutPicture: string[];
}

export const getObjectNightTotals = (objectId: string) =>
  fetchJSON<ObjectNightTotals>(`/reports/integration/${encodeURIComponent(objectId)}?includeVariants=true`);

export const saveIntegrationGoals = (objectId: string, goals: IntegrationGoal[]) =>
  fetchJSON<IntegrationGoal[]>(
    `/library/objects/${encodeURIComponent(objectId)}/integration/goals`,
    { method: 'PUT', body: JSON.stringify({ goals }) },
  );

export const getFilterAliases = () => fetchJSON<FilterAlias[]>('/library/filter-aliases');

export const saveFilterAliases = (aliases: FilterAlias[]) =>
  fetchJSON<FilterAlias[]>('/library/filter-aliases', { method: 'PUT', body: JSON.stringify({ aliases }) });

export interface FilterRemaining {
  filter: string | null;
  goalSec: number;
  exposureSec: number;
  /** On a mosaic, the time left per panel. */
  remainingSec: number;
  /** Mosaic panels, when two or more. Absent otherwise. */
  panels?: number;
  /** Hours left to the signal-to-noise goal; 0 once reached, null when not measured. Absent from an older server. */
  snrHoursLeft?: number | null;
}

/** One filter's signal-to-noise estimate (server/lib/library/signalToNoise.ts). */
export interface FilterSignalToNoise {
  filter: string | null;
  snr: number;
  goal: number;
  hoursLeft: number | null;
  frames: number;
  measuredFrames: number;
  exposureSec: number;
  perHour: number | null;
}

export interface ObjectSignalToNoise {
  objectId: string;
  goal: number;
  filters: FilterSignalToNoise[];
}

/** Signal-to-noise reached and hours left per filter, for an object and its variants. */
export const getObjectSignalToNoise = (objectId: string) =>
  fetchJSON<ObjectSignalToNoise>(`/library/objects/${encodeURIComponent(objectId)}/integration/snr?includeVariants=true`);

export interface ObjectIntegrationProgress {
  objectId: string;
  filters: FilterRemaining[];
  complete: boolean;
}

/** Progress toward integration goals, for every library object that has one. */
export const getIntegrationProgress = () =>
  fetchJSON<ObjectIntegrationProgress[]>('/library/integration/progress');

// ── Stacking export: kept lights + matched calibration, as a ZIP ──
export type StackingCalType = 'bias' | 'dark' | 'flat' | 'flatDark';
export type StackingIssueCode =
  | 'no_dark' | 'dark_temp_far' | 'dark_expired' | 'no_flat' | 'flat_other_night' | 'flat_other_angle'
  | 'no_flat_calibration' | 'bias_expired' | 'unknown_settings'
  | 'dark_unknown_settings';

/** A setting a calibration set needs to share with the lights. */
export type CalibrationSetField = 'camera' | 'telescope' | 'focalLength' | 'exposure' | 'gain' | 'offset' | 'binning' | 'temperature' | 'filter' | 'angle';

/** The set that came closest when none fits, and each setting that keeps it out (the lights', then the set's). */
export interface NearestCalibrationSet {
  bundle: string;
  differs: { field: CalibrationSetField; light: string | number | null; set: string | number | null }[];
}

export interface StackingIssue {
  code: StackingIssueCode;
  severity: 'error' | 'warning';
  params?: Record<string, string | number>;
  /** no_dark, no_flat: the closest set in the library and why it does not fit. */
  nearest?: NearestCalibrationSet;
}

export interface StackingCalibration {
  type: StackingCalType;
  name: string;
  scope: string | null;
  folderName: string;
  key: string;
  source: 'attached' | 'matched';
  fileCount: number;
  bytes: number;
  exposureSec: number | null;
  gain: number | null;
  binning: number | null;
  sensorTempC: number | null;
  filter: string | null;
  capturedAt: string | null;
  isExpired: boolean;
  /** Flats: the camera angle they were shot at, when known. */
  cameraAngleDeg?: number | null;
  deltaTempC?: number;
  deltaDays?: number;
}

export interface StackingPlanGroup {
  id: string;
  night: string;
  filter: string | null;
  exposureSec: number | null;
  gain: number | null;
  binning: number | null;
  sensorTempC: number | null;
  camera: string | null;
  telescope: string | null;
  /** The mount, for ASIAIR lights, whose TELESCOP names it (`telescope` is then null). */
  mount?: string;
  /** Camera offset and rotator angle of the lights, when the headers say. */
  offset?: number | null;
  cameraAngleDeg?: number | null;
  /** Already calibrated (header, or asked for): no calibration frames. */
  precalibrated: boolean;
  frames: number;
  kept: number;
  bytes: number;
  dark: StackingCalibration | null;
  flat: StackingCalibration | null;
  flatDark: StackingCalibration | null;
  bias: StackingCalibration | null;
  issues: StackingIssue[];
  /** The rig set (StackingRig.id) of the group, when the plan has several. */
  rig?: string;
}

/** One rig or optical train's set, when an export has several: each goes in its own folder of the ZIP. */
export interface StackingRig {
  id: string;
  /** e.g. "Elendil (Reducer 0.75x)"; null when nothing is known about it. */
  label: string | null;
  /** Its folder in the ZIP, e.g. `RIG_Elendil-Reducer-0-75x`. */
  folder: string;
  source: 'session' | 'header';
  telescopeId: string | null;
  telescope: string | null;
  opticalConfig: string | null;
  focalLengthMm: number | null;
  camera: string | null;
  nights: string[];
  totals: StackingPlan['totals'];
}

export interface StackingPlan {
  objectId: string;
  nights: string[];
  includeNotKept: boolean;
  precalibrated: boolean;
  groups: StackingPlanGroup[];
  /** Nights with raw frames that have no analysis yet (counted as kept until measured). */
  unmeasuredByNight: Record<string, number>;
  /** Only when the lights come from several rigs or optical trains. */
  rigs?: StackingRig[];
  totals: { lights: number; excluded: number; calibrationFrames: number; bytes: number; errors: number; warnings: number };
}

export type StackingLayout = 'wbpp' | 'siril';

export const getStackingPlan = (objectId: string, dates: string[], includeNotKept: boolean, precalibrated = false) =>
  fetchJSON<StackingPlan>(`/library/objects/${encodeURIComponent(objectId)}/stacking-export/plan`, {
    method: 'POST',
    body: JSON.stringify({ dates, includeNotKept, precalibrated }),
  });

/** Starts the ZIP build; poll it with getSubframesArchiveStatus like the sub-frame download. */
export const startStackingExport = (objectId: string, dates: string[], includeNotKept: boolean, layout: StackingLayout, precalibrated = false) =>
  fetchJSON<{ jobId: string; filesTotal: number }>(`/library/objects/${encodeURIComponent(objectId)}/stacking-export`, {
    method: 'POST',
    body: JSON.stringify({ dates, includeNotKept, precalibrated, layout }),
  });


// ─── Library index ───────────────────────────────────────────────────────────

/** Mirrors LibraryIndexStatus in server/lib/library/libraryIndex.ts. */
export interface LibraryIndexStatus {
  running: boolean;
  objectsTotal: number;
  objectsIndexed: number;
  filesIndexed: number;
  filesMissing: number;
  lastQuickAt: string | null;
  lastFullAt: string | null;
  lastResult: 'ok' | 'partial' | 'unreachable' | 'busy' | null;
  lastError: string | null;
  rootReachable: boolean;
  progress: { done: number; total: number } | null;
}

export const getLibraryIndexStatus = () => fetchJSON<LibraryIndexStatus>('/library/index-status');

/** Mirrors MissingFilesList in server/lib/library/libraryIndex.ts. */
export interface LibraryMissingFile {
  objectId: string;
  relPath: string;
  fileName: string;
  bytes: number;
  missingSince: string;
}
export interface LibraryMissingFiles {
  files: LibraryMissingFile[];
  total: number;
}

/** The files behind the index's "Missing files" count. */
export const getLibraryMissingFiles = () => fetchJSON<LibraryMissingFiles>('/library/missing-files');

/** Start a full rescan of the library against the disk. Runs in the background. */
export const startLibraryRescan = () => fetchJSON<{ started: boolean }>('/library/rescan', { method: 'POST' });
