/**
 * Local library API routes.
 *
 * Serves objects/sessions/files from the locally-imported copy of the image
 * library (any supported telescope), and provides endpoints to trigger imports.
 */
import { advanceObjectProjects, type WorkStage } from '../lib/board.js';
import { markGeometryEdited } from '../lib/annotate/geometryEdits.js';
import { isUnreadablePicture } from '../lib/imageIntegrity.js';
import { geometryEditSchema } from '../lib/annotate/geometryEditSchema.js';
import { editedVariantTarget } from '../lib/library/editedVariant.js';
import { LinkScanBodySchema, LinkCommitBodySchema, LinkPatchBodySchema } from '../lib/library/librarySourceSchemas.js';
import { registerEditedVariant } from '../lib/library/editedVariantRegister.js';
import { EDITOR_PREVIEW_MAX_PX, renderEditorPreview } from '../lib/library/imageEdit.js';

/** The History panel's row previews: a 512 px long edge is plenty for a 56 px row. */
const VERSION_THUMB_MAX_PX = 512;
import { imageEditRequestSchema } from '../lib/library/imageEditSchema.js';
import { ImageEditError, runImageEdit } from '../lib/library/imageEditService.js';
import { ManualObservationBodySchema } from '../lib/library/manualObservationSchema.js';
import { AnnotateInputError, carrySolutionThroughEdit, solutionBeforeEdit } from '../lib/annotate/annotateService.js';
import { findSlideFocus } from '../lib/library/slideFocus.js';
import type { GeometryEdit } from '../lib/annotate/wcs.js';
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { ImportBodySchema } from '../lib/library/importSchemas.js';
import { getFilterAliasMap, normalizeFilterName } from '../lib/library/integration.js';
import { familyNightCounts } from '../lib/library/picturedNights.js';
import { requireAdmin } from '../middleware/auth.js';
import { sessionsForObjectNight } from '../lib/seestar/sessionFigures.js';
import { captureNights } from '../lib/asiair/captureLog.js';
import { strictRateLimiter, burstyRateLimiter, takeRenderTurn } from '../middleware/rateLimit.js';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { randomUUID } from 'crypto';
import archiver from 'archiver';
import type { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import multer from 'multer';
import { log } from '../lib/logger.js';
import { debugLog, isDebugLoggingEnabled } from '../lib/debugLogger.js';
import { errnoCode, isErrnoException } from '../lib/errors.js';
import { redactUrl } from '../lib/logSafe.js';
import { THUMBNAILS_DIR } from '../lib/paths.js';
import { getLibraryDir, isLibraryAvailable, statLibraryFileForServe, locateStoredFile, TimeoutError } from '../lib/libraryPath.js';
import { resolveLibraryFile, LinkedFileReadOnlyError } from '../lib/library/fileResolver.js';
import {
  getIntegrationBreakdownAsync,
  getLocalIntegrationStats,
  getIntegrationProgressForGoalObjects,
  setIntegrationGoals,
  getFilterAliases,
  setFilterAliases,
  MAX_GOAL_SEC,
  MAX_FILTER_NAME_LENGTH,
} from '../lib/library/integration.js';
import { replaceLibraryFile, ReplaceFileError, originalBackupFile, restoreOriginalBackup, restoreLibraryFileVersion } from '../lib/library/replaceFile.js';
import {
  deleteImageVersion,
  imageVersionById,
  imageVersionFile,
  listImageVersions,
  ownerKeyForLibraryFile,
  ownerKeyForProcessedImage,
} from '../lib/library/imageVersions.js';
import { sendLibraryFile } from '../lib/library/serveFile.js';
import { fixedFitsStream, isPlainFits, type FitsHeaderFix } from '../lib/fitsHeaderFix.js';
import { moveProcessedImageBackToNight } from '../lib/library/processedUnmark.js';
import { runRender } from '../lib/renderQueue.js';
import { getClusterItems } from '../lib/library/cluster.js';
import { collectMediaItems, buildObjectMedia, nightRecords, MEDIA_KINDS, MEDIA_GROUP_BYS, MEDIA_SORTS } from '../lib/library/objectMedia.js';
import { mintDownloadToken, DOWNLOAD_TOKEN_TTL_MS } from '../lib/downloadToken.js';
import { isLibraryMigrating } from '../lib/libraryMaintenance.js';
import { getLibraryIndexStatus, listMissingFiles, reconcileLibraryIndex } from '../lib/library/libraryIndex.js';
import { healAllSessions } from '../lib/library/observations.js';
import { acquireLibraryLock, libraryBusyRefusal, isLibraryBusy } from '../lib/libraryBusy.js';
import { getActiveSite, getSite } from '../lib/observingSites.js';
import { hasPosition } from '../lib/frameAnalysis/siteFrames.js';
import { buildSkyTrend } from '../lib/frameAnalysis/skyTrend.js';
import { activeSiteTimeZone } from '../lib/siteTimeZone.js';
import { StackingExportSchema } from '../lib/stackingExportSchema.js';
import { ProcessingStatusBodySchema } from '../lib/processingStatusSchema.js';
import { localParts } from '../lib/timezone.js';
import { plantSampleObject, purgeSampleObject } from '../lib/library/sampleLibrary.js';
import sharp from '../lib/sharp-optional.js';
import { assertSafeRaster } from '../lib/imageSniff.js';
import { linkedThumbnailPath } from '../lib/linkedDerivatives.js';
import { fitsProblem } from '../lib/fitsIntegrity.js';
import { generateFitsThumbnail, fitsThumbnailIsStale, fitsThumbnailPath, hasFitsRender, type FitsThumbnailTier } from '../lib/fitsThumbnail.js';
import { buildNightQueues, buildSessionReport, deletedFrameOf, forgetFrameAnalysis, keepDeletedFrame, measureLibraryFile, setFrameReview, setFrameReviews, FrameFileError, type FrameAnalysisRow } from '../lib/frameAnalysis/service.js';
import { enqueueFrames, queueStateFor } from '../lib/frameAnalysis/queue.js';
import { frameAnalysisStatus, pendingFrames } from '../lib/frameAnalysis/autoMeasure.js';
import { clearFrameFailure, failureBlocks, recordFrameFailure } from '../lib/frameAnalysis/failures.js';
import { buildStackingPlan, buildExportEntries, planLightFiles, exportFileName, findCalibrationShare, rigFolderByPathWithVariants, splitBundleFiles, shareName, filterNormalizer } from '../lib/library/stackingExport.js';
import { calibrationNeeds } from '../lib/library/calibrationNeeds.js';
import { objectSignalToNoise } from '../lib/library/signalToNoise.js';
import { generateTiffThumbnail, tiffThumbnailPath, type TiffThumbnailTier } from '../lib/tiffThumbnail.js';
import { normalizeCatalogId, mimeTypeForExtension, isPlausibleCalendarDate } from '../lib/telescopeFiles.js';
import {
  runImport,
  runAllTelescopesImport,
  reassignSessionTelescope,
  reassignSessionSite,
  setSessionOptics,
  getSessionOpticalConfig,
  backfillSingleSessionWeather,
  getImportStatus,
  cancelImport,
  claimImportLock,
  getLocalObjects,
  listObjectGroupingRows,
  getNightCards,
  getLocalFiles,
  resolveLocalFileForServe,
  getLocalObservations,
  warmCalendar,
  getLocalObservationDetail,
  getObjectLocation,
  getLocalFitsHeader,
  deleteLocalFile,
  deleteLocalObject,
  deleteLocalSession,
  restoreLocalObject,
  restoreLocalSession,
  listDeletedObjects,
  listDeletedSessions,
  moveObservation,
  commitFolderImport,
  getFavorites,
  syncSessionSubFrames,
  syncObjectSubFrames,
  deleteSessionSubFrames,
  reclassifyObject,
  getSessionTelescopeId,
  getObjectPrimaryTelescopeId,
  setFavorite,
  getImageFavorites,
  setImageFavorite,
  moveImageFavorites,
  getAllLibraryImages,
  invalidateAllImagesCache,
  createManualObservation,
  ObjectDeletedError,
  getGalleryImageRow,
  forgetGalleryImage,
  isMissingLibraryPicture,
  setAutoGalleryImage,
  clearAutoGalleryImage,
  setGalleryImage,
  setGalleryImageUserChosen,
  getGalleryCrop,
  setGalleryCrop,
  setProcessingStatus,
  isCatalogSourceSentinel,
  isBuiltinArtSentinel,
  parseBuiltinArtTheme,
  parseBuiltinArtSentinel,
  ensureBuiltinArtFile,
  BUILTIN_ART_IDS,
  findFallbackObservationImage,
  getStackedImages,
  getImportHistory,
  getSessionImage,
  setSessionImage,
  getProcessedImages,
  getAllProcessedImagesForObject,
  getProcessedImageRecord,
  addProcessedImage,
  replaceProcessedImageFile,
  setProcessedImageNotes,
  setProcessedImagePublication,
  restoreProcessedFileVersion,
  deleteProcessedImage,
  dropMissingProcessedImages,
  getProcessedImageFile,
  isRenderableProcessedName,
  isFitsProcessedName,
  isStoredOnlyProcessedName,
  processedImageMimeType,
  createProcessingRun,
  getProcessingRun,
  getProcessingRunsForObject,
  getProjectArchivesForObject,
  addProjectArchive,
  deleteProjectArchive,
  getProjectArchivePath,
  getProjectArchiveRecord,
  isProjectArchiveName,
  projectArchiveMimeType,
  getObjectFolderName,
  scanImportFolder,
  LIBRARY_OBJECT_FILTERS,
  resolveObjectImagePath,
  objectThumbnailDiskCacheKey,
  fileThumbnailDiskCacheKey,
} from '../lib/localLibrary.js';
import { extractVariantLabel, variantGroupKey } from '../lib/library/variants.js';
import { parseGalleryCrop, cropRegion } from '../lib/library/galleryCrop.js';
import { readArchiveContents, findArchiveEntry, previewMimeType, MAX_PREVIEW_BYTES } from '../lib/library/processingArchiveContents.js';
import { openZipEntryStream, isReadableEntry, ZipFormatError, type ZipEntry } from '../lib/library/zipReader.js';
import { getArchiveDir, listArchivedFolders, listArchiveScopes } from '../lib/library/archiveFolders.js';
import { listCalibrationLibrary, findCalibrationBundle, calibrationBundleName, deleteCalibrationBundle, resolveFrameType } from '../lib/library/calibrationScan.js';
import {
  isAttachableCalibrationType,
  attachCalibrationBundle,
  detachCalibrationBundle,
  findAttachmentsForBundle,
  listAttachmentsForObject,
  resolveAttachmentsForSession,
  detachCalibrationBundleEverywhere,
} from '../lib/library/calibrationAttachments.js';
import { stmts as objectStmts, resolveContainedObjectDir } from '../lib/library/objects.js';
import { stageUploadDestPath } from '../lib/library/uploadPath.js';
import { maxUploadBytes } from '../lib/library/chunkedUploads.js';
import {
  IMPORT_TMP_BASE,
  UPLOAD_INCOMING_DIR,
  isValidTmpId,
  purgeImportTmpSession,
  stagedRootFor,
  checkFreeSpace,
  isImportStagingBase,
} from '../lib/library/importStaging.js';
import {
  getCaptureInfoForObject,
  summarizeSessionCapture,
  type CaptureInfoRow,
  type SessionCaptureSummary,
} from '../lib/library/captureInfo.js';
import { appendNote } from '../lib/notes.js';
import { hasCachedCatalogImage, fovForEntry, prefetchObjectWiki, prefetchObjectHubble } from '../lib/catalogPrefetch.js';
import { prefetchSkyImage } from '../lib/skyImage.js';
import { getById as getDsoById } from '../lib/dsoCatalog.js';
import { caldwellToNgcId } from '../lib/caldwellCatalog.js';
import { resolveCanonicalId } from '../lib/catalogAliases.js';
import { listDesignationRedirects, setDesignationRedirect, deleteDesignationRedirect } from '../lib/library/designationRedirects.js';
import { getSettingsData, getProfileById } from '../lib/telescopes.js';
import {
  scanSource, commitSource, rescanSource, deleteSource, updateSource, summarizeSources,
  assertLinkableRoot, LinkSourceError,
  LinkedDeleteError, getLinkedFileRow, getLinkedFileRows, deleteLinkedFilesFromDisk, summarizeLinkedFiles,
} from '../lib/library/librarySources.js';
import type { AttributionOverride } from '../lib/library/treeAttribution.js';
import { queryString, contentDispositionHeader } from '../lib/queryHelpers.js';

// Multer: temp-disk storage for file uploads.
// Filename is derived from a UUID rather than originalname so two rapid uploads
// in the same millisecond can't collide and so an originalname containing
// control characters or path-confusing tokens (`:` on Windows, NUL bytes, etc.)
// can't break the rename. Original name is preserved through multer's
// `file.originalname` and used downstream when distributing into the library.
// fileFilter: only allow extensions we actually ingest. Anything else is a
// caller error and shouldn't squat 200 MB of disk waiting for cleanup. This
// is a coarse pre-filter only — whether a video/thumbnail/etc. actually gets
// imported is still decided by classifyImportFile (importFilter.ts) once the
// staged upload reaches /import/scan, same as a folder import.
const ALLOWED_UPLOAD_EXTS = new Set([
  '.fit', '.fits', '.fts',
  '.jpg', '.jpeg', '.png', '.tif', '.tiff',
  '.avi', '.mp4', '.mov',
]);

const upload = multer({
  defParamCharset: 'utf8', // filenames arrive as UTF-8; multer's default (latin1) garbles them
  storage: multer.diskStorage({
    // Not os.tmpdir(): that is often another volume (Docker, an external data drive), which turns every file
    // into a second copy.
    destination: (_req, _file, cb) => {
      fs.mkdir(UPLOAD_INCOMING_DIR, { recursive: true }, err => cb(err, UPLOAD_INCOMING_DIR));
    },
    filename: (_req, _file, cb) => cb(null, `nebulis_upload_${randomUUID()}`),
  }),
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_UPLOAD_EXTS.has(ext)) {
      log.warn({ ext, filename: file.originalname }, '[upload-temp] rejected unsupported file type');
      debugLog('upload', `rejected file — unsupported extension: ${ext || '(none)'} (${file.originalname})`);
      cb(new Error(`Unsupported file type: ${ext || '(no extension)'}`));
      return;
    }
    cb(null, true);
  },
  limits: {
    // 2 GB per file. Lucky-imaging video files can exceed 1 GB, so we keep
    // headroom for those. This path never buffers the file in memory: multer's
    // diskStorage streams the upload to a temp file, and distribution into the
    // library uses rename/copyFile (OS-level). The cap is a sanity bound on
    // per-file temp-disk usage, not a memory guard. (The in-memory Buffer paths
    // are the SMB telescope import and the 200 MB /manual-observations route.)
    fileSize: 2 * 1024 * 1024 * 1024,
    fieldSize: 50 * 1024 * 1024, // 50 MB — relativePaths JSON can be several MB for large folders
  },
});

const router = Router();

/** Moves the object's projects on the board; the work itself is done, so a failure here only logs. */
function advanceProjects(objectId: string, to: WorkStage): void {
  void advanceObjectProjects(objectId, to).catch(err => log.warn({ err, objectId, to }, '[library] could not move the projects on the board'));
}

/**
 * True (after answering 409) when an import, an archive run, a restore or a linked scan holds the library. The moves
 * and single-file deletes below are synchronous, so they cannot interleave with one another, but they can run between
 * the awaits of one of those operations and rewrite the rows or files it is working on.
 */
function refuseWhileLibraryBusy(res: Response, action: string): boolean {
  if (!getImportStatus().running && !isLibraryBusy()) return false;
  sendImportBusy(res, `An import is running. Wait for it to finish, then ${action}.`);
  return true;
}

let lastDelete: Promise<void> = Promise.resolve();

/**
 * Runs a delete that takes a while, holding the library so nothing writes to the folders it is removing. Deletes wait
 * for each other instead of being refused: the web app asks for several objects' sub-frames at once. 409 when anything
 * else holds the library.
 */
function runDelete(res: Response, work: () => Promise<void>): Promise<void> {
  const run = lastDelete.then(async () => {
    if (refuseWhileLibraryBusy(res, 'delete')) return;
    const release = acquireLibraryLock('delete');
    if (release === null) {
      sendImportBusy(res, 'An import is running. Wait for it to finish, then delete.');
      return;
    }
    try {
      await work();
    } catch (err) {
      if (err instanceof LinkedDeleteError) {
        res.apiError(err.code === 'LINKED_SOURCE_UNAVAILABLE' ? 409 : 500, err.code, err.message);
        return;
      }
      res.apiError(500, 'DELETE_FAILED', err instanceof Error ? err.message : 'Delete failed');
    } finally {
      release();
    }
  });
  lastDelete = run.catch(() => {});
  return run;
}

/** 409 for a request that could not take the shared library lock. */
function sendImportBusy(res: Response, importMessage: string): void {
  const refusal = libraryBusyRefusal(importMessage);
  res.apiError(409, refusal.code, refusal.message, refusal.work ? { work: refusal.work } : undefined);
}

// ─── Library write guard ─────────────────────────────────────────────────────
// Block anything that writes to the library while it is being moved, or while
// its drive is disconnected. Reads (GET/HEAD) always pass so the UI can still
// browse cached data and show a reconnect prompt. Every library-mutating route
// here uses a non-GET method, so guarding on method is sufficient.
router.use(async (req: Request, res: Response, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  if (isLibraryMigrating()) {
    res.apiError(503, 'LIBRARY_MIGRATING', 'The library is being moved to a new location. Try again once the move finishes.');
    return;
  }
  if (!(await isLibraryAvailable())) {
    res.apiError(503, 'LIBRARY_UNAVAILABLE', 'Your library drive is not connected. Reconnect it and try again.');
    return;
  }
  next();
});

/**
 * Fails fast with 503 if the library is unreachable right now, for GET routes
 * that read actual file bytes/listings off disk (thumbnails, downloads,
 * processed images, sub-frame listings) rather than just cached DB metadata.
 * The write-guard above intentionally exempts GET/HEAD so the UI can still
 * browse cached data while disconnected — but a route that goes on to call
 * fs.*Sync against a stale network-mounted library has no such exemption:
 * the sync call blocks the whole Node event loop until the OS's SMB client
 * gives up, which can hang the entire server, not just this one request (see
 * the isLibraryAvailable()/purgeJunkFiles() incident writeup in
 * libraryPath.ts and housekeeping.ts). isLibraryAvailable() itself is
 * timeout-bounded, so this check resolves in well under LIBRARY_IO_TIMEOUT_MS
 * even against a wedged share. Call at the top of a handler, before any fs
 * work, and `return` if it resolves false.
 */
async function requireLibraryReachable(res: Response): Promise<boolean> {
  if (isLibraryMigrating()) {
    res.apiError(503, 'LIBRARY_MIGRATING', 'The library is being moved to a new location. Try again once the move finishes.');
    return false;
  }
  if (!(await isLibraryAvailable())) {
    res.apiError(503, 'LIBRARY_UNAVAILABLE', 'Your library drive is not connected. Reconnect it and try again.');
    return false;
  }
  return true;
}

/**
 * Map a failed `withTimeout(fs.*)` guard onto a response. A real ENOENT is a
 * 404; a {@link TimeoutError} means the disk is slow or wedged right now (a
 * burst of cold thumbnail renders saturating the threadpool is the common
 * cause), which is transient, so answer 503 + Retry-After and let the client
 * try again rather than caching a "missing image".
 */
function respondFsGuardError(res: Response, err: unknown): void {
  if (err instanceof TimeoutError) {
    res.status(503).set('Retry-After', '2').type('text/plain').send('Library is busy, retry shortly');
  } else {
    res.status(404).type('text/plain').send('Not found');
  }
}

// ─── Zod schemas ─────────────────────────────────────────────────────────────

const SessionTelescopeBodySchema = z.object({
  telescopeId: z.string().min(1, 'telescopeId is required'),
});

const SessionOpticsBodySchema = z.object({
  /** A configuration of the session's telescope, or null to let the FITS
   *  focal length decide again. Omitted changes nothing (see the route). */
  opticalConfigId: z.string().min(1).nullable().optional(),
});

const SessionSiteBodySchema = z.object({
  siteId: z.string().nullable().optional().transform(v => v ?? null),
});

const ReclassifyBodySchema = z.object({
  targetCatalogId: z.string().min(1, 'targetCatalogId is required'),
  remember: z.boolean().optional().default(true),
});

// Folder-import wizard: scan a folder (dry run) then commit an edited plan.
const FolderScanBodySchema = z.object({
  rootPath: z.string().min(1, 'rootPath is required'),
  importSubFrames: z.boolean().optional(),
  importFits: z.boolean().optional(),
  archiveAllFiles: z.boolean().optional(),
  // Mirrors FolderCommitBodySchema's telescopeId — resolved to a kind so the
  // scan can descend into the vendor base path (Astronomy, MyWorks, ...)
  // exactly as commitFolderImport does, so the two phases keep agreeing.
  telescopeId: z.string().nullable().optional(),
});

const FolderCommitObjectSchema = z.object({
  folderName: z.string().min(1),
  skip: z.boolean().optional(),
  targetObjectId: z.string().min(1),
  targetFolderName: z.string().min(1),
  // null = drop those files; a YYYY-MM-DD string = assign/merge. The web wizard's cleared date field sends '',
  // which drops them too.
  sessionMap: z.record(z.string(), z.string()
    .refine(v => v === '' || isPlausibleCalendarDate(v), 'That night is not a date on the calendar')
    .nullable()),
});

const FolderCommitBodySchema = z.object({
  rootPath: z.string().min(1, 'rootPath is required'),
  objects: z.array(FolderCommitObjectSchema).min(1, 'No objects to import'),
  importSubFrames: z.boolean().optional(),
  importFits: z.boolean().optional(),
  archiveAllFiles: z.boolean().optional(),
  telescopeId: z.string().nullable().optional(),
  opticalConfigId: z.string().nullable().optional(),
});

const MoveObservationBodySchema = z.object({
  toObjectId: z.string().min(1, 'toObjectId is required'),
});

const SubframesBodySchema = z.object({
  dates: z.array(z.string()).min(1, 'dates must be a non-empty array'),
  filters: z.array(z.string()).optional(),
  // Leave out the sub-frames that are not kept: the user's keep / reject call, else a frame graded bad by Frame
  // Analysis. Frames not measured yet have no grade against them, so they go in.
  keptOnly: z.boolean().optional(),
  // Matches `/sessions?includeVariants=true` and `/download/objects/:objectId?includeVariants=true`:
  // a mosaic/Ha/etc. variant's sub-frames live in that variant's own object
  // folder, not the base object's, so combining "all of M31" requires pulling
  // dates from every variant folder in the family.
  includeVariants: z.boolean().optional(),
  // The file list only: give each file the folder of its rig set (`rig`, e.g. `RIG_Askar-91F`) when the stacking plan
  // splits the object into several, so a file-by-file download lays the rigs apart as the stacking export does.
  byRig: z.boolean().optional(),
  // When true, every sub-frame is flattened into a single `<objectFolder>/lights/`
  // directory inside the zip instead of keeping the per-session / per-variant
  // folder structure. Makes the archive drop-in ready for Siril's sequence
  // conversion, which wants all lights in one folder.
  sirilLayout: z.boolean().optional(),
});

const GalleryCropBodySchema = z.object({
  crop: z.object({ x: z.number(), y: z.number(), zoom: z.number(), rotated: z.boolean().optional() }).nullable().optional().transform(v => v ?? null),
});

const GalleryImageBodySchema = z.object({
  imagePath: z.string().nullable().optional(),
  // "Automatic": clear the user's choice so the object follows the gallery
  // source setting again. Additive; web keeps sending plain imagePath bodies.
  auto: z.boolean().optional(),
});

const SessionImageBodySchema = z.object({
  imagePath: z.string().nullable().optional(),
});

const ImageFavoriteBodySchema = z.object({
  imagePath: z.string().min(1, 'imagePath is required'),
});

// /library/all-images supports optional offset/limit pagination. Both fields
// arrive as query strings and may be absent. We coerce, clamp, and let the
// gallery helper apply defaults so we never 4xx on out-of-range values.
const AllImagesQuerySchema = z.object({
  limit: z.coerce.number().int().optional(),
  offset: z.coerce.number().int().optional(),
});

// ─── Library index ───────────────────────────────────────────────────────────

/** How the library index stands: folders indexed, files and files missing, when each kind of pass last ran. */
router.get('/index-status', (_req: Request, res: Response) => {
  res.apiSuccess(getLibraryIndexStatus());
});

/** The files behind the status card's "Missing files" count, so a person can see which ones the index lost. */
router.get('/missing-files', (req: Request, res: Response) => {
  const limit = Number.parseInt(queryString(req.query.limit) ?? '', 10);
  res.apiSuccess(listMissingFiles(Number.isFinite(limit) ? limit : undefined));
});

/**
 * Rescan the library against the disk now: a full pass that ignores folder modification times, for a library on a
 * network share or files changed behind the app's back. Returns at once; the pass runs in the background.
 */
router.post('/rescan', requireAdmin, (_req: Request, res: Response) => {
  if (isLibraryBusy()) {
    const refusal = libraryBusyRefusal('An import is running');
    res.apiError(409, refusal.code, refusal.message);
    return;
  }
  void reconcileLibraryIndex({ full: true, reason: 'rescan' })
    .then(summary => { if (summary.result === 'ok') healAllSessions(); })
    .catch(() => undefined);
  res.apiSuccess({ started: true, status: { ...getLibraryIndexStatus(), running: true } });
});

// ─── Import ──────────────────────────────────────────────────────────────────

/**
 * Trigger a manual import.
 *  - { telescopeId }                         → all objects on that telescope
 *  - { objectId, telescopeId }               → that object on that telescope
 *  - ?all=1 or no telescopeId given          → every auto-import-enabled telescope, sequentially
 */
router.post('/import', requireAdmin, (req: Request, res: Response) => {
  const parsed = ImportBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const { objectId, all } = parsed.data;
  let { telescopeId } = parsed.data;

  // objectId without an explicit telescopeId used to always fail with "no
  // telescope was selected" — fall back to the object's primaryTelescopeId
  // instead, same lookup pattern as getSessionTelescopeId for per-session
  // sync routes. Only objects with no attributed telescope at all (never
  // imported, or imported through a telescope-less path) get rejected.
  if (objectId && !telescopeId) {
    telescopeId = getObjectPrimaryTelescopeId(objectId) ?? undefined;
    if (!telescopeId) {
      res.apiError(
        422,
        'NO_TELESCOPE',
        `"${objectId}" has no telescope to sync from yet. Select a telescope in Settings, Hardware, or sync a session for this object first.`,
      );
      return;
    }
  }

  const importAll = req.query.all === '1' || all === true || !telescopeId;

  log.info(
    { telescopeId: telescopeId ?? null, objectId: objectId ?? null, all: importAll },
    '[import] Import triggered manually%s%s',
    telescopeId ? ` for telescope ${telescopeId}` : '',
    objectId ? ` object ${objectId}` : '',
  );

  if (!claimImportLock()) {
    sendImportBusy(res, 'An import is already in progress');
    return;
  }

  // Run in background — don't await. Lock already claimed above. Each branch
  // logs its own completion: unlike the scheduled auto-import tick, nothing
  // else confirms server-side that a manually-triggered run actually finished
  // and what it did.
  if (importAll && !objectId) {
    runAllTelescopesImport().catch(err => {
      console.error('Import error:', err.message);
    });
  } else {
    runImport(objectId, undefined, { telescopeId, manual: true })
      .then(() => {
        const status = getImportStatus();
        log.info(
          { telescopeId: status.telescopeId, telescopeName: status.telescopeName, filesDone: status.filesDone, skipped: status.skippedFiles, objects: status.objectsDone, error: status.error ?? null },
          '[import] Manual import completed',
        );
      })
      .catch(err => {
        console.error('Import error:', err.message);
      });
  }

  res.apiSuccess({
    started: true,
    objectId: objectId || null,
    telescopeId: telescopeId || null,
    all: importAll,
  });
});

/**
 * The American spelling next to the British one that apps already installed read. Both carry the same value; delete `cancelled` once no
 * installed app reads it.
 */
function withCanceled<T extends { cancelled: boolean }>(entry: T): T & { canceled: boolean } {
  return { ...entry, canceled: entry.cancelled };
}

/** Get the current import status. */
router.get('/import/status', (_req: Request, res: Response) => {
  res.apiSuccess(withCanceled(getImportStatus()));
});

const CancelImportBodySchema = z.object({
  runId: z.string().optional(),
});

router.post('/import/cancel', requireAdmin, (req: Request, res: Response) => {
  // Body is optional — omitting runId keeps the generic "cancel whatever is
  // running" behavior for the main cancel button.
  const bodyParsed = CancelImportBodySchema.safeParse(req.body ?? {});
  // `cancelled` says whether a run was actually asked to stop. A runId that no longer matches (the
  // run already ended, or another one took over) answers false instead of claiming success.
  const matched = cancelImport(bodyParsed.success ? bodyParsed.data.runId : undefined);
  res.apiSuccess({ cancelled: matched });
});

/** Get paginated sync history: runs that imported new files, failed, or were
 *  explicitly triggered by the user (even if they found nothing new). A
 *  routine scheduled tick that finds nothing new stays hidden. */
router.get('/import/history', (req: Request, res: Response) => {
  // Whole numbers only: SQLite reads a negative LIMIT as "no limit" and rejects a fractional one.
  const rawLimit = Math.floor(Number(req.query.limit));
  const rawOffset = Math.floor(Number(req.query.offset));
  const limit = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, 50) : 10;
  const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
  const history = getImportHistory(limit, offset);
  res.apiSuccess({ ...history, entries: history.entries.map(withCanceled) });
});

/**
 * Sync FITS files for a specific session from the telescope.
 * Works even if syncEnabled is globally disabled.
 *
 * Previously gated on `isTelescopeOnline()` — that flag tracked the result of
 * the last *cached* SMB call and stayed stuck false long after recovery,
 * causing false "Telescope is not reachable" rejections. The actual SMB
 * call inside `runImport` will surface real connection errors via
 * `importStatus.error`, so the gate did nothing useful and was wrong half
 * the time.
 */
router.post('/objects/:objectId/sessions/:date/sync', requireAdmin, (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const date = String(req.params.date);

  if (!claimImportLock()) {
    sendImportBusy(res, 'An import is already in progress');
    return;
  }

  // Re-syncing this session must hit the telescope that captured it, not
  // whichever scope is currently "active" — otherwise an old S30 session
  // would silently re-pull from the S50 (or fail because the hostname differs).
  const telescopeId = getSessionTelescopeId(objectId, date) ?? undefined;
  log.info(
    { objectId, date, telescopeId: telescopeId ?? null },
    '[session-sync] Syncing FITS for %s session %s on telescope %s',
    objectId, date, telescopeId ?? 'unknown',
  );
  runImport(objectId, date, { telescopeId, manual: true }).catch(err => {
    console.error('Session sync error:', err.message);
  });

  res.apiSuccess({ started: true, objectId, date, telescopeId: telescopeId ?? null });
});

/**
 * `force` on a sub-frame sync asks for every frame again, even one already on disk, which is the only
 * way to replace a copy whose bytes are wrong. The web app sends it as a JSON body; a script can add
 * `?force=1`.
 */
function wantsForceRedownload(req: Request): boolean {
  const flag = req.query.force;
  return req.body?.force === true || flag === '1' || flag === 'true';
}

/**
 * Sync only raw sub-frame (.fit/.fits) files for a specific session.
 * Only downloads files from the _sub companion folder that match the session date.
 *
 * No pre-flight reachability gate — the global `isTelescopeOnline()` flag is
 * driven by cached SMB calls and stays stuck false after a transient blip
 * even when the scope is fine. Real SMB errors surface through
 * `importStatus.error` instead, so the modal shows the actual problem
 * (wrong host, auth failure, missing _sub folder, etc.).
 */
router.post('/objects/:objectId/sessions/:date/sync-subframes', requireAdmin, (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const date = String(req.params.date);

  if (!claimImportLock()) {
    sendImportBusy(res, 'An import is already in progress');
    return;
  }

  // Same reasoning as the FITS sync route above — pin to the originating scope.
  const telescopeId = getSessionTelescopeId(objectId, date) ?? undefined;
  // A forced run fetches every frame again even when a file of the right size is already there. Two
  // frames off the same sensor differ only in their pixels, so nothing that compares names and
  // lengths can tell a wrong copy from a right one; only the user can say "these again". The
  // sub-frame panel asks before setting it, and a failed transfer still leaves the old copy in place
  // (see writeFileIntoLibrary's `.tmp` + rename), so it is never destructive.
  const forceRedownload = wantsForceRedownload(req);
  log.info(
    { objectId, date, telescopeId: telescopeId ?? null, forceRedownload },
    '[subframe-sync] Syncing sub-frames for %s session %s on telescope %s',
    objectId, date, telescopeId ?? 'unknown',
  );
  syncSessionSubFrames(objectId, date, {
    ...(telescopeId ? { telescopeId } : {}),
    ...(forceRedownload ? { forceRedownload } : {}),
  }).catch(err => {
    console.error('Sub-frame sync error:', err.message);
  });

  res.apiSuccess({ started: true, objectId, date, telescopeId: telescopeId ?? null });
});

/**
 * Sync raw sub-frames for every session of one object, in one pass. Runs the
 * per-session sync above once per night (each night against the telescope that
 * captured it), so the user does not have to open each observation and sync it
 * by hand. Same no-reachability-gate reasoning as the per-session route.
 */
router.post('/objects/:objectId/sync-subframes', requireAdmin, (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);

  if (!claimImportLock()) {
    sendImportBusy(res, 'An import is already in progress');
    return;
  }

  log.info({ objectId }, '[subframe-sync] Syncing sub-frames for every night of %s', objectId);
  const forceRedownload = wantsForceRedownload(req);
  syncObjectSubFrames(objectId, forceRedownload ? { forceRedownload } : undefined).catch(err => {
    console.error('Object sub-frame sync error:', err.message);
  });

  res.apiSuccess({ started: true, objectId });
});

/**
 * The redirects "Reclassify → remember" has recorded: a designation that future imports file under another object. Listed so
 * they can be reviewed, pointed somewhere else, or removed.
 */
router.get('/redirects', (_req: Request, res: Response) => {
  res.apiSuccess({ redirects: listDesignationRedirects() });
});

const RedirectBodySchema = z.object({ targetObjectId: z.string().trim().min(1, 'targetObjectId is required') });

router.put('/redirects/:designation', requireAdmin, (req: Request, res: Response) => {
  const parsed = RedirectBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(400, 'BAD_REQUEST', parsed.error.issues[0]?.message ?? 'targetObjectId is required');
    return;
  }
  setDesignationRedirect(String(req.params.designation), resolveCanonicalId(parsed.data.targetObjectId), req.userId ?? undefined);
  res.apiSuccess({ redirects: listDesignationRedirects() });
});

router.delete('/redirects/:designation', requireAdmin, (req: Request, res: Response) => {
  deleteDesignationRedirect(String(req.params.designation));
  res.apiSuccess({ redirects: listDesignationRedirects() });
});

/**
 * Reclassify an object to a different catalog identity (Object Detail →
 * "..." → Reclassify), for when a target's designation was ambiguous or
 * mis-picked on import. Renames or merges depending on whether the target
 * catalog id already has a library object. A merge also moves the source
 * folder's files into the destination's folder; the response says how many
 * moved and how many had to stay because they would have overwritten a file.
 */
router.post('/objects/:objectId/reclassify', requireAdmin, (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const bodyParsed = ReclassifyBodySchema.safeParse(req.body);
  if (!bodyParsed.success) {
    res.apiError(400, 'BAD_REQUEST', bodyParsed.error.issues[0]?.message ?? 'targetCatalogId is required');
    return;
  }
  const { targetCatalogId, remember } = bodyParsed.data;
  // A merge moves folders and rekeys rows; an import holding a stale index snapshot would write the old object back.
  if (refuseWhileLibraryBusy(res, 'reclassify this object')) return;
  try {
    const result = reclassifyObject(objectId, targetCatalogId, { remember, userId: req.userId ?? null });
    log.info(
      { objectId, targetCatalogId, mode: result.mode, newObjectId: result.objectId },
      '[reclassify] %s → %s (%s)', objectId, result.objectId, result.mode,
    );
    res.apiSuccess(result);
  } catch (err) {
    res.apiError(400, 'RECLASSIFY_FAILED', err instanceof Error ? err.message : 'Reclassify failed');
  }
});

/**
 * Reassign a session to a different telescope. The session is identified by
 * (objectId, date) since librarySessions uses that compound key — there's no
 * surrogate session id to pass.
 */
router.put('/objects/:objectId/sessions/:date/telescope', requireAdmin, (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const date = String(req.params.date);
  const bodyParsed = SessionTelescopeBodySchema.safeParse(req.body);
  if (!bodyParsed.success) {
    res.apiError(400, 'BAD_REQUEST', bodyParsed.error.issues[0]?.message ?? 'telescopeId is required');
    return;
  }
  const { telescopeId } = bodyParsed.data;
  const updated = reassignSessionTelescope(objectId, date, telescopeId);
  if (!updated) {
    res.apiError(404, 'NOT_FOUND', 'Session not found');
    return;
  }
  res.apiSuccess({ updated: true, telescopeId });
});

/**
 * Set which optical configuration of its telescope shot a session (e.g. the
 * reducer rather than native), or `null` to go back to the configuration
 * matched from the FITS focal length. See lib/library/sessionOptics.ts.
 */
router.put('/objects/:objectId/sessions/:date/optics', requireAdmin, (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const date = String(req.params.date);
  const parsed = SessionOpticsBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(400, 'BAD_REQUEST', parsed.error.issues[0]?.message ?? 'opticalConfigId is required (or null)');
    return;
  }
  // Omitted is not null: a client whose encoder drops a nil optional is not
  // asking to clear the user's choice, so report what is set and change nothing.
  if (parsed.data.opticalConfigId === undefined) {
    const current = getSessionOpticalConfig(objectId, date);
    if (current === undefined) {
      res.apiError(404, 'NOT_FOUND', 'Session not found');
      return;
    }
    res.apiSuccess({ updated: false, opticalConfigId: current });
    return;
  }
  const result = setSessionOptics(objectId, date, parsed.data.opticalConfigId);
  if (result === 'not_found') {
    res.apiError(404, 'NOT_FOUND', 'Session not found');
    return;
  }
  if (result === 'wrong_telescope') {
    res.apiError(422, 'VALIDATION_ERROR', "That configuration does not belong to this session's telescope");
    return;
  }
  res.apiSuccess({ updated: true, opticalConfigId: parsed.data.opticalConfigId });
});

/**
 * Reassign a session to a different observing site. `siteId: null` clears the
 * tag (resolves back to the default site). Nulls the session's cached weather
 * — it was fetched at the old site's coordinates — and refetches it at the
 * new coordinates for just this session before responding. The client
 * invalidates its cached observation as soon as this responds, so if that
 * refetch were only fired in the background (as it used to be), the
 * observation would come back with `weather: null` and the Conditions card
 * would vanish from the Details tab until the next full reload.
 */
router.put('/objects/:objectId/sessions/:date/site', requireAdmin, async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const date = String(req.params.date);
  const bodyParsed = SessionSiteBodySchema.safeParse(req.body);
  if (!bodyParsed.success) {
    res.apiError(400, 'BAD_REQUEST', bodyParsed.error.issues[0]?.message ?? 'siteId is required (or null)');
    return;
  }
  const { siteId } = bodyParsed.data;
  if (siteId !== null && !getSite(siteId)) {
    res.apiError(404, 'SITE_NOT_FOUND', 'Observing site not found');
    return;
  }
  const updated = reassignSessionSite(objectId, date, siteId);
  if (!updated) {
    res.apiError(404, 'NOT_FOUND', 'Session not found');
    return;
  }
  await backfillSingleSessionWeather(objectId, date).catch(err =>
    // objectId is request-controlled; keep it out of the format-string position
    // (console.warn applies %-substitution to its first argument) and pass it
    // as a plain %s argument instead, so a value containing its own %-specifiers
    // can't be misinterpreted as formatting directives.
    console.warn('[library] Weather re-backfill after site retag failed for %s:', objectId, err instanceof Error ? err.message : err),
  );
  res.apiSuccess({ updated: true, siteId });
});

/**
 * Folder-import wizard, phase 1: scan a folder and return the import plan
 * (objects, catalog matches, derived sessions, unsorted files). Read-only —
 * copies nothing and does not claim the import lock.
 */
/**
 * Client-side breadcrumb sink for the manual (browser) folder-upload flow.
 * The debug log is otherwise server-only, so a browser-side stall (the exact
 * failure mode where an upload spins forever) leaves no trace. The Import modal
 * posts short one-line events here — files selected, per-batch progress, final
 * error — which land in the same debug log next to the server's own lines.
 * A no-op unless debug logging is active, so it costs nothing in normal use.
 */
const ClientDebugEventSchema = z.object({ message: z.string().min(1).max(500) });
router.post('/import/debug-event', requireAdmin, (req: Request, res: Response) => {
  if (!isDebugLoggingEnabled()) {
    res.apiSuccess({ logged: false });
    return;
  }
  const parsed = ClientDebugEventSchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(400, 'INVALID_EVENT', 'message is required (max 500 chars)');
    return;
  }
  const oneLine = parsed.data.message.replace(/[\r\n]+/g, ' ').slice(0, 500);
  debugLog('import:client', oneLine);
  res.apiSuccess({ logged: true });
});

router.post('/import/scan', requireAdmin, async (req: Request, res: Response) => {
  const parsed = FolderScanBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(400, 'MISSING_PATH', parsed.error.issues[0]?.message ?? 'rootPath is required');
    return;
  }
  const { rootPath, importSubFrames, importFits, archiveAllFiles, telescopeId } = parsed.data;
  if (!fs.existsSync(rootPath) || !fs.statSync(rootPath).isDirectory()) {
    res.apiError(400, 'INVALID_PATH', `Folder not found or not a directory: ${rootPath}`);
    return;
  }
  if (isImportStagingBase(rootPath)) {
    res.apiError(400, 'INVALID_PATH', 'That folder is Nebulis\'s own upload staging area. Choose the folder that holds your images.');
    return;
  }
  try {
    const overrides: Record<string, unknown> = {};
    if (importSubFrames !== undefined) overrides.importSubFrames = importSubFrames;
    if (importFits !== undefined) overrides.importFits = importFits;
    if (archiveAllFiles !== undefined) overrides.archiveAllFiles = archiveAllFiles;
    const scanSettings = Object.keys(overrides).length > 0
      ? { ...getSettingsData(), ...overrides }
      : getSettingsData();
    const scanProfile = telescopeId ? getProfileById(telescopeId) : null;
    debugLog('import:folder-scan',
      `Manual folder scan: ${rootPath}  |  effective settings → ` +
      `JPG:${scanSettings.importJpg !== false} FITS:${scanSettings.importFits !== false} ` +
      `Thumbs:${scanSettings.importThumbnails !== false} Subs:${scanSettings.importSubFrames === true} ` +
      `Video:${scanSettings.importVideos === true} Archive-all:${scanSettings.archiveAllFiles === true}`);
    const scanResult = await scanImportFolder(rootPath, scanSettings, scanProfile?.kind, activeSiteTimeZone());
    debugLog('import:folder-scan',
      `Scan matched ${scanResult.totals.files} importable file(s) across ` +
      `${scanResult.totals.objects} object(s), ${scanResult.totals.sessions} session(s)` +
      `${scanResult.truncated ? ' (truncated: hit per-object file cap)' : ''}. ` +
      `Files classified as sub-frames are excluded unless "include sub-frames" is on.`);
    res.apiSuccess(scanResult);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Folder scan failed';
    res.apiError(500, 'SCAN_FAILED', message);
  }
});

/**
 * Folder-import wizard, phase 2: commit a reviewed plan. The folder is
 * re-walked and dates re-derived server-side, so the client only sends
 * decisions (object mapping, per-session final dates, skips), never paths to
 * trust. Runs in the background; progress shows on the shared import status.
 */
router.post('/import/commit', requireAdmin, (req: Request, res: Response) => {
  const parsed = FolderCommitBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid plan');
    return;
  }
  const plan = parsed.data;
  if (!fs.existsSync(plan.rootPath) || !fs.statSync(plan.rootPath).isDirectory()) {
    res.apiError(400, 'INVALID_PATH', `Folder not found or not a directory: ${plan.rootPath}`);
    return;
  }
  if (isImportStagingBase(plan.rootPath)) {
    res.apiError(400, 'INVALID_PATH', 'That folder is Nebulis\'s own upload staging area. Choose the folder that holds your images.');
    return;
  }
  if (!claimImportLock()) {
    sendImportBusy(res, 'An import is already in progress');
    return;
  }
  commitFolderImport(plan).catch(err => console.error('Folder commit error:', err.message));
  res.apiSuccess({ started: true, objects: plan.objects.filter(o => !o.skip).length });
});

// ── Linked folders: index a folder in place, copy nothing ───────────────────
// Every route is admin-only: it
// reads an arbitrary server-side path, like the folder picker it is paired with.

function linkSettings(body: { importSubFrames?: boolean; importFits?: boolean }): Record<string, unknown> {
  const overrides: Record<string, unknown> = {};
  if (body.importSubFrames !== undefined) overrides.importSubFrames = body.importSubFrames;
  if (body.importFits !== undefined) overrides.importFits = body.importFits;
  return Object.keys(overrides).length > 0 ? { ...getSettingsData(), ...overrides } : getSettingsData();
}

function sendLinkError(res: Response, err: unknown, fallbackCode: string): void {
  if (err instanceof LinkSourceError) {
    const status = err.code === 'LINKED_SOURCE_NOT_FOUND' ? 404 : err.code === 'ALREADY_LINKED' || err.code === 'ALREADY_IMPORTED' ? 409 : 400;
    res.apiError(status, err.code, err.message);
    return;
  }
  res.apiError(500, fallbackCode, err instanceof Error ? err.message : 'Linked folder request failed');
}

router.get('/sources', requireAdmin, async (_req: Request, res: Response) => {
  try {
    res.apiSuccess({ sources: await summarizeSources() });
  } catch (err) {
    sendLinkError(res, err, 'SOURCES_FAILED');
  }
});

router.post('/sources/scan', requireAdmin, async (req: Request, res: Response) => {
  const parsed = LinkScanBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(400, 'MISSING_PATH', parsed.error.issues[0]?.message ?? 'rootPath is required');
    return;
  }
  try {
    assertLinkableRoot(parsed.data.rootPath);
    res.apiSuccess(await scanSource(parsed.data.rootPath, linkSettings(parsed.data)));
  } catch (err) {
    sendLinkError(res, err, 'SCAN_FAILED');
  }
});

router.post('/sources', requireAdmin, async (req: Request, res: Response) => {
  const parsed = LinkCommitBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request');
    return;
  }
  const { rootPath, label, overrides } = parsed.data;
  const release = acquireLibraryLock('linked-scan');
  if (release === null) {
    sendImportBusy(res, 'An import is running. Wait for it to finish, then link the folder.');
    return;
  }
  try {
    const map = new Map<string, AttributionOverride>();
    for (const o of overrides ?? []) {
      map.set(o.dirPath, o.action === 'ignore' ? { action: 'ignore' } : { action: 'assign', objectId: normalizeCatalogId(o.objectId) });
    }
    const { importSubFrames, importFits, analyzeFrames, telescopeId, opticalConfigId } = parsed.data;
    res.apiSuccess(await commitSource(rootPath, linkSettings(parsed.data), {
      label,
      overrides: map,
      importOptions: { importSubFrames, importFits, analyzeFrames },
      refreshIntervalMin: parsed.data.refreshIntervalMin ?? null,
      telescopeId,
      opticalConfigId,
    }));
  } catch (err) {
    sendLinkError(res, err, 'LINK_FAILED');
  } finally {
    release();
  }
});

router.patch('/sources/:id', requireAdmin, (req: Request, res: Response) => {
  const parsed = LinkPatchBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request');
    return;
  }
  // Re-tagging nights must not interleave with a scan that is writing them.
  const retags = parsed.data.telescopeId !== undefined || parsed.data.opticalConfigId !== undefined;
  const release = retags ? acquireLibraryLock('linked-scan') : null;
  if (retags && release === null) {
    sendImportBusy(res, 'An import is running. Wait for it to finish, then change the telescope.');
    return;
  }
  try {
    res.apiSuccess(updateSource(String(req.params.id), parsed.data));
  } catch (err) {
    sendLinkError(res, err, 'UPDATE_FAILED');
  } finally {
    release?.();
  }
});

router.post('/sources/:id/rescan', requireAdmin, async (req: Request, res: Response) => {
  const release = acquireLibraryLock('linked-scan');
  if (release === null) {
    sendImportBusy(res, 'An import is running. Wait for it to finish, then rescan.');
    return;
  }
  try {
    res.apiSuccess(await rescanSource(String(req.params.id), getSettingsData(), { removeMissingNow: req.query.removeMissing === 'true' }));
  } catch (err) {
    sendLinkError(res, err, 'RESCAN_FAILED');
  } finally {
    release();
  }
});

router.delete('/sources/:id', requireAdmin, (req: Request, res: Response) => {
  // A scan of this folder that is under way would write its files back after they were removed.
  const release = acquireLibraryLock('linked-scan');
  if (release === null) {
    sendImportBusy(res, 'An import is running. Wait for it to finish, then unlink the folder.');
    return;
  }
  try {
    res.apiSuccess(deleteSource(String(req.params.id)));
  } catch (err) {
    sendLinkError(res, err, 'UNLINK_FAILED');
  } finally {
    release();
  }
});

/**
 * Folder-import wizard, preflight: does the staging volume have room for this
 * upload? Called with the total byte size of the picked folder before the
 * first batch goes out, so a doomed 125 GB upload is refused in the dialog
 * instead of filling the system drive and failing partway through.
 */
router.post('/import/preflight', requireAdmin, (req: Request, res: Response) => {
  const bytes = Number(req.body?.bytes);
  if (!Number.isFinite(bytes) || bytes < 0) {
    res.apiError(400, 'VALIDATION_ERROR', 'bytes must be a non-negative number');
    return;
  }
  const check = checkFreeSpace(IMPORT_TMP_BASE, bytes, 'to upload these files');
  res.apiSuccess({
    ok: check.ok,
    path: check.path,
    freeBytes: check.freeBytes,
    requiredBytes: check.requiredBytes,
    message: check.message,
  });
});

/**
 * Drop one upload session. The wizard calls this when it is dismissed
 * mid-upload, so an abandoned staging dir is reclaimed immediately instead of
 * waiting for the sweeper.
 */
router.delete('/import/temp/:tmpId', requireAdmin, (req: Request, res: Response) => {
  const tmpId = String(req.params.tmpId);
  if (!isValidTmpId(tmpId)) {
    res.apiError(400, 'INVALID_TMP_ID', 'Invalid upload session ID');
    return;
  }
  if (getImportStatus().running) {
    res.apiError(409, 'IMPORT_RUNNING', 'An import is running. Wait for it to finish.');
    return;
  }
  const result = purgeImportTmpSession(tmpId);
  res.apiSuccess(result);
});

/**
 * Folder-import wizard, pre-phase: accept an uploaded folder, reconstruct its
 * directory tree under a UUID temp dir, and return the path so the caller can
 * feed it straight into /import/scan → /import/commit.
 *
 * The client strips the top-level folder name from relative paths before
 * sending and passes it as `folderName`. The files then go one level down, in a
 * folder of that name, so the scan reads the same root it would have read on
 * disk: loose files are named for the folder the person chose, not for the
 * session's random id. A client that sends no name gets the session dir itself.
 */
router.post('/import/upload-temp', requireAdmin, (req: Request, res: Response, next) => {
  const contentLengthHeader = req.headers['content-length'];
  const contentMb = contentLengthHeader
    ? (parseInt(contentLengthHeader, 10) / (1024 * 1024)).toFixed(1)
    : 'unknown';

  // Per-batch space guard. The client preflights the whole upload before it
  // starts, but batches arrive over minutes and something else may eat the
  // disk in between, so each one is re-checked against what it declares. This
  // is what stops a long upload from consuming the last free byte on the
  // system drive: once free space drops under a batch plus headroom, the
  // upload fails with an explanation instead of filling the volume.
  const declaredBytes = contentLengthHeader ? parseInt(contentLengthHeader, 10) : NaN;
  // The check below measures this folder, and cannot measure one that does not exist yet.
  fs.mkdirSync(IMPORT_TMP_BASE, { recursive: true });
  if (Number.isFinite(declaredBytes)) {
    const space = checkFreeSpace(IMPORT_TMP_BASE, declaredBytes, 'to stage this upload');
    if (!space.ok) {
      log.warn({ declaredBytes, free: space.freeBytes, path: space.path }, '[upload-temp] refused: disk nearly full');
      res.apiError(507, 'INSUFFICIENT_STORAGE', space.message ?? 'Not enough free space to stage this upload.');
      return;
    }
  }

  req.__uploadStart = Date.now();
  req.__bytesReceived = 0;
  // Passive byte counter: does not put the stream in a competing flow — Node
  // dispatches each 'data' chunk to every registered listener, so this runs
  // alongside (not instead of) busboy's own consumption below. Its only job
  // is to tell us, if busboy later throws "Unexpected end of form", whether
  // the client actually sent fewer bytes than it declared (real truncation)
  // or sent everything it declared but busboy still couldn't find the
  // closing boundary (a Content-Type/boundary mismatch instead).
  req.on('data', (chunk: Buffer) => { req.__bytesReceived = (req.__bytesReceived ?? 0) + chunk.length; });
  req.on('aborted', () => {
    log.warn({ contentLengthHeader, bytesReceived: req.__bytesReceived }, '[upload-temp] request aborted mid-stream');
  });
  log.info({
    method: req.method,
    url: redactUrl(req.url),
    contentMb,
    contentLengthHeader,
    contentType: req.headers['content-type'],
  }, '[upload-temp] upload started');
  debugLog('upload', `upload started — Content-Length: ${contentMb} MB (${contentLengthHeader ?? 'unknown'} bytes)`);
  next();
}, upload.array('files', 100_000), async (req: Request, res: Response) => {
  const files = Array.isArray(req.files) ? req.files : undefined;
  if (!files || files.length === 0) {
    res.apiError(400, 'NO_FILES', 'No files uploaded');
    return;
  }

  let relativePaths: string[] = [];
  try {
    if (req.body?.relativePaths) relativePaths = JSON.parse(req.body.relativePaths);
  } catch { /* fall back to filename */ }

  // Each file's original modified time, parallel to `relativePaths`. Optional: an older client omits it.
  let lastModified: unknown[] = [];
  try {
    if (req.body?.lastModified) lastModified = JSON.parse(req.body.lastModified);
  } catch { /* keep the upload time */ }

  // Support batched uploads: an existing tmpId resumes into the same dir instead
  // of creating a new one. UUID format is enforced to prevent path traversal.
  const existingTmpId: string | undefined = typeof req.body?.tmpId === 'string' ? req.body.tmpId : undefined;
  let tmpId: string;
  let tmpDir: string;
  if (existingTmpId) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(existingTmpId)) {
      for (const f of files) { try { fs.unlinkSync(f.path); } catch { /* ignore */ } }
      res.apiError(400, 'INVALID_TMP_ID', 'Invalid upload session ID');
      return;
    }
    tmpDir = path.join(IMPORT_TMP_BASE, existingTmpId);
    if (!fs.existsSync(tmpDir)) {
      for (const f of files) { try { fs.unlinkSync(f.path); } catch { /* ignore */ } }
      res.apiError(400, 'TMP_NOT_FOUND', 'Upload session not found. Please start over.');
      return;
    }
    tmpId = existingTmpId;
  } else {
    tmpId = randomUUID();
    tmpDir = path.join(IMPORT_TMP_BASE, tmpId);
  }

  const rootDir = stagedRootFor(tmpDir, req.body?.folderName);
  try {
    fs.mkdirSync(rootDir, { recursive: true });

    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      // Sanitize the client-supplied relative path so it can never escape
      // tmpDir (.. segments, absolute/leading-slash paths, backslash
      // separators, control chars). Unsafe entries are skipped, not written.
      const rawRel = relativePaths[i] || f.originalname;
      const destAbs = stageUploadDestPath(rootDir, rawRel);
      if (!destAbs) {
        log.warn({ rawRel }, '[upload-temp] rejected unsafe upload path');
        try { fs.unlinkSync(f.path); } catch { /* ignore */ }
        continue;
      }
      fs.mkdirSync(path.dirname(destAbs), { recursive: true });
      try {
        fs.renameSync(f.path, destAbs);
      } catch (renameErr) {
        // Both are in the data folder, so this takes a mount inside it. Copy off the main thread if it happens.
        if (isErrnoException(renameErr) && renameErr.code === 'EXDEV') {
          await fs.promises.copyFile(f.path, destAbs);
          fs.unlinkSync(f.path);
        } else {
          throw renameErr;
        }
      }
      // Restore the file's own modified time (see the client): a sane past value only, never the future.
      const modified = lastModified[i];
      if (typeof modified === 'number' && Number.isFinite(modified) && modified > 0 && modified <= Date.now()) {
        try { fs.utimesSync(destAbs, modified / 1000, modified / 1000); } catch { /* best-effort */ }
      }
    }

    const ms = Date.now() - (req.__uploadStart ?? Date.now());
    const totalMb = files.reduce((sum, f) => sum + f.size, 0) / (1024 * 1024);
    log.info({ fileCount: files.length, totalMb: totalMb.toFixed(1), ms }, '[upload-temp] upload complete');
    debugLog('upload', `upload complete — ${files.length} file(s), ${totalMb.toFixed(1)} MB, ${ms} ms`);
    res.apiSuccess({ tmpPath: rootDir, tmpId, fileCount: files.length });
  } catch (err) {
    // Only wipe the temp dir on the first batch (existingTmpId absent); for
    // subsequent batches, leave whatever was already placed there intact so the
    // user can retry from the failed batch without re-uploading everything.
    if (!existingTmpId) {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
    for (const f of files) { try { fs.unlinkSync(f.path); } catch { /* ignore */ } }
    const message = err instanceof Error ? err.message : 'Upload failed';
    res.apiError(500, 'UPLOAD_FAILED', message);
  }
});


// ─── Observations (calendar + detail) ────────────────────────────────────────
// DEPRECATED: /library/observations and /library/observations/:objectId/:date
// are duplicates of the canonical /observations routes. Use /observations instead.

router.get('/observations', async (_req: Request, res: Response) => {
  res.setHeader('Deprecation', 'true');
  res.setHeader('Sunset', 'Sat, 01 Jan 2028 00:00:00 GMT');
  res.setHeader('Link', '</api/v1/observations>; rel="successor-version"');
  try {
    await warmCalendar();
    res.apiSuccess(getLocalObservations());
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to list observations';
    res.apiError(500, 'LIST_FAILED', message);
  }
});

router.get('/observations/:objectId/:date', async (req: Request, res: Response) => {
  res.setHeader('Deprecation', 'true');
  res.setHeader('Sunset', 'Sat, 01 Jan 2028 00:00:00 GMT');
  res.setHeader('Link', '</api/v1/observations>; rel="successor-version"');
  const objectId = String(req.params.objectId);
  const date = String(req.params.date);
  try {
    const detail = await getLocalObservationDetail(objectId, date);
    res.apiSuccess(detail);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to get observation detail';
    res.apiError(500, 'FETCH_FAILED', message);
  }
});

// ─── Objects ─────────────────────────────────────────────────────────────────

/** Only the objects in `objectId`'s variant family, built without touching the rest of the library. */
function getLocalObjectFamily(objectId: string, userId: string): ReturnType<typeof getLocalObjects> {
  const rows = listObjectGroupingRows();
  const self = rows.find(r => r.id === objectId);
  if (!self) return [];
  const key = variantGroupKey(self.id, self.catalogId);
  const ids = new Set(rows.filter(r => variantGroupKey(r.id, r.catalogId) === key).map(r => r.id));
  return getLocalObjects(userId, '', { onlyIds: ids });
}

function groupByVariants(objects: ReturnType<typeof getLocalObjects>) {
  const groups = new Map<string, typeof objects>();
  for (const obj of objects) {
    // Resolve the catalogId through catalog aliases so a variant captured under
    // an alias name groups with its canonical primary — e.g. "NGC224_Mosaic"
    // (catalogId "NGC224") folds into the "M31" card instead of showing as a
    // separate "NGC224" card.
    // A comet is keyed by its designation instead: telescopes name the same comet differently
    // ("C-2023A3" and "C2023A3(Tsuchinshan-ATLAS)"), and no catalog alias table covers them.
    const key = variantGroupKey(obj.id, obj.catalogId);
    const group = groups.get(key);
    if (group) group.push(obj);
    else groups.set(key, [obj]);
  }

  const maxStr = (a: string | null | undefined, b: string | null | undefined) =>
    (a ?? '') >= (b ?? '') ? (a ?? null) : (b ?? null);

  const families = [...groups.values()].filter(group => group.length > 1);
  const familyNights = familyNightCounts(families.map(group => group.map(o => o.id)));
  const nightsOfFamily = new Map(families.map((group, i) => [group, familyNights[i]]));

  const result: (typeof objects[0] & { variants: { objectId: string; label: string }[] })[] = [];
  for (const [key, group] of groups.entries()) {
    if (group.length === 1) {
      result.push({ ...group[0], variants: [] });
      continue;
    }
    // Primary = the entry whose id is the canonical key, else the entry whose id
    // matches its own catalogId, else the shortest id.
    const primary =
      group.find(o => o.id === key) ??
      group.find(o => o.id === o.catalogId) ??
      [...group].sort((a, b) => a.id.length - b.id.length)[0];
    const variants = group
      .filter(o => o.id !== primary.id)
      .map(o => ({ objectId: o.id, label: extractVariantLabel(o.id) ?? o.id }));

    // Aggregate recency and telescope coverage across the whole group so the
    // card's session/import sorts, telescope facet filter, and telescope dots
    // reflect every variant — not just the primary's own data.
    // A night on which two folders of the object were shot is one night.
    const totalSessionCount = nightsOfFamily.get(group) ?? group.reduce((sum, o) => sum + (o.sessionCount ?? 0), 0);
    const lastSessionDate = group.reduce<string | null>((acc, o) => maxStr(acc, o.lastSessionDate), null);
    const lastImport = group.reduce<string>((acc, o) => maxStr(acc, o.lastImport) ?? acc, primary.lastImport);
    const telescopeIds: string[] = [];
    const seenTelescopes = new Set<string>();
    for (const o of group) {
      for (const id of o.telescopeIds ?? []) {
        if (!seenTelescopes.has(id)) { seenTelescopes.add(id); telescopeIds.push(id); }
      }
    }

    result.push({
      ...primary,
      sessionCount: totalSessionCount,
      lastSessionDate,
      lastImport,
      telescopeIds,
      variants,
    });
  }
  return result;
}

/** Every object id in objectId's variant family (itself plus its Mosaic/Ha/etc.
 *  siblings), or just `[objectId]` when there is no family. Shared by every
 *  `?includeVariants=true` route so "combine subs" / "download all" / session
 *  listing agree on which ids make up one target. */
function resolveVariantIds(objectId: string, userId: string): string[] {
  const grouped = groupByVariants(getLocalObjectFamily(objectId, userId));
  const family = grouped.find(g => g.id === objectId || g.variants.some(v => v.objectId === objectId));
  return family ? [family.id, ...family.variants.map(v => v.objectId)] : [objectId];
}

router.get('/object-filters', (_req: Request, res: Response) => {
  res.apiSuccess(LIBRARY_OBJECT_FILTERS);
});

/**
 * Per-object work done and best own picture, for the desktop app's Cluster view. Registered before any `/:id`
 * route so the literal segment is not read as an object id.
 */
router.get('/cluster', async (_req: Request, res: Response) => {
  try {
    res.apiSuccess(await getClusterItems());
  } catch (err) {
    log.error({ error: err instanceof Error ? err.message : String(err) }, 'Library cluster failed');
    res.apiError(500, 'CLUSTER_FAILED', 'Could not build the cluster view');
  }
});

/**
 * Folders archive mode kept but did not model: calibration frames and daytime
 * captures. A plain directory listing, deliberately: these are bytes in the
 * library, not objects, and giving them a home in the UI is what makes
 * archive mode read as an import rather than a silent copy. The absolute path
 * is returned so the user can point Siril or PixInsight straight at it.
 *
 * `telescopeId` scopes to one telescope's archive (two Dwarf units can have
 * distinct CALI_FRAME/DWARF_DARK files); omitted, this returns the shared
 * unscoped bucket (a folder-import run with no telescope assigned, or
 * pre-scoping data migrated there — see archiveFolders.ts). Unmatched
 * RESTACKED leftovers are not part of this endpoint at all: they live in the
 * shared RESTACKED/ folder at the library root, not under a telescope scope.
 */
router.get('/archive', (req: Request, res: Response) => {
  try {
    const telescopeId = typeof req.query.telescopeId === 'string' ? req.query.telescopeId : null;
    res.apiSuccess({ path: getArchiveDir(telescopeId), folders: listArchivedFolders(telescopeId) });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to list the archive';
    res.apiError(500, 'ARCHIVE_LIST_FAILED', message);
  }
});

/** Every scope (telescope id, or null for the shared unscoped bucket) that
 *  currently has archived data — lets Settings show a stat per telescope
 *  without probing each one individually. */
router.get('/archive/scopes', (_req: Request, res: Response) => {
  try {
    res.apiSuccess(listArchiveScopes());
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to list archive scopes';
    res.apiError(500, 'ARCHIVE_SCOPES_FAILED', message);
  }
});

/**
 * The Calibration Library: every bias/dark/flat/flat-dark folder currently
 * archived (see calibrationScan.ts), grouped by telescope scope and frame
 * type, with per-file metadata parsed from filenames where recognized. This
 * is the dedicated, browsable home for calibration data — /archive above is
 * the older plain-folder-listing view (still used by the per-telescope
 * Settings modal), this one is what the top-nav "Calibrations" page reads.
 *
 * Flat/flat-dark settings groups are enriched with `attachments` here rather
 * than in calibrationScan.ts, which stays a pure filesystem read with no
 * database — this route is the one place calibration data and the
 * attachments table meet. Checked per bundle via `resolveFrameType`, not per
 * group: a Dwarf `mixed` (CALI_FRAME) group blends bias/dark/flat, so one of
 * its own bundles can be attachable while a sibling bundle in the very same
 * group is not. Bias/dark bundles are never attachable (see
 * calibrationAttachments.ts), so they are skipped rather than paying for a
 * lookup that can never find anything.
 */
router.get('/calibrations', (_req: Request, res: Response) => {
  try {
    const groups = listCalibrationLibrary();
    const normalize = filterNormalizer();
    for (const group of groups) {
      for (const set of group.settingsGroups) {
        const type = resolveFrameType(group.type, set.frameType);
        // Flats of several filters (a DWARF CALI_FRAME set) or angles: each share, as the plan splits them.
        if (type === 'flat') {
          const shares = splitBundleFiles(type, set.files, normalize);
          if (shares.length > 1) {
            set.shares = shares.map(s => ({
              name: shareName(calibrationBundleName(group, set), s),
              filter: s.filter || null,
              cameraAngleDeg: s.angle,
              fileCount: s.files.length,
              bytes: s.files.reduce((n, f) => n + f.size, 0),
              fileNames: s.files.map(f => f.name),
            }));
          }
        }
        if (!isAttachableCalibrationType(type)) continue;
        set.attachments = findAttachmentsForBundle(group.scope, group.folderName, set.key);
        // Attached before flats were split by angle: the attachment covers every angle its old bundle held.
        if (set.legacyKey) set.attachments.push(...findAttachmentsForBundle(group.scope, group.folderName, set.legacyKey));
      }
    }
    res.apiSuccess({ groups });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to list the calibration library';
    res.apiError(500, 'CALIBRATIONS_LIST_FAILED', message);
  }
});

/**
 * What the calibration library is missing for the nights of the last `days` (default 30, at most a year): the
 * darks, flats and flat calibration to shoot, each with the nights waiting for it. The same match as the stacking
 * export (see calibrationNeeds.ts).
 */
const CalibrationNeedsQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(366).default(30),
});

// Reads every object's sub-frame headers, like a stacking plan per object: limited like the stacking export routes.
router.get('/calibrations/needs', strictRateLimiter, async (req: Request, res: Response) => {
  const parsed = CalibrationNeedsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.apiError(400, 'INVALID_QUERY', parsed.error.issues[0]?.message ?? 'Invalid query');
    return;
  }
  if (!(await requireLibraryReachable(res))) return;
  try {
    res.apiSuccess(await calibrationNeeds(parsed.data.days));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to read what the calibration library is missing';
    res.apiError(500, 'CALIBRATION_NEEDS_FAILED', message);
  }
});

// ─── Calibration bundle attachment (flats / flat-darks → object/session) ────
//
// Bias/darks are stable across sessions on a cooled camera and stay a shared,
// reusable pool (the whole point of organizing them by settings). Flats and
// their matching flat-darks are shot fresh per session and correct for that
// session's optical-train state, so they are session-specific — this lets a
// user point one at the object (and, optionally, the exact session date) it
// was captured for. See calibrationAttachments.ts for the full reasoning.

const AttachBundleBodySchema = z.object({
  scope: z.string().nullable().optional().transform(v => v ?? null),
  folderName: z.string().min(1),
  key: z.string().min(1),
  objectId: z.string().min(1),
  date: z.string().min(1).optional(),
});

router.post('/calibrations/attach', requireAdmin, (req: Request, res: Response) => {
  const parsed = AttachBundleBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(400, 'INVALID_BODY', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const { scope, folderName, key, objectId, date } = parsed.data;

  const found = findCalibrationBundle(scope, folderName, key);
  if (!found) {
    res.apiError(404, 'BUNDLE_NOT_FOUND', 'No matching calibration bundle. The archive may have changed since this page loaded');
    return;
  }
  const effectiveType = resolveFrameType(found.group.type, found.set.frameType);
  if (!isAttachableCalibrationType(effectiveType)) {
    res.apiError(
      400,
      'NOT_ATTACHABLE',
      'Only flats and flat-darks can be attached to an object. Bias and darks are stable across sessions on a cooled camera and stay in the shared calibration pool.',
    );
    return;
  }

  const obj = objectStmts.getObject.get(objectId);
  if (!obj || obj.deleted) {
    res.apiError(404, 'OBJECT_NOT_FOUND', 'No such library object');
    return;
  }

  const attachment = attachCalibrationBundle({
    objectId,
    date,
    calibrationType: effectiveType,
    scope,
    folderName,
    settingsKey: key,
  });
  res.apiSuccess({ attachment: { ...attachment, objectName: obj.objectName ?? obj.folderName } });
});

router.delete('/calibrations/attach/:id', requireAdmin, (req: Request, res: Response) => {
  const ok = detachCalibrationBundle(String(req.params.id));
  if (!ok) {
    res.apiError(404, 'ATTACHMENT_NOT_FOUND', 'No such attachment');
    return;
  }
  res.apiSuccess({ detached: true });
});

/** What's attached to one object — every session that has its own attachment
 *  plus the whole-object one, or (with `?date=`) just what resolves for that
 *  one session (a session-specific pick replaces the whole-object ones for
 *  that type; a type can hold several bundles, e.g. one flat set per filter). Not
 *  read by the Calibration Library page itself (that page reads the reverse
 *  direction via GET /calibrations above) — this is for a future object/
 *  session detail view to show "flats attached: ...".*/
router.get('/calibrations/attachments', (req: Request, res: Response) => {
  const objectId = queryString(req.query.objectId);
  if (!objectId) {
    res.apiError(400, 'MISSING_OBJECT_ID', 'objectId is required');
    return;
  }
  const date = queryString(req.query.date);
  const attachments = date ? resolveAttachmentsForSession(objectId, date) : listAttachmentsForObject(objectId);
  res.apiSuccess({ attachments });
});

/**
 * Permanently deletes one calibration bundle's files from the archive, of any
 * type: an expired bias/dark set after re-shooting fresh ones, or flats once
 * their night is processed. The bundle's attachments to objects go with it
 * (the page names them in its confirmation first). Holds the library lock, so
 * an import that is filing calibration frames into the same folder never runs
 * alongside.
 */
const DeleteBundleBodySchema = z.object({
  scope: z.string().nullable().optional().transform(v => v ?? null),
  folderName: z.string().min(1),
  key: z.string().min(1),
});

router.delete('/calibrations/bundle', requireAdmin, (req: Request, res: Response) => {
  const parsed = DeleteBundleBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(400, 'INVALID_BODY', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const { scope, folderName, key } = parsed.data;

  const release = acquireLibraryLock('calibration-delete');
  if (release === null) {
    sendImportBusy(res, 'An import is running. Wait for it to finish, then delete.');
    return;
  }
  try {
    deleteCalibrationBundleLocked(res, scope, folderName, key);
  } finally {
    release();
  }
});

function deleteCalibrationBundleLocked(res: Response, scope: string | null, folderName: string, key: string): void {
  const found = findCalibrationBundle(scope, folderName, key);
  if (!found) {
    res.apiError(404, 'BUNDLE_NOT_FOUND', 'No matching calibration bundle. The archive may have changed since this page loaded');
    return;
  }
  if (found.group.linked) {
    res.apiError(
      400,
      'LINKED_NOT_DELETABLE',
      'These frames are read from a linked folder, so Nebulis cannot delete them. Remove them from that folder yourself, then rescan it.',
    );
    return;
  }
  // Any type can go, flats and flat-darks included: once their night is processed, or re-shot, they are just bytes.
  const result = deleteCalibrationBundle(scope, folderName, key);
  if (!result) {
    res.apiError(404, 'BUNDLE_NOT_FOUND', 'No matching calibration bundle. The archive may have changed since this page loaded');
    return;
  }
  // A flat set attached to objects leaves no pointer to files that are gone. Once any file went, the set is no longer
  // the one that was attached (a stack would get part of it), so the attachments go even when some files could not
  // be removed; those stay on the page to delete again. Only a delete that removed nothing keeps them.
  let detached = 0;
  if (result.deleted > 0) {
    detached = detachCalibrationBundleEverywhere(scope, folderName, key);
    // Attached before flats were split by camera angle, a set is stored under its old key: drop that once no angle
    // of it is left.
    const legacyKey = found.set.legacyKey;
    if (legacyKey && legacyKey !== key && !findCalibrationBundle(scope, folderName, legacyKey)) {
      detached += detachCalibrationBundleEverywhere(scope, folderName, legacyKey);
    }
  }
  res.apiSuccess({ ...result, detached });
}

// ─── Calibration bundle ZIP ───────────────────────────────────────────────
//
// A "bundle" is one CalibrationSettingsGroup — every frame sharing the same
// exposure/binning/gain/TEC temperature, the grouping a stacking app actually
// matches calibration frames by. Same two-step signed-URL flow as the
// whole-object ZIP above (a browser <a download> click cannot send an
// Authorization header): POST .../link mints a short-lived token, GET
// consumes it. The (scope, folderName, key) selector is opaque-encoded into
// the path itself (never a client-supplied file path) so the GET route can
// re-derive the exact file list from a fresh, authoritative filesystem scan —
// findCalibrationBundle() re-scans rather than trusting anything decoded here.

interface CalibrationBundleSelector {
  scope: string | null;
  folderName: string;
  key: string;
  /** Only this filter's and camera angle's files of the bundle, as the stacking plan splits flats. */
  share?: CalibrationShare;
}

interface CalibrationShare {
  filter: string | null;
  cameraAngleDeg: number | null;
}

/** The files a calibration download sends and the zip's name: the whole bundle, or the share asked for. */
async function calibrationDownloadFiles(sel: CalibrationBundleSelector): Promise<{ name: string; files: Array<{ path: string; name: string }> } | null> {
  if (sel.share) {
    const share = await findCalibrationShare({ scope: sel.scope, folderName: sel.folderName, key: sel.key, ...sel.share });
    return share ? { name: share.name, files: share.files } : null;
  }
  const found = findCalibrationBundle(sel.scope, sel.folderName, sel.key);
  return found ? { name: calibrationBundleName(found.group, found.set), files: found.set.files } : null;
}

function encodeCalibrationBundleId(sel: CalibrationBundleSelector): string {
  return Buffer.from(JSON.stringify(sel)).toString('base64url');
}

function decodeCalibrationBundleId(id: string): CalibrationBundleSelector | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(id, 'base64url').toString('utf8'));
    if (
      typeof parsed !== 'object' || parsed === null ||
      !('folderName' in parsed) || !('key' in parsed) || !('scope' in parsed)
    ) return null;
    const { scope, folderName, key } = parsed;
    if ((scope !== null && typeof scope !== 'string') || typeof folderName !== 'string' || typeof key !== 'string') {
      return null;
    }
    const share = 'share' in parsed ? parsed.share : undefined;
    if (share === undefined) return { scope, folderName, key };
    if (typeof share !== 'object' || share === null) return null;
    const filter = 'filter' in share ? share.filter : null;
    const angle = 'cameraAngleDeg' in share ? share.cameraAngleDeg : null;
    if ((filter !== null && typeof filter !== 'string') || (angle !== null && typeof angle !== 'number')) return null;
    return { scope, folderName, key, share: { filter, cameraAngleDeg: angle } };
  } catch {
    return null;
  }
}

const CalibrationBundleLinkBodySchema = z.object({
  scope: z.string().nullable().optional().transform(v => v ?? null),
  folderName: z.string().min(1),
  key: z.string().min(1),
  /** The stacking plan's share of the bundle (its `filter` and `cameraAngleDeg`): only those files, not the whole bundle. */
  share: z.object({
    filter: z.string().nullable().optional().transform(v => v ?? null),
    cameraAngleDeg: z.number().nullable().optional().transform(v => v ?? null),
  }).optional(),
  /** A copy for stacking: the frames' IMAGETYP, and FILTER for flats, under Nebulis's names (fitsHeaderFix.ts). */
  fits: z.object({
    frameType: z.enum(['light', 'dark', 'flat', 'bias', 'flatDark']).nullable().optional(),
    filter: z.string().max(60).nullable().optional(),
  }).nullable().optional(),
});

/** `fits` as the download URL's query, which the token does not cover: it only changes the copy's headers. */
function fitsQuery(fits: { frameType?: string | null; filter?: string | null } | null | undefined): string {
  if (!fits) return '';
  const q = new URLSearchParams();
  if (fits.frameType) q.set('frameType', fits.frameType);
  if (fits.filter) q.set('filter', fits.filter);
  const s = q.toString();
  return s ? `&${s}` : '';
}

router.post('/calibrations/download/link', strictRateLimiter, async (req: Request, res: Response) => {
  const parsed = CalibrationBundleLinkBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(400, 'INVALID_BODY', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const { scope, folderName, key, share, fits } = parsed.data;
  const selector: CalibrationBundleSelector = share ? { scope, folderName, key, share } : { scope, folderName, key };
  const found = await calibrationDownloadFiles(selector);
  if (!found) {
    res.apiError(404, 'BUNDLE_NOT_FOUND', 'No matching calibration bundle. The archive may have changed since this page loaded');
    return;
  }

  const id = encodeCalibrationBundleId(selector);
  // Scope must match the prefix-stripped path the browser GET produces, which
  // the auth middleware compares against decodeURIComponent(req.path).
  const token = mintDownloadToken(`/library/calibrations/download/${id}`);

  res.apiSuccess({
    url: `/api/v1/library/calibrations/download/${id}?t=${encodeURIComponent(token)}${fitsQuery(fits)}`,
    filename: `${found.name}.zip`,
    expiresInMs: DOWNLOAD_TOKEN_TTL_MS,
  });
});

router.get('/calibrations/download/:id', strictRateLimiter, async (req: Request, res: Response) => {
  const decoded = decodeCalibrationBundleId(String(req.params.id));
  if (!decoded) {
    res.apiError(400, 'INVALID_BUNDLE_ID', 'Malformed bundle id');
    return;
  }
  const found = await calibrationDownloadFiles(decoded);
  if (!found) {
    res.apiError(404, 'BUNDLE_NOT_FOUND', 'No matching calibration bundle. The archive may have changed since this link was created');
    return;
  }

  try {
    const zipName = `${found.name}.zip`;
    res.set('Content-Type', 'application/zip');
    res.set('Content-Disposition', contentDispositionHeader('attachment', zipName));

    const archive = archiver('zip', { zlib: { level: 1 } });
    archive.on('error', (err: Error) => {
      if (!res.headersSent) res.status(500).type('text/plain').send(err.message);
    });
    archive.pipe(res);

    const fix = FileFixQuerySchema.safeParse(req.query);
    for (const f of found.files) {
      if (!fs.existsSync(f.path)) continue;
      if (fix.success && (fix.data.frameType || fix.data.filter) && isPlainFits(f.path)) archive.append(fixedFitsStream(f.path, fix.data), { name: f.name });
      else archive.file(f.path, { name: f.name });
    }

    await archive.finalize();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Bundle download failed';
    if (!res.headersSent) res.status(500).type('text/plain').send(message);
  }
});

router.get('/objects', (req: Request, res: Response) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    const objects = getLocalObjects(req.userId ?? '', search);
    res.apiSuccess(groupByVariants(objects));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to list objects';
    res.apiError(500, 'LIST_FAILED', message);
  }
});

/**
 * The trash: objects and sessions deleted locally but not yet restored or
 * re-synced. Registered before `/objects/:objectId` below — as literal path
 * segments in that position they would otherwise be swallowed by it (Express
 * would try to look up an object literally named "deleted").
 */
router.get('/objects/deleted', requireAdmin, (_req: Request, res: Response) => {
  try {
    res.apiSuccess(listDeletedObjects());
  } catch (err) {
    res.apiError(500, 'LIST_FAILED', err instanceof Error ? err.message : 'Failed to list deleted objects');
  }
});

router.get('/objects/deleted-sessions', requireAdmin, (_req: Request, res: Response) => {
  try {
    res.apiSuccess(listDeletedSessions());
  } catch (err) {
    res.apiError(500, 'LIST_FAILED', err instanceof Error ? err.message : 'Failed to list deleted sessions');
  }
});

/**
 * Detail for a single library object. Returns the same shape one entry from
 * `GET /objects` would have (with variants merged), so the iOS/tvOS clients
 * that fetch object metadata by id (`getObjectDetail`) can decode it directly.
 *
 * Resolves variant IDs to their primary entry — e.g. requesting M31_Mosaic
 * returns the M31 row with the mosaic listed under `variants`. This mirrors
 * the redirect the web app does on /object/:id.
 */
router.get('/objects/:objectId', (req: Request, res: Response) => {
  try {
    const requestedId = String(req.params.objectId);
    // Only this object's variant family: the detail view used to build every object in the library to return one.
    const grouped = groupByVariants(getLocalObjectFamily(requestedId, req.userId ?? ''));
    const match = grouped.find(o =>
      o.id === requestedId
      || o.variants.some(v => v.objectId === requestedId),
    );
    if (!match) {
      res.apiError(404, 'NOT_FOUND', `Library object "${requestedId}" not found`);
      return;
    }
    res.apiSuccess(match);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to fetch object';
    res.apiError(500, 'GET_FAILED', message);
  }
});

// ─── Thumbnail ────────────────────────────────────────────────────────────────
//
// Disk-cache keys are sha256 hashes (objectThumbnailDiskCacheKey /
// fileThumbnailDiskCacheKey in library/gallery.ts): a raw base64url of
// `path:WxH:mtime` grows with the path, and a Dwarf's device-folder-plus-
// filename combination pushes it past the OS's 255-byte filename-component
// limit, so sharp's toFile() fails with ENAMETOOLONG and the `<img>` breaks.

router.get('/objects/:objectId/thumbnail', async (req: Request, res: Response) => {
  try {
    if (!(await requireLibraryReachable(res))) return;
    const objectId = String(req.params.objectId);
    const w = Math.min(Math.max(parseInt(queryString(req.query.w) || '400', 10) || 400, 32), 1200);
    const h = Math.min(Math.max(parseInt(queryString(req.query.h) || '400', 10) || 400, 32), 1200);
    const preferRaw = queryString(req.query.prefer);
    const prefer: 'sky' | 'telescope' | undefined =
      preferRaw === 'sky' || preferRaw === 'telescope' ? preferRaw : undefined;

    const srcPath = await resolveObjectImagePath(objectId, prefer, parseBuiltinArtTheme(req.query.theme));
    if (!srcPath) {
      res.status(404).send('No image available');
      return;
    }

    // Include source mtime in the cache key so an in-place overwrite
    // (e.g. re-uploading a custom gallery_<id>.jpg, or a refreshed catalog
    // master) busts the disk-cached thumbnail. Without mtime, srcPath alone
    // would map to the same .jpg forever even after the source bytes change.
    let mtimeMs: number;
    try {
      mtimeMs = (await statLibraryFileForServe(srcPath)).mtimeMs;
    } catch (err) {
      respondFsGuardError(res, err);
      return;
    }
    const crop = getGalleryCrop(objectId);
    const cacheKey = objectThumbnailDiskCacheKey(srcPath, w, h, mtimeMs, crop);
    const cachePath = path.join(THUMBNAILS_DIR, `${cacheKey}.jpg`);

    if (!fs.existsSync(cachePath)) {
      if (!(await takeRenderTurn(req, res))) return;
      try {
        fs.mkdirSync(THUMBNAILS_DIR, { recursive: true });
        // Capped so a dashboard/calendar fan-out of cold thumbnails can't
        // saturate the threadpool and time out sibling requests.
        await runRender(async () => {
          await assertSafeRaster(srcPath);
          let pipeline = sharp(srcPath);
          if (crop) {
            const meta = await sharp(srcPath).metadata();
            if (meta.width && meta.height) pipeline = pipeline.extract(cropRegion(crop, meta.width, meta.height));
          }
          // Phone photos carry their upright-ness in EXIF; sharp drops metadata on output, so bake it in.
          // Skipped for crops, whose region is computed from the unrotated pixel dimensions.
          if (!crop) pipeline = pipeline.rotate();
          await pipeline
            .resize(w, h, { fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: 80, progressive: true })
            .toFile(cachePath);
        });
      } catch (sharpErr) {
        // A source sharp cannot decode is SKIPPED, never deleted. This route is
        // public (see the auth bypass list in middleware/auth.ts), and `srcPath`
        // is whatever resolveObjectImagePath picked — one user's gallery image,
        // or the shared catalog master in the sky cache. On an earlier version a
        // single unauthenticated GET of an undecodable source was therefore
        // enough to destroy bytes on disk, and the sibling /file/thumbnail route
        // has never done it. A decode failure is also not proof the file is
        // worthless: a truncated-but-recoverable image is exactly the case that
        // reaches this branch.
        const msg = sharpErr instanceof Error ? sharpErr.message : '';
        if (msg.includes('corrupt') || msg.includes('not a known file format')) {
          console.warn(`[thumbnail] source is not decodable, leaving it in place: ${srcPath}`);
        }
        if (!res.headersSent) res.status(404).send('No image available');
        return;
      }
    }
    res.set('Content-Type', 'image/jpeg');
    res.set('Cache-Control', 'public, max-age=86400');
    // cachePath is built from a hash key we generate, never from request input, so dotfiles are safe to
    // allow. Without this Express 404s any file whose absolute path has a hidden directory in it
    // (e.g. DATA_DIR=~/.nebulis/data), which blanked every thumbnail.
    res.sendFile(cachePath, { dotfiles: 'allow' });
  } catch (err) {
    if (err instanceof TimeoutError) {
      if (!res.headersSent) respondFsGuardError(res, err);
      return;
    }
    console.error('[thumbnail] failed to generate:', err);
    if (!res.headersSent) res.status(500).send('Failed to generate thumbnail');
  }
});

// Built-in artwork for the gallery-image picker's "Other" section. The id is
// matched against a fixed list, never joined into a path from the request.
router.get('/builtin-art/:id', (req: Request, res: Response) => {
  const id = parseBuiltinArtSentinel(`builtin:${String(req.params.id)}`);
  if (!id) {
    res.status(404).send('Unknown artwork');
    return;
  }
  res.set('Content-Type', 'image/svg+xml');
  res.set('Cache-Control', 'public, max-age=86400');
  res.sendFile(ensureBuiltinArtFile(id, parseBuiltinArtTheme(req.query.theme)), { dotfiles: 'allow' });
});
router.get('/builtin-art', (_req: Request, res: Response) => {
  res.apiSuccess({ ids: BUILTIN_ART_IDS });
});

// ─── Sessions ────────────────────────────────────────────────────────────────

router.get('/objects/:objectId/sessions', async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  // `?includeVariants=true` merges sessions across the base object AND all
  // its variants (e.g. M31, M31_Mosaic, M31_Ha) — matching what the web UI
  // shows on /object/:id. Default behavior (no flag) is unchanged: only the
  // exact objectId's sessions are returned, for callers that need a single
  // variant in isolation (e.g. delete-session UI).
  const includeVariants = req.query.includeVariants === 'true';
  try {
    if (!includeVariants) {
      const sessions = await getNightCards(objectId);
      res.apiSuccess(sessions);
      return;
    }

    // Discover variants: same logic the library-objects endpoint uses to group
    // M31 + M31_Mosaic + M31_Ha into one card. We re-run it here scoped to the
    // requested object's variant family rather than the whole library.
    const grouped = groupByVariants(getLocalObjectFamily(objectId, req.userId ?? ''));
    const family = grouped.find(g => g.id === objectId || g.variants.some(v => v.objectId === objectId));
    const ids = family
      ? [family.id, ...family.variants.map(v => v.objectId)]
      : [objectId];

    // Fetch sessions for each id, annotate each session with which variant
    // it came from so the client can show a small "Mosaic" / "Ha" pill, then
    // sort newest-first to match the web view.
    const merged = (await Promise.all(ids.map(async id => {
      const variantLabel = family && id !== family.id
        ? family.variants.find(v => v.objectId === id)?.label ?? null
        : null;
      return (await getNightCards(id)).map(s => ({
        ...s,
        sourceObjectId: id,
        variantLabel,
      }));
    }))).flat();
    merged.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
    res.apiSuccess(merged);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to list sessions';
    res.apiError(500, 'LIST_FAILED', message);
  }
});

// Where an object's (or one session's) files live on disk / on the telescope,
// for the "Show file location" panel. `?date=` scopes to a session; without it,
// the whole variant family's folders are returned so the object card's
// location covers M31 + M31_Mosaic + M31_Ha.
router.get('/objects/:objectId/location', async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const date = typeof req.query.date === 'string' && req.query.date ? req.query.date : undefined;
  try {
    const primary = await getObjectLocation(objectId, date);

    let variants: Array<{ objectId: string; label: string; relPath: string; path: string; exists: boolean }> = [];
    if (!date) {
      // Only this object's variant family, not the whole library: building the
      // full list is O(library size) and includes the per-object cover lookup,
      // so at 100,000 objects this panel spent seconds working out three paths.
      const grouped = groupByVariants(getLocalObjectFamily(objectId, req.userId ?? ''));
      const family = grouped.find(g => g.id === objectId || g.variants.some(v => v.objectId === objectId));
      if (family) {
        const ids = [family.id, ...family.variants.map(v => v.objectId)].filter(id => id !== objectId);
        variants = await Promise.all(
          ids.map(async id => {
            const loc = await getObjectLocation(id);
            const label =
              family.id === id ? 'Primary' : family.variants.find(v => v.objectId === id)?.label ?? id;
            return { objectId: id, label, ...loc.object };
          }),
        );
      }
    }

    res.apiSuccess({ ...primary, variants });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to resolve file location';
    res.apiError(500, 'LOCATION_FAILED', message);
  }
});

// The full path of one library file on the machine that runs the server, for the viewer's "Copy file path". It is NOT
// under `/file/...`: that prefix is on the unauthenticated bypass list (it serves picture bytes to <img> tags), and a
// full disk path is not something a bare URL should hand out. A linked file answers with its real path in the user's
// own folder; a path that does not resolve (outside the library, an unknown `@src/` id) is a 404.
router.get('/file-location', (req: Request, res: Response) => {
  const filePath = queryString(req.query.path);
  if (!filePath) {
    res.apiError(400, 'MISSING_PATH', 'Missing path');
    return;
  }
  const resolved = resolveLibraryFile(filePath);
  if (!resolved) {
    res.apiError(404, 'NOT_FOUND', 'File not found');
    return;
  }
  res.apiSuccess({ path: resolved.abs });
});

// ─── Delete object / session (tombstone) ─────────────────────────────────────

// A running import can be actively writing into the same directory tree
// these routes delete/move from (a new file mid-copy, a session folder being
// created). Refused outright rather than age-gated or best-effort, same
// posture as the import-tmp cleanup routes above.
// ─── Product tour demo object ────────────────────────────────────────────────
// The tour needs a real object to walk through on an install that has none
// yet. It is planted when the tour starts and removed when the tour ends, so
// it is never left sitting in the user's library. Both are no-ops when the
// library already holds real objects (nothing is planted) or when nothing is
// planted (nothing to remove).

router.post('/sample-object', requireAdmin, async (_req: Request, res: Response) => {
  const planted = await plantSampleObject();
  if (planted.object) invalidateAllImagesCache();
  res.apiSuccess(planted);
});

router.delete('/sample-object', requireAdmin, (_req: Request, res: Response) => {
  const purged = purgeSampleObject();
  if (purged.object) invalidateAllImagesCache();
  res.apiSuccess(purged);
});

// What a delete would take from a linked folder: how many originals, how big,
// and where. The delete dialogs ask this so they can offer the choice only when
// there is something to choose.
router.get('/objects/:objectId/linked-files', requireAdmin, (req: Request, res: Response) => {
  res.apiSuccess(summarizeLinkedFiles(String(req.params.objectId), queryString(req.query.date) || undefined));
});

router.delete('/objects/:objectId', requireAdmin, async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  await runDelete(res, async () => {
    // Off by default: deleting an object drops it from Nebulis and leaves the
    // originals in a linked folder alone unless the user opted in.
    if (queryString(req.query.deleteLinkedFiles) === '1') deleteLinkedFilesFromDisk(getLinkedFileRows(objectId));
    await deleteLocalObject(objectId);
    invalidateAllImagesCache();
    res.apiSuccess({ deleted: true, objectId });
  });
});

router.delete('/objects/:objectId/sessions/:date', requireAdmin, async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const date = String(req.params.date);
  await runDelete(res, async () => {
    if (queryString(req.query.deleteLinkedFiles) === '1') deleteLinkedFilesFromDisk(getLinkedFileRows(objectId, date));
    const { failed } = await deleteLocalSession(objectId, date);
    invalidateAllImagesCache();
    res.apiSuccess({ deleted: true, objectId, date, ...(failed.length > 0 ? { failed } : {}) });
  });
});

// ─── Restore from the trash ──────────────────────────────────────────────────
//
// Restoring is a pure DB flag flip, not a filesystem write into the tree an
// import walks, so unlike the deletes above it is not refused while an import
// is running: there is nothing here for a concurrent import to race against.
// It re-enables sync; it does not bring back the local files a delete already
// removed, which is exactly the distinction the confirm copy on the delete
// dialogs now states plainly.

router.post('/objects/:objectId/restore', requireAdmin, async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  try {
    const restored = restoreLocalObject(objectId);
    if (!restored) {
      res.apiError(404, 'NOT_FOUND', `"${objectId}" is not in the trash.`);
      return;
    }
    // An object deleted before 2.4.0 kept its finished pictures' rows, with no files behind them.
    await dropMissingProcessedImages(objectId);
    invalidateAllImagesCache();
    res.apiSuccess({ restored: true, objectId });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Restore failed';
    res.apiError(500, 'RESTORE_FAILED', message);
  }
});

router.post('/objects/:objectId/sessions/:date/restore', requireAdmin, (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const date = String(req.params.date);
  try {
    const restored = restoreLocalSession(objectId, date);
    if (!restored) {
      res.apiError(404, 'NOT_FOUND', `The ${date} session of "${objectId}" is not in the trash.`);
      return;
    }
    res.apiSuccess({ restored: true, objectId, date });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Restore failed';
    res.apiError(500, 'RESTORE_FAILED', message);
  }
});

router.delete('/objects/:objectId/sessions/:date/subframes', requireAdmin, async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const date = String(req.params.date);
  await runDelete(res, async () => {
    res.apiSuccess({ ...await deleteSessionSubFrames(objectId, date), objectId, date });
  });
});

// ─── Move observation ────────────────────────────────────────────────────────

router.post('/objects/:objectId/sessions/:date/move', requireAdmin, (req: Request, res: Response) => {
  if (refuseWhileLibraryBusy(res, 'move')) return;
  const fromObjectId = String(req.params.objectId);
  const date = String(req.params.date);
  const bodyParsed = MoveObservationBodySchema.safeParse(req.body);
  if (!bodyParsed.success) {
    res.apiError(400, 'MISSING_TARGET', bodyParsed.error.issues[0]?.message ?? 'toObjectId is required');
    return;
  }
  const { toObjectId } = bodyParsed.data;

  try {
    const result = moveObservation(fromObjectId, date, toObjectId.trim());
    res.apiSuccess({ moved: result.moved, fromObjectId, toObjectId: toObjectId.trim(), date });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Move failed';
    res.apiError(500, 'MOVE_FAILED', message);
  }
});

// ─── Files ────────────────────────────────────────────────────────────────────

// ─── Stacking export (lights + matched calibration) ──────────────────────────
// See server/lib/library/stackingExport.ts. The plan is what the dialog shows; the export streams the same plan
// into a ZIP through the async job flow of the sub-frame download (status / tmp routes below). Which lights are
// kept comes from Frame Analysis: the user's keep / reject first, then the grade.

const NIGHT_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function stackingRequest(req: Request, res: Response) {
  const parsed = StackingExportSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return null;
  }
  const objectId = String(req.params.objectId);
  if (!objectStmts.getObject.get(objectId)) {
    res.apiError(404, 'NOT_FOUND', 'Object not found in local library');
    return null;
  }
  return { objectId, ...parsed.data };
}

router.post('/objects/:objectId/stacking-export/plan', strictRateLimiter, async (req: Request, res: Response) => {
  const r = stackingRequest(req, res);
  if (!r) return;
  if (!(await requireLibraryReachable(res))) return;
  const data = await buildStackingPlan(r.objectId, r.dates, r);
  res.apiSuccess(r.lightFiles ? { ...data.plan, lightFiles: planLightFiles(data, r.layout ?? 'wbpp') } : data.plan);
});

router.post('/objects/:objectId/stacking-export', strictRateLimiter, async (req: Request, res: Response) => {
  const r = stackingRequest(req, res);
  if (!r) return;
  if (!(await requireLibraryReachable(res))) return;
  const data = await buildStackingPlan(r.objectId, r.dates, r);
  if (data.plan.totals.lights === 0) {
    res.apiError(404, 'NO_FILES', 'No light frames to export for the selected nights');
    return;
  }
  const lightBytes = r.omitLights ? data.plan.groups.reduce((sum, g) => sum + g.bytes, 0) : 0;
  // The ZIP is built in the temp folder first, so check there is room for it before starting.
  try {
    const st = fs.statfsSync(os.tmpdir());
    const free = st.bavail * st.bsize;
    if (free < (data.plan.totals.bytes - lightBytes) * 1.05) {
      res.apiError(507, 'INSUFFICIENT_SPACE', 'Not enough free disk space to build this export');
      return;
    }
  } catch { /* cannot tell: let the job try */ }
  const layout = r.layout ?? 'wbpp';
  const base = exportFileName(r.objectId, data.plan.nights, layout);
  const entries = buildExportEntries(data, layout, base);
  res.apiSuccess(startZipJob(`${base}.zip`, r.omitLights ? entries.filter(e => e.fits?.frameType !== 'light') : entries));
});

// The Control sessions that imaged this object on this night, for the night page's Telescope log tab. Admin only, as
// the History tab's own routes are.
router.get('/objects/:objectId/sessions/:date/scope-log', requireAdmin, (req: Request, res: Response) => {
  res.apiSuccess({ sessions: sessionsForObjectNight(String(req.params.objectId), String(req.params.date)) });
});

// What an ASIAIR's own logs say about this night (lib/asiair/captureLog.ts), for the night page's Telescope log tab.
// The whole night of each ASIAIR that logged it: the page marks this object's part.
router.get('/objects/:objectId/sessions/:date/capture-log', (req: Request, res: Response) => {
  const date = String(req.params.date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    res.apiError(422, 'VALIDATION_ERROR', 'Nights look like 2026-10-08');
    return;
  }
  res.apiSuccess({ nights: captureNights(date) });
});

router.get('/objects/:objectId/sessions/:date/files', async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const date = String(req.params.date);
  try {
    if (!(await requireLibraryReachable(res))) return;
    // Favorites are per user and stored by library path, so the session viewer can show its star without another call.
    const favorites = new Set(getImageFavorites(req.userId ?? ''));
    const files = getLocalFiles(objectId, date);
    res.apiSuccess(files.map(f => ({ ...f, isFavorite: favorites.has(f.path) })));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to list files';
    res.apiError(500, 'LIST_FAILED', message);
  }
});

/**
 * Sub-frame analysis for one night: every raw FITS frame with whatever has been measured so far and a verdict
 * (good / fair / bad, plus clouds, star trails, soft focus, streak, noise) read against the rest of the night.
 * Read-only; frames still unmeasured come back with `metrics: null` for the client to request one at a time.
 */
router.get('/objects/:objectId/sessions/:date/frame-analysis', async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const date = String(req.params.date);
  try {
    if (!(await requireLibraryReachable(res))) return;
    // A mosaic/Ha/etc. variant keeps its sub-frames in its own object folder, so the object page asks for the family.
    const ids = queryString(req.query.includeVariants) === '1' ? resolveVariantIds(objectId, req.userId ?? '') : [objectId];
    const report = buildSessionReport(ids, date);
    res.apiSuccess({ ...report, ...queueStateFor(report.frames.map(f => f.path)) });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to analyze frames';
    res.apiError(500, 'FRAME_ANALYSIS_FAILED', message);
  }
});

const NIGHT_KEY = /^\d{4}-\d{2}-\d{2}$/;
/** More nights than any object has, so a bad link cannot ask for an unbounded amount of work. */
const MAX_QUEUE_NIGHTS = 500;

/**
 * The sky over the nights shot at one site, from the background already measured on each sub: one series per setup, in
 * magnitudes brighter than its darkest moonless night. The site's position places the Sun and Moon and is not in the answer.
 */
router.get('/sky-background', async (req: Request, res: Response) => {
  const siteId = queryString(req.query.siteId) || null;
  const site = siteId === null ? getActiveSite() : getSite(siteId);
  if (!site) {
    res.apiError(404, 'SITE_NOT_FOUND', 'Observing site not found');
    return;
  }
  if (!hasPosition(site)) {
    res.apiError(409, 'NO_SITE', 'This observing site has no position. Add one in Settings.');
    return;
  }
  try {
    res.apiSuccess(await buildSkyTrend(site));
  } catch (err) {
    log.error({ err }, 'Sky background over the nights failed');
    res.apiError(500, 'SKY_TREND_FAILED', 'Could not read the sky background of your nights');
  }
});

/**
 * The review queue of several nights of an object in one call: per night the counts and, per frame, only the path, the
 * decision and the grade. The object page's night list reads this instead of one full report per night.
 * Read-only; it never starts measuring.
 */
router.get('/objects/:objectId/frame-analysis/nights', async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const dates = [...new Set((queryString(req.query.dates) ?? '').split(',').map(d => d.trim()).filter(Boolean))];
  if (dates.length === 0 || dates.length > MAX_QUEUE_NIGHTS || !dates.every(d => NIGHT_KEY.test(d))) {
    res.apiError(400, 'INVALID_DATES', `dates must be 1 to ${MAX_QUEUE_NIGHTS} comma-separated YYYY-MM-DD nights`);
    return;
  }
  try {
    if (!(await requireLibraryReachable(res))) return;
    const ids = queryString(req.query.includeVariants) === '1' ? resolveVariantIds(objectId, req.userId ?? '') : [objectId];
    // Each night on its own, so one night that cannot be read is reported on its row and the others still answer.
    const nights = dates.map(date => {
      try {
        const [night] = buildNightQueues(ids, [date]);
        return { ...night, ...queueStateFor(night.frames.map(f => f.path)) };
      } catch (err) {
        return { date, error: err instanceof Error ? err.message : 'Failed to analyze frames' };
      }
    });
    res.apiSuccess({ objectId, nights });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to analyze frames';
    res.apiError(500, 'FRAME_ANALYSIS_FAILED', message);
  }
});

const FrameMeasureBodySchema = z.object({
  path: z.string().min(1),
  force: z.boolean().optional(),
});

/** Measure one raw frame (or return its stored measurement). CPU-heavy, so admin only and one at a time. */
router.post('/frame-analysis/measure', requireAdmin, async (req: Request, res: Response) => {
  const parsed = FrameMeasureBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(400, 'MISSING_PATH', 'path is required');
    return;
  }
  try {
    if (!(await requireLibraryReachable(res))) return;
    const { metrics, cached } = await measureLibraryFile(parsed.data.path, parsed.data.force === true, { solve: true });
    // Measured, so it is not a frame that could not be read: without this the row kept its reason and
    // the night never stopped looking incomplete.
    clearFrameFailure(parsed.data.path);
    res.apiSuccess({ path: parsed.data.path, metrics, cached });
  } catch (err) {
    if (err instanceof FrameFileError) {
      if (err.code === 'UNREADABLE') recordFrameFailure(parsed.data.path, err.message);
      const status = err.code === 'FORBIDDEN' ? 403 : err.code === 'NOT_FOUND' ? 404 : 422;
      res.apiError(status, err.code === 'UNREADABLE' ? 'FRAME_UNREADABLE' : err.code, err.message);
      return;
    }
    const message = err instanceof Error ? err.message : 'Failed to measure frame';
    res.apiError(500, 'FRAME_ANALYSIS_FAILED', message);
  }
});

const FrameReviewBodySchema = z.object({
  path: z.string().min(1),
  /** true = keep this frame, false = reject it, null = follow the grade again. */
  keep: z.boolean().nullable().optional().transform(v => v ?? null),
});

const FrameReviewBatchBodySchema = z.object({
  decisions: z.array(z.object({
    path: z.string().min(1),
    /** true = keep, false = reject, null = follow the grade again. */
    keep: z.boolean().nullable().optional().transform(v => v ?? null),
  })).min(1).max(500),
});

/**
 * A whole selection's decisions in one request.
 *
 * The list used to send one PUT per marked frame, so marking 40 frames was 40 round trips that could
 * half-fail in any order. The paths are checked first and the rest are written in one transaction; a
 * path that is not in the library comes back in `failures` and does not take the others with it.
 */
router.post('/frame-analysis/review', requireAdmin, (req: Request, res: Response) => {
  const parsed = FrameReviewBatchBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  try {
    const entries = parsed.data.decisions.map(d => ({ path: d.path, review: d.keep === null ? null : d.keep ? 'keep' as const : 'reject' as const }));
    const { updated, failures } = setFrameReviews(entries);
    res.apiSuccess({ updated, failures, count: updated.length });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to save reviews';
    res.apiError(500, 'FRAME_ANALYSIS_FAILED', message);
  }
});

/** The user's keep / reject call on one raw frame. It wins over the analyzer's grade in stacking exports. */
router.put('/frame-analysis/review', requireAdmin, (req: Request, res: Response) => {
  const parsed = FrameReviewBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  try {
    const { path, keep } = parsed.data;
    setFrameReview(path, keep === null ? null : keep ? 'keep' : 'reject');
    res.apiSuccess({ path, keep });
  } catch (err) {
    if (err instanceof FrameFileError) {
      const status = err.code === 'FORBIDDEN' ? 403 : 404;
      res.apiError(status, err.code, err.message);
      return;
    }
    const message = err instanceof Error ? err.message : 'Failed to save review';
    res.apiError(500, 'FRAME_ANALYSIS_FAILED', message);
  }
});

function csvCell(value: string | number | null): string {
  if (value === null) return '';
  const s = String(value);
  // Quote anything with a delimiter, quote or newline; a leading =,+,-,@ would run as a formula in a spreadsheet.
  const guarded = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

function frameAnalysisCsv(frames: FrameAnalysisRow[]): string {
  const head = ['file', 'timestamp', 'grade', 'score', 'flags', 'stars', 'fwhm_px', 'elongation', 'background', 'noise', 'review', 'accepted'];
  const rows = frames.map(f => [
    f.name, f.timestamp, f.verdict?.grade ?? '', f.verdict?.score ?? '', f.verdict?.flags.join(' ') ?? '',
    f.metrics?.starCount ?? '', f.metrics?.fwhm ?? '', f.metrics?.elongation ?? '', f.metrics?.background ?? '',
    f.metrics?.noise ?? '', f.review ?? '', f.kept ? 1 : 0,
  ].map(csvCell).join(','));
  return `${[head.join(','), ...rows].join('\r\n')}\r\n`;
}

/** A night's frame analysis as CSV, with an `accepted` column a PixInsight or Siril script can filter on. */
router.get('/objects/:objectId/sessions/:date/frame-analysis.csv', async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const date = String(req.params.date);
  try {
    if (!(await requireLibraryReachable(res))) return;
    const ids = queryString(req.query.includeVariants) === '1' ? resolveVariantIds(objectId, req.userId ?? '') : [objectId];
    const report = buildSessionReport(ids, date);
    const safeName = `${objectId}_${date}_frames.csv`.replace(/[^\w.-]+/g, '_');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.send(frameAnalysisCsv(report.frames));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to export frame analysis';
    res.apiError(500, 'FRAME_ANALYSIS_FAILED', message);
  }
});

const FrameQueueBodySchema = z.object({
  includeVariants: z.boolean().optional(),
  force: z.boolean().optional(),
});

const FrameRetryBodySchema = z.object({ path: z.string().min(1) });

/**
 * Try a frame again after it could not be read.
 *
 * Without this the list offered a retry that changed nothing: the attempt count was in memory and the
 * worker skipped the frame, so the button looked like it worked. Clearing the stored failure is what
 * makes the next attempt real, and forcing re-measures a frame that has a stale measurement.
 */
router.post('/frame-analysis/retry', requireAdmin, (req: Request, res: Response) => {
  const parsed = FrameRetryBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(400, 'MISSING_PATH', 'path is required');
    return;
  }
  try {
    const { path } = parsed.data;
    // A path outside the library would fail in the worker and leave a failure row nothing can cascade.
    if (!resolveLibraryFile(path)) {
      res.apiError(404, 'NOT_FOUND', 'That file is not in the library');
      return;
    }
    clearFrameFailure(path);
    enqueueFrames([path], true);
    res.apiSuccess({ path, queued: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to retry the frame';
    res.apiError(500, 'FRAME_ANALYSIS_FAILED', message);
  }
});

/**
 * The library's analysis in one read: how many frames are measured, how many are left, which ones have
 * given up. Admin only, like the rest of this group.
 */
router.get('/frame-analysis/status', requireAdmin, async (_req: Request, res: Response) => {
  try {
    res.apiSuccess(await frameAnalysisStatus());
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to read the analysis status';
    res.apiError(500, 'FRAME_ANALYSIS_FAILED', message);
  }
});

/**
 * Queue everything still unmeasured. The background pass only ever looks at the newest 300 frames per
 * tick, so a library imported in one go would take days; this puts the backlog in front of it, once, at
 * one frame at a time.
 */
router.post('/frame-analysis/measure-all', requireAdmin, async (_req: Request, res: Response) => {
  try {
    if (!(await requireLibraryReachable(res))) return;
    if (isLibraryBusy()) {
      sendImportBusy(res, 'The library is busy; try again when the import finishes');
      return;
    }
    const backlog = await pendingFrames(1200);
    const queued = enqueueFrames(backlog);
    res.apiSuccess({ queued, pending: queueStateFor(backlog).pending, remaining: backlog.length - queued });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to queue the backlog';
    res.apiError(500, 'FRAME_ANALYSIS_FAILED', message);
  }
});

/**
 * Queue every unmeasured raw frame of a night for the background worker, then return at once. The list polls the
 * night's report to watch it fill. Idempotent: frames already stored or waiting are skipped.
 */
router.post('/objects/:objectId/sessions/:date/frame-analysis/measure', requireAdmin, async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const date = String(req.params.date);
  const parsed = FrameQueueBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(400, 'INVALID_BODY', 'Invalid request body');
    return;
  }
  try {
    if (!(await requireLibraryReachable(res))) return;
    const ids = parsed.data.includeVariants ? resolveVariantIds(objectId, req.userId ?? '') : [objectId];
    const report = buildSessionReport(ids, date);
    const force = parsed.data.force === true;
    // A frame that has used every attempt is left alone unless the person asked to force it: opening
    // the night again must not restart a failure loop the background pass already gave up on.
    const todo = report.frames
      .filter(f => report.graded && f.metrics === null && (force || !failureBlocks(f.path)))
      .map(f => f.path);
    const added = enqueueFrames(todo, force);
    res.apiSuccess({ queued: added, pending: queueStateFor(todo).pending, total: report.total });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to queue frames';
    res.apiError(500, 'FRAME_ANALYSIS_FAILED', message);
  }
});

router.get('/objects/:objectId/files', async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  try {
    if (!(await requireLibraryReachable(res))) return;
    const files = getLocalFiles(objectId);
    res.apiSuccess(files);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to list files';
    res.apiError(500, 'LIST_FAILED', message);
  }
});

/**
 * Everything an object has, as one filterable, pageable list: processed
 * images, telescope images, sub-frames, videos and project archives across the
 * whole variant family. Backs the "All media" object page.
 */
const ObjectMediaQuerySchema = z.object({
  kind: z.enum(['all', ...MEDIA_KINDS]).default('all'),
  group: z.enum(MEDIA_GROUP_BYS).default('night'),
  sort: z.enum(MEDIA_SORTS).default('newest'),
  telescope: z.string().max(200).optional(),
  filter: z.string().max(100).optional(),
  night: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  format: z.string().max(20).optional(),
  favorites: z.enum(['0', '1']).optional(),
  stacks: z.enum(['processed', 'images']).default('processed'),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(120),
  subPreview: z.coerce.number().int().min(0).max(50).default(6),
});

router.get('/objects/:objectId/media', async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const parsed = ObjectMediaQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid query');
    return;
  }
  const { favorites, stacks, ...rest } = parsed.data;
  try {
    if (!(await requireLibraryReachable(res))) return;
    const userId = req.userId ?? '';
    const ids = resolveVariantIds(objectId, userId);
    const items = collectMediaItems(ids, new Set(getImageFavorites(userId)));
    res.apiSuccess(buildObjectMedia(items, { ...rest, favorites: favorites === '1', stacksAsImages: stacks === 'images' }, await nightRecords(ids)));
  } catch (err) {
    res.apiError(500, 'LIST_FAILED', err instanceof Error ? err.message : 'Failed to list media');
  }
});

// ─── File download/view ───────────────────────────────────────────────────────

/** Optional: what a stacking download of `/file` is (`frameType`) and the filter Nebulis groups it under (`filter`). */
export const FileFixQuerySchema = z.object({
  frameType: z.enum(['light', 'dark', 'flat', 'bias', 'flatDark']).nullable().optional(),
  filter: z.string().max(60).nullable().optional(),
});

router.get('/file', async (req: Request, res: Response) => {
  const filePath = queryString(req.query.path);
  if (!filePath) {
    res.status(400).send('Missing path');
    return;
  }
  if (!(await requireLibraryReachable(res))) return;

  const result = resolveLocalFileForServe(filePath);
  if (!result) {
    res.status(404).send('Not found');
    return;
  }

  const mimeType = mimeTypeForExtension(result.name);
  const isInline = mimeType.startsWith('image/');

  // A copy for stacking (the PixInsight connector): FILTER and IMAGETYP under Nebulis's names, see fitsHeaderFix.ts.
  const fix = FileFixQuerySchema.safeParse(req.query);
  await sendLibraryFile(res, await locateStoredFile(result.abs), {
    contentType: mimeType,
    contentDisposition: isInline ? undefined : contentDispositionHeader('attachment', result.name),
  }, req, fix.success ? fix.data : null);
});

// ─── Video streaming (inline, byte-range) ────────────────────────────────────
//
// Separate from `/file` for two reasons:
//   1. `/file` reads the whole file into a Buffer and sends it with no `Range`
//      support. A `<video>` element (Safari especially) needs `206 Partial
//      Content` to play at all, and an AVPlayer / ExoPlayer on the native
//      clients seeks with range requests. `res.sendFile` streams from disk and
//      implements the entire range contract (206, Content-Range, 416, If-Range,
//      HEAD) — do not hand-roll it.
//   2. `/file` sets `Content-Disposition: attachment` for non-images so the
//      Download button downloads. This route sets `inline` so the same file can
//      also be played in place.
// Only H.264 MP4 / MOV actually plays in a browser or on the mobile clients;
// raw AVI (older SeeStar planetary captures) is served correctly here but the
// UI must fall back to a download for it.
const STREAMABLE_VIDEO_EXTS = new Set(['mp4', 'mov', 'avi']);

router.get('/video', async (req: Request, res: Response) => {
  const filePath = queryString(req.query.path);
  if (!filePath) {
    res.status(400).send('Missing path');
    return;
  }

  const ext = filePath.split('.').pop()?.toLowerCase() || '';
  if (!STREAMABLE_VIDEO_EXTS.has(ext)) {
    res.status(415).type('text/plain').send('Unsupported file type for video streaming');
    return;
  }

  // Resolution + containment lives in fileResolver.ts — see its header.
  const resolved = resolveLibraryFile(filePath);
  if (!resolved) {
    res.status(403).type('text/plain').send('Forbidden');
    return;
  }
  const absPath = resolved.abs;

  if (!(await requireLibraryReachable(res))) return;
  try {
    await statLibraryFileForServe(absPath);
  } catch {
    res.status(404).type('text/plain').send('Not found');
    return;
  }

  const mimeType = ext === 'mp4' ? 'video/mp4' : ext === 'mov' ? 'video/quicktime' : 'video/x-msvideo';
  res.type(mimeType);
  res.set('Content-Disposition', contentDispositionHeader('inline', path.basename(absPath)));
  res.set('Cache-Control', 'public, max-age=3600');

  // 'allow': absPath is already contained and vetted above, and 'deny' would 404 every video for a library that
  // lives under a dot-directory (~/.nebulis), same as serveFile.ts.
  res.sendFile(absPath, { acceptRanges: true, dotfiles: 'allow' }, (err) => {
    if (!err) return;
    // A dropped connection mid-stream surfaces here as ECONNABORTED / write
    // after end — not an error worth logging or responding to.
    if (res.headersSent) return;
    const status = errnoCode(err) === 'ENOENT' ? 404 : 500;
    res.status(status).type('text/plain').send('Could not read video');
  });
});

// ─── Thumbnail (on-demand resize with disk cache) ────────────────────────────

/**
 * In-flight thumbnail renders, keyed by cache key.
 *
 * Concurrent requests for the same uncached thumbnail share one sharp decode
 * instead of racing. That matters most for the formats this route exists to
 * convert: a 32-bit float TIFF at sensor resolution is around 100 MB, and the
 * observation page requests the same one more than once on load.
 */
const inFlightThumbnails = new Map<string, Promise<void>>();

async function renderThumbnailOnce(
  cacheKey: string,
  cachePath: string,
  absPath: string,
  w: number,
  h: number,
): Promise<void> {
  const existing = inFlightThumbnails.get(cacheKey);
  if (existing) return existing;

  const work = (async () => {
    fs.mkdirSync(THUMBNAILS_DIR, { recursive: true });
    // Write to a temp path and rename, so a concurrent reader can never pick up
    // a half-written JPEG (sendFile does not coordinate with this write).
    const tmpPath = `${cachePath}.${process.pid}.tmp`;
    try {
      await assertSafeRaster(absPath);
      await sharp(absPath)
        .rotate()
        .resize(w, h, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 80, progressive: true })
        .toFile(tmpPath);
      await fs.promises.rename(tmpPath, cachePath);
    } catch (err) {
      try { await fs.promises.rm(tmpPath, { force: true }); } catch { /* best effort */ }
      throw err;
    }
  })().finally(() => {
    inFlightThumbnails.delete(cacheKey);
  });

  inFlightThumbnails.set(cacheKey, work);
  return work;
}

// Where the pictured object sits, for the slideshow's Zoom out style. Not under /file/, which is public for <img> tags.
router.get('/focus', burstyRateLimiter, async (req: Request, res: Response) => {
  const filePath = queryString(req.query.path);
  if (!filePath) {
    res.apiError(400, 'MISSING_PATH', 'Missing path');
    return;
  }
  if (!(await requireLibraryReachable(res))) return;
  try {
    res.apiSuccess({ focus: await findSlideFocus(filePath) });
  } catch (err) {
    if (err instanceof AnnotateInputError) {
      res.apiError(err.status, 'FOCUS_UNAVAILABLE', err.message);
      return;
    }
    res.apiError(500, 'FOCUS_FAILED', err instanceof Error ? err.message : 'Failed');
  }
});

router.get('/file/thumbnail', async (req: Request, res: Response) => {
  const filePath = queryString(req.query.path);
  if (!filePath) {
    res.status(400).send('Missing path');
    return;
  }

  // Ceiling is the full-screen preview tier (previewUrl asks for 2048); the
  // grid card asks for the 400 default. Anything larger than 2048 is past what
  // any client displays and just bloats the on-disk thumbnail cache.
  const w = Math.min(Math.max(parseInt(queryString(req.query.w) || '400', 10) || 400, 32), 2048);
  const h = Math.min(Math.max(parseInt(queryString(req.query.h) || '400', 10) || 400, 32), 2048);

  // Only serve image files — reject FITS/video. No library pipeline can ever
  // produce a .webp (not in ALLOWED_UPLOAD_EXTS above, PROCESSED_FORMATS in
  // lib/library/processed.ts, or REAL_EXTENSIONS in lib/telescopeFiles.ts),
  // so it was dead and inconsistent here; keep this list matching those.
  const ext = filePath.split('.').pop()?.toLowerCase() || '';
  if (!['jpg', 'jpeg', 'png', 'tif', 'tiff'].includes(ext)) {
    res.status(415).send('Unsupported file type for thumbnail');
    return;
  }

  // Resolution + containment lives in fileResolver.ts — see its header.
  const resolved = resolveLibraryFile(filePath);
  if (!resolved) {
    res.status(403).send('Forbidden');
    return;
  }
  if (!(await requireLibraryReachable(res))) return;
  const absPath = await locateStoredFile(resolved.abs);

  // Cache key includes mtime, matching the object-thumbnail route above: without
  // it an in-place overwrite (a re-import replacing the same filename) serves the
  // old thumbnail forever. `stat` doubles as the existence guard.
  let mtimeMs = 0;
  try {
    mtimeMs = (await statLibraryFileForServe(absPath)).mtimeMs;
  } catch (err) {
    respondFsGuardError(res, err);
    return;
  }
  const cacheKey = fileThumbnailDiskCacheKey(filePath, w, h, mtimeMs);
  const cachePath = path.join(THUMBNAILS_DIR, `${cacheKey}.jpg`);

  try {
    if (!fs.existsSync(cachePath)) {
      // Single-flight per cache key. This route converts formats a browser
      // cannot display, which now includes a Dwarf's ~100 MB 32-bit float
      // `img_stacked_all.tif`. An observation page asks for the same file twice
      // at once (hero plus grid card), and without this each request starts its
      // own 100 MB decode. `runRender` additionally caps how many *distinct*
      // renders run at once so a calendar-load burst can't starve the
      // threadpool (which used to surface as 5s timeouts → 404s here).
      if (!(await takeRenderTurn(req, res))) return;
      await runRender(() => renderThumbnailOnce(cacheKey, cachePath, absPath, w, h));
    }

    res.set('Content-Type', 'image/jpeg');
    res.set('Cache-Control', 'public, max-age=86400');
    // cachePath is built from a hash key we generate, never from request input, so dotfiles are safe to
    // allow. Without this Express 404s any file whose absolute path has a hidden directory in it
    // (e.g. DATA_DIR=~/.nebulis/data), which blanked every thumbnail.
    res.sendFile(cachePath, { dotfiles: 'allow' });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Thumbnail generation failed';
    // Explicit text/plain: res.send(string) defaults to text/html, and this
    // message can carry the request's own `path` query value (e.g. inside an
    // ENOENT message), which the browser would otherwise be free to render
    // and, in principle, execute as markup.
    res.status(500).type('text/plain').send(msg);
  }
});

/** `size=` of the two rendering routes; anything else is the grid thumbnail. */
const renderTier = (size: unknown): 'thumb' | 'preview' | 'print' => (size === 'preview' || size === 'print' ? size : 'thumb');

// ─── FITS thumbnail (colorized MTF autostretch → JPEG, generate-if-missing) ──
//
// Serves the pre-rendered JPEG for a FITS sub-frame so clients (mobile
// especially) never download and decode the full multi-MB FITS just to show a
// preview. Thumbnails are generated eagerly on import; this route lazily
// generates any that are missing (older imports, or the 1024px preview tier
// which is not pre-generated) and caches the result on disk next to the file.
router.get('/fits-thumbnail', async (req: Request, res: Response) => {
  const filePath = queryString(req.query.path);
  if (!filePath) {
    res.status(400).send('Missing path');
    return;
  }

  // `look=viewer` is the web lightbox asking for the preview at the FITS viewer's own darker sky.
  const size = renderTier(req.query.size);
  const tier: FitsThumbnailTier = size === 'preview' && req.query.look === 'viewer' ? 'viewer' : size;

  // Only FITS files have a renderable thumbnail.
  if (!/\.f(?:it|its|ts)$/i.test(filePath)) {
    res.status(415).send('Unsupported file type for FITS thumbnail');
    return;
  }

  // Resolution + containment lives in fileResolver.ts — see its header.
  const resolved = resolveLibraryFile(filePath);
  if (!resolved) {
    res.status(403).send('Forbidden');
    return;
  }
  const absPath = resolved.abs;

  if (!(await requireLibraryReachable(res))) return;

  let sourceStat: fs.Stats;
  try {
    sourceStat = await statLibraryFileForServe(absPath);
  } catch (err) {
    respondFsGuardError(res, err);
    return;
  }

  // A linked file's preview is kept in our own cache, never beside the user's file.
  const linkedThumbPath = resolved.sourceId
    ? linkedThumbnailPath(absPath, sourceStat, path.basename(fitsThumbnailPath(absPath, tier)))
    : undefined;
  const thumbPath = linkedThumbPath ?? fitsThumbnailPath(absPath, tier);
  try {
    // A cache hit costs one stat; only a missing or out-of-date render takes a slot, so a warm burst
    // never queues. A managed render is out of date when the FITS is newer than it, which is what
    // makes a re-downloaded frame show its own pixels instead of the ones it replaced.
    const needsRender = linkedThumbPath
      ? !hasFitsRender(linkedThumbPath)
      : await fitsThumbnailIsStale(absPath, thumbPath);
    if (needsRender) {
      if (!(await takeRenderTurn(req, res))) return;
      await runRender(() => generateFitsThumbnail(absPath, tier, linkedThumbPath));
    }
    // Read + send the buffer rather than res.sendFile: the thumbnail lives in a
    // `.thumbs/` directory, and Express's sendFile (via `send`) defaults to
    // dotfiles:'ignore', which 404s any path with a dot-prefixed segment.
    const data = await fs.promises.readFile(thumbPath);
    res.set('Content-Type', 'image/jpeg');
    res.set('Cache-Control', 'public, max-age=86400');
    res.send(data);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'FITS thumbnail generation failed';
    // The file is at fault, not the server: it is broken, or holds something that cannot be drawn.
    if (await fitsProblem(absPath) || /^(?:Invalid FITS|FITS file has zero dimensions)/.test(msg)) {
      res.apiError(422, 'FITS_DAMAGED', 'This FITS file is empty or damaged and cannot be shown.');
      return;
    }
    // See the /file/thumbnail route above — explicit text/plain so a `path`
    // value reflected into the error message is never eligible for the
    // browser to render as HTML.
    res.status(500).type('text/plain').send(msg);
  }
});

// ─── TIFF thumbnail (linear-float MTF autostretch → JPEG, generate-if-missing) ──
//
// A Dwarf's `img_stacked_all.tif` master stack is ~100 MB of 32-bit float
// scene-linear data. sharp's normal resize+encode reads it as clipped-white
// (see server/lib/tiffThumbnail.ts for the measurements), so this route
// exists the same way /fits-thumbnail does: decode the true samples and
// autostretch before ever handing bytes to sharp, then cache the JPEG.
router.get('/tiff-thumbnail', async (req: Request, res: Response) => {
  const filePath = queryString(req.query.path);
  if (!filePath) {
    res.status(400).send('Missing path');
    return;
  }

  const tier: TiffThumbnailTier = renderTier(req.query.size);

  if (!/\.tiff?$/i.test(filePath)) {
    res.status(415).send('Unsupported file type for TIFF thumbnail');
    return;
  }

  // Resolution + containment lives in fileResolver.ts — see its header.
  const resolved = resolveLibraryFile(filePath);
  if (!resolved) {
    res.status(403).send('Forbidden');
    return;
  }
  if (!(await requireLibraryReachable(res))) return;
  const absPath = await locateStoredFile(resolved.abs);

  let sourceStat: fs.Stats;
  try {
    sourceStat = await statLibraryFileForServe(absPath);
  } catch (err) {
    respondFsGuardError(res, err);
    return;
  }

  // A linked file's preview is kept in our own cache, never beside the user's file.
  const linkedThumbPath = resolved.sourceId
    ? linkedThumbnailPath(absPath, sourceStat, path.basename(tiffThumbnailPath(absPath, tier)))
    : undefined;
  const thumbPath = linkedThumbPath ?? tiffThumbnailPath(absPath, tier);
  try {
    if (!fs.existsSync(thumbPath)) {
      if (!(await takeRenderTurn(req, res))) return;
      await runRender(() => generateTiffThumbnail(absPath, tier, linkedThumbPath));
    }
    // Read + send the buffer rather than res.sendFile: the thumbnail lives in
    // a `.thumbs/` directory, and Express's sendFile (via `send`) defaults to
    // dotfiles:'ignore', which 404s any path with a dot-prefixed segment.
    const data = await fs.promises.readFile(thumbPath);
    res.set('Content-Type', 'image/jpeg');
    res.set('Cache-Control', 'public, max-age=86400');
    res.send(data);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'TIFF thumbnail generation failed';
    res.status(500).type('text/plain').send(msg);
  }
});

// ─── Capture summaries for every night of one object ─────────────────────────

/**
 * What the device recorded for each observing night of this object, keyed by
 * night. One indexed query and no filesystem work, which is what makes it
 * cheap enough for the object page to ask for on load.
 *
 * Deliberately not the same thing as `/integration`: that one opens every
 * sub-frame's FITS header to estimate exposure. This reads the device's own
 * sidecar, so it is both exact and free, and simply has nothing to say for a
 * telescope that writes no sidecar. An absent night means "not recorded", never
 * "zero", and the UI must render it as absent.
 */
router.get('/objects/:objectId/capture', (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const byNight = new Map<string, CaptureInfoRow[]>();
  for (const row of getCaptureInfoForObject(objectId)) {
    if (!row.sessionDate) continue;
    const rows = byNight.get(row.sessionDate);
    if (rows) rows.push(row);
    else byNight.set(row.sessionDate, [row]);
  }

  const result: Record<string, SessionCaptureSummary> = {};
  for (const [date, rows] of byNight) {
    const summary = summarizeSessionCapture(rows);
    if (summary) result[date] = summary;
  }
  res.apiSuccess(result);
});

// ─── Integration stats, per night ───────────────────────────────

router.get('/objects/:objectId/integration', async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  try {
    if (!(await requireLibraryReachable(res))) return;
    const stats = await getLocalIntegrationStats(objectId);
    res.apiSuccess(stats);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to compute integration stats';
    res.apiError(500, 'STATS_FAILED', message);
  }
});

// ─── Integration per filter + goals ──────────────────────────────────────────
// See server/lib/library/integration.ts. The same nights as /integration above,
// grouped by filter, with the object's variants on request.

const FilterNameSchema = z.string().trim().min(1).max(MAX_FILTER_NAME_LENGTH);

const IntegrationGoalsSchema = z.object({
  goals: z.array(z.object({
    filter: FilterNameSchema.nullable().optional().transform(v => v ?? null),
    goalSec: z.number().int().min(0).max(MAX_GOAL_SEC),
  })).max(50),
});

const FilterAliasesSchema = z.object({
  aliases: z.array(z.object({
    alias: FilterNameSchema,
    canonical: FilterNameSchema,
  })).max(500),
});

router.get('/objects/:objectId/integration/filters', async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  try {
    if (!(await requireLibraryReachable(res))) return;
    // The object page covers an object's variants; other callers ask about the one object.
    const ids = req.query.includeVariants === 'true' ? resolveVariantIds(objectId, req.userId ?? '') : [objectId];
    res.apiSuccess(await getIntegrationBreakdownAsync(objectId, ids));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to compute integration per filter';
    res.apiError(500, 'STATS_FAILED', message);
  }
});

// Signal-to-noise reached and hours left per filter (server/lib/library/signalToNoise.ts).
router.get('/objects/:objectId/integration/snr', async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  try {
    if (!(await requireLibraryReachable(res))) return;
    const ids = req.query.includeVariants === 'true' ? resolveVariantIds(objectId, req.userId ?? '') : [objectId];
    res.apiSuccess(await objectSignalToNoise(objectId, ids));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to estimate the signal-to-noise';
    res.apiError(500, 'STATS_FAILED', message);
  }
});

router.get('/integration/progress', async (_req: Request, res: Response) => {
  try {
    if (!(await requireLibraryReachable(res))) return;
    res.apiSuccess(await getIntegrationProgressForGoalObjects());
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to compute integration progress';
    res.apiError(500, 'STATS_FAILED', message);
  }
});

router.put('/objects/:objectId/integration/goals', requireAdmin, (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const parsed = IntegrationGoalsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  try {
    res.apiSuccess(setIntegrationGoals(objectId, parsed.data.goals));
  } catch (err) {
    if (err instanceof RangeError) {
      res.apiError(422, 'VALIDATION_ERROR', err.message);
      return;
    }
    throw err;
  }
});

router.get('/filter-aliases', (_req: Request, res: Response) => {
  res.apiSuccess(getFilterAliases());
});

router.put('/filter-aliases', requireAdmin, (req: Request, res: Response) => {
  const parsed = FilterAliasesSchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  res.apiSuccess(setFilterAliases(parsed.data.aliases));
});

// ─── FITS header (local file) ─────────────────────────────────────────────────

router.get('/headers', async (req: Request, res: Response) => {
  const filePath = queryString(req.query.path);
  if (!filePath) {
    res.apiError(400, 'MISSING_PATH', 'Query parameter "path" is required');
    return;
  }
  if (!(await requireLibraryReachable(res))) return;

  const header = getLocalFitsHeader(filePath);
  if (!header) {
    res.apiError(404, 'NOT_FOUND', 'File not found in local library');
    return;
  }

  const essential = ['SIMPLE', 'BITPIX', 'NAXIS', 'NAXIS1', 'NAXIS2', 'BZERO', 'BSCALE'];
  const observation = ['OBJECT', 'DATE-OBS', 'EXPTIME', 'EXPOSURE', 'GAIN', 'EGAIN', 'FILTER', 'INSTRUME'];
  const coordinates = ['RA', 'DEC', 'CRVAL1', 'CRVAL2', 'OBJCTRA', 'OBJCTDEC', 'SITELAT', 'SITELONG'];
  const sensor = ['CCD-TEMP', 'TEMPERAT', 'TEMP', 'XBINNING', 'YBINNING', 'FOCUSPOS', 'IMAGETYP'];
  const quality = ['HFR', 'FWHM', 'STARS', 'STARCOUNT', 'STARCNT', 'BACKGND', 'PEDESTAL', 'NOISE', 'SKYLEVEL'];

  const categorized = {
    essential: header.cards.filter(c => essential.includes(c.key)),
    observation: header.cards.filter(c => observation.includes(c.key)),
    coordinates: header.cards.filter(c => coordinates.includes(c.key)),
    sensor: header.cards.filter(c => sensor.includes(c.key)),
    quality: header.cards.filter(c => quality.includes(c.key)),
    other: header.cards.filter(c =>
      !essential.includes(c.key) && !observation.includes(c.key) &&
      !coordinates.includes(c.key) && !sensor.includes(c.key) &&
      !quality.includes(c.key) && c.key !== 'COMMENT' && c.key !== 'HISTORY' && c.key !== ''
    ),
    comments: header.cards.filter(c => c.key === 'COMMENT' || c.key === 'HISTORY'),
  };

  res.apiSuccess({ cards: header.cards, values: header.values, categorized });
});

// ─── ZIP download (local files only) ─────────────────────────────────────────

// Mint a short-lived signed URL for the whole-object ZIP below. Authenticated
// (any signed-in role — a download is a read), because the browser's <a download>
// click that ultimately hits the ZIP route cannot send an Authorization header.
// The returned URL carries `?t=<token>` which server/middleware/auth.ts verifies
// against this exact path. See lib/downloadToken.ts.
const DownloadLinkBodySchema = z.object({
  fileType: z.string().optional(),
  date: z.string().optional(),
  includeVariants: z.boolean().optional(),
});

router.post('/download/objects/:objectId/link', strictRateLimiter, (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const parsed = DownloadLinkBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(400, 'INVALID_BODY', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const { fileType, date, includeVariants } = parsed.data;

  // Scope must match the prefix-stripped path the browser GET produces, which
  // the auth middleware compares against decodeURIComponent(req.path).
  const scope = `/library/download/objects/${objectId}`;
  const token = mintDownloadToken(scope);

  const params = new URLSearchParams();
  if (fileType) params.set('fileType', fileType);
  if (date) params.set('date', date);
  if (includeVariants) params.set('includeVariants', 'true');
  params.set('t', token);

  res.apiSuccess({
    url: `/api/v1/library/download/objects/${encodeURIComponent(objectId)}?${params.toString()}`,
    expiresInMs: DOWNLOAD_TOKEN_TTL_MS,
  });
});

/**
 * Entry names for one ZIP of library files. A managed path is already
 * `<folderName>/...` and is kept. A linked path is `@src/<sourceId>/...`, which
 * means nothing to the user, so the file goes under its object's folder name.
 * With `flatDir` every file goes straight into that folder. A name already
 * taken gets `-2`, `-3`.
 */
function zipEntryNamer(flatDir: string | null = null) {
  const used = new Set<string>();
  return (libPath: string, objectId: string, linked: boolean): string => {
    const base = path.basename(libPath);
    let wanted = libPath;
    if (flatDir) wanted = `${flatDir}/${base}`;
    else if (linked) wanted = `${getObjectFolderName(objectId)}/${base}`;
    const ext = path.extname(wanted);
    const stem = ext ? wanted.slice(0, -ext.length) : wanted;
    let name = wanted;
    for (let n = 2; used.has(name); n++) name = `${stem}-${n}${ext}`;
    used.add(name);
    return name;
  };
}

// Shared by the summary route (below) and the ZIP stream route, so "how many
// files / how many bytes" can never drift from what actually gets zipped.
function resolveObjectDownloadFiles(
  objectId: string,
  userId: string,
  opts: { fileType?: string; sessionDate?: string; includeVariants?: boolean },
) {
  // `includeVariants` pulls in files from every variant of this object (e.g.
  // M8 + M8_Mosaic), matching what the web UI's "Observations" grid and
  // session count show. Without it, "Download All" silently omits any date
  // that only exists under a variant id. Same family-discovery logic as the
  // `/sessions?includeVariants=true` route above.
  let ids = [objectId];
  if (opts.includeVariants) {
    const all = getLocalObjects(userId);
    const grouped = groupByVariants(all);
    const family = grouped.find(g => g.id === objectId || g.variants.some(v => v.objectId === objectId));
    ids = family ? [family.id, ...family.variants.map(v => v.objectId)] : [objectId];
  }
  let files = ids.flatMap(id => getLocalFiles(id, opts.sessionDate).map(f => ({ ...f, objectId: id })));
  files = files.filter(f => !f.isThumbnail);
  if (opts.fileType && opts.fileType !== 'all') {
    files = files.filter(f => f.type === opts.fileType);
  }
  return files;
}

// Lets the web UI show "X files, Y GB" in a confirmation dialog before the
// user commits to zipping and downloading the whole object. Cheap: the file
// stat work it does is the same `getLocalFiles` walk the ZIP route already
// pays for, just without archiver in the loop.
router.get('/download/objects/:objectId/summary', strictRateLimiter, async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const fileType = queryString(req.query.fileType);
  const sessionDate = queryString(req.query.date);
  const includeVariants = req.query.includeVariants === 'true';

  try {
    if (!(await requireLibraryReachable(res))) return;
    const files = resolveObjectDownloadFiles(objectId, req.userId ?? '', { fileType, sessionDate, includeVariants });
    const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
    res.apiSuccess({ fileCount: files.length, totalBytes });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to summarize download';
    res.apiError(500, 'DOWNLOAD_SUMMARY_FAILED', message);
  }
});

router.get('/download/objects/:objectId', strictRateLimiter, async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const fileType = queryString(req.query.fileType); // 'image', 'fits', 'all'
  const sessionDate = queryString(req.query.date);
  const includeVariants = req.query.includeVariants === 'true';

  try {
    if (!(await requireLibraryReachable(res))) return;
    const files = resolveObjectDownloadFiles(objectId, req.userId ?? '', { fileType, sessionDate, includeVariants });

    if (files.length === 0) {
      res.apiError(404, 'NO_FILES', 'No files match the filter criteria');
      return;
    }

    const zipName = `${objectId}${sessionDate ? `_${sessionDate}` : ''}.zip`;
    res.set('Content-Type', 'application/zip');
    res.set('Content-Disposition', contentDispositionHeader('attachment', zipName));

    const archive = archiver('zip', { zlib: { level: 1 } });
    archive.on('error', (err: Error) => {
      if (!res.headersSent) res.status(500).type('text/plain').send(err.message);
    });
    archive.pipe(res);

    const entryName = zipEntryNamer();
    for (const f of files) {
      // Resolved through fileResolver.ts rather than joined onto LIBRARY_DIR:
      // a linked file is not under it, and would silently drop out of the ZIP.
      const resolved = resolveLibraryFile(f.path);
      if (resolved && fs.existsSync(resolved.abs)) {
        archive.file(resolved.abs, { name: entryName(f.path, f.objectId, resolved.sourceId !== null) });
      }
    }

    await archive.finalize();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Download failed';
    if (!res.headersSent) res.status(500).type('text/plain').send(message);
  }
});

// ─── Multi-session subframe ZIP ───────────────────────────────────────────────
//
// Three-phase flow:
//   1. POST /download/objects/:objectId/subframes
//      Validates request, kicks off async ZIP build, returns { jobId, filesTotal }.
//   2. GET  /download/status/:jobId   (poll every ~500ms)
//      Returns { status, filesDone, filesTotal, elapsedMs } while running,
//      adds { token, size } on done, adds { error } on failure.
//   3. GET  /download/tmp/:token      (auth-free — token IS the credential)
//      Serves the ZIP from disk, deletes it afterwards.

interface TempDownload {
  filePath: string;
  filename: string;
  expiresAt: number;
}
const tempDownloads = new Map<string, TempDownload>();
const MAX_TEMP_DOWNLOADS = 200;

interface ArchiveJob {
  filesTotal: number;
  filesDone: number;
  status: 'running' | 'done' | 'error' | 'cancelled';
  token?: string;
  filename?: string;
  size?: number;
  error?: string;
  startedAt: number;
  expiresAt: number;
  /** Set once the ZIP build starts; aborts the archiver + removes the partial file. */
  abort?: () => void;
}
const archiveJobs = new Map<string, ArchiveJob>();
const MAX_ARCHIVE_JOBS = 200;

/** Prefix every temp download ZIP is written with (`os.tmpdir()`). Used by the
 *  boot sweep below to find files a previous process left behind. */
const TEMP_DOWNLOAD_PREFIX = 'nebulis-';

/**
 * Delete the ZIP behind a cache entry and drop the entry. Every removal path
 * (expiry, eviction, one-shot serve) goes through here: deleting the map entry
 * alone left the file on disk forever, because the sweeper only ever looks at
 * entries still in the map.
 */
function deleteTempDownload(token: string): void {
  const meta = tempDownloads.get(token);
  if (!meta) return;
  tempDownloads.delete(token);
  fs.unlink(meta.filePath, () => { /* best-effort: the boot sweep also covers it */ });
}

/**
 * How old a `nebulis-*.zip` must be before the sweep treats it as left behind.
 * A younger one can belong to another live Nebulis process: a second server on
 * the same machine, or a test worker (each test file runs in its own process),
 * and nothing marks a ZIP as in use across processes. A download token expires
 * after 30 minutes, so an hour is past any build or handout this process could
 * still be serving.
 */
export const ORPHANED_TEMP_DOWNLOAD_AGE_MS = 60 * 60 * 1000;

/**
 * Remove `nebulis-*.zip` files no entry in this process owns. Without this a
 * restart orphaned every ZIP the previous process had handed out (the map is
 * in-memory, so the tokens die with the process and the files were never
 * referenced again). Files younger than ORPHANED_TEMP_DOWNLOAD_AGE_MS are left
 * alone, so a sweep in one process never deletes a ZIP another live process is
 * still building or handing out. Runs at module load and with the periodic
 * cleanup below, both off the request path.
 */
export function sweepOrphanedTempDownloads(dir: string = os.tmpdir(), now: number = Date.now()): void {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return; // unreadable temp dir: nothing we can safely do
  }
  const cutoff = now - ORPHANED_TEMP_DOWNLOAD_AGE_MS;
  for (const name of names) {
    if (!name.startsWith(TEMP_DOWNLOAD_PREFIX) || !name.endsWith('.zip')) continue;
    const filePath = path.join(dir, name);
    let owned = false;
    for (const meta of tempDownloads.values()) {
      if (meta.filePath === filePath) { owned = true; break; }
    }
    if (owned) continue;
    // Only our own UUID-named archives: `nebulis-<uuid>.zip`.
    if (!/^nebulis-[0-9a-f-]{36}\.zip$/i.test(name)) continue;
    let mtimeMs: number;
    try {
      mtimeMs = fs.statSync(filePath).mtimeMs;
    } catch {
      continue; // gone since the listing: nothing to do
    }
    if (mtimeMs > cutoff) continue; // possibly another live process's ZIP
    try {
      fs.unlinkSync(filePath);
    } catch { /* best-effort: the next sweep covers it */ }
  }
}
sweepOrphanedTempDownloads();

// Periodic cleanup — remove expired tokens and jobs, and catch a ZIP a
// previous process left behind that was too young for the boot sweep. unref:
// importing this router (e.g. tests/backend/routeDecoding.test.ts) must not pin
// the process's event loop open on a 10-minute interval no one is waiting on.
setInterval(() => {
  const now = Date.now();
  sweepOrphanedTempDownloads(os.tmpdir(), now);
  for (const [token, meta] of tempDownloads) {
    if (now > meta.expiresAt) deleteTempDownload(token);
  }
  for (const [id, job] of archiveJobs) {
    if (now > job.expiresAt) dropArchiveJob(id);
  }
}, 10 * 60 * 1000).unref?.();

/** Forget a job, stopping it first if it is still running so it does not keep compressing for nobody. */
function dropArchiveJob(id: string): void {
  archiveJobs.get(id)?.abort?.();
  archiveJobs.delete(id);
}

/** One ZIP entry: a file on disk, or inline text (a README, a manifest). */
interface ZipJobEntry {
  name: string;
  abs?: string;
  content?: string;
  /** For a FITS frame: FILTER and IMAGETYP fixed in the copy (fitsHeaderFix.ts). */
  fits?: FitsHeaderFix;
}

/**
 * Start building a ZIP in the background (phase 1 of the flow below) and return the job id to poll. Shared by the
 * sub-frame download and the stacking export.
 */
function startZipJob(filename: string, entries: ZipJobEntry[]): { jobId: string; filesTotal: number } {
  const tmpPath = path.join(os.tmpdir(), `nebulis-${randomUUID()}.zip`);

  const jobId = randomUUID();
  const job: ArchiveJob = {
    filesTotal: entries.length,
    filesDone: 0,
    status: 'running',
    filename,
    startedAt: Date.now(),
    expiresAt: Date.now() + 30 * 60 * 1000,
  };
  if (archiveJobs.size >= MAX_ARCHIVE_JOBS) {
    const oldest = archiveJobs.keys().next();
    if (!oldest.done) dropArchiveJob(oldest.value);
  }
  archiveJobs.set(jobId, job);

  // Build ZIP asynchronously
  const output = fs.createWriteStream(tmpPath);
  const archive = archiver('zip', { zlib: { level: 1 } });

  // Cancellation: the client's "Cancel" now actually stops the server work
  // instead of only halting the poll. abort() clears the pending file queue,
  // detaches the pipes, and we drop the partial ZIP.
  job.abort = () => {
    if (job.status !== 'running') return;
    job.status = 'cancelled';
    try { archive.abort(); } catch { /* best effort */ }
    fs.unlink(tmpPath, () => {});
  };

  archive.on('entry', () => { job.filesDone++; });

  output.on('close', () => {
    // 'close' also follows an 'error', and the file is gone by then: only a job still running finished cleanly.
    if (job.status === 'cancelled') { fs.unlink(tmpPath, () => {}); return; }
    if (job.status !== 'running') return;
    const token = randomUUID();
    if (tempDownloads.size >= MAX_TEMP_DOWNLOADS) {
      // Evict AND delete: dropping only the map entry leaked the ZIP (the
      // per-token expiry sweeper never sees an entry that is no longer there).
      const oldest = tempDownloads.keys().next().value;
      if (oldest !== undefined) deleteTempDownload(oldest);
    }
    tempDownloads.set(token, { filePath: tmpPath, filename, expiresAt: Date.now() + 10 * 60 * 1000 });
    job.status = 'done';
    job.token = token;
    job.size = archive.pointer();
  });

  archive.on('error', (err: Error) => {
    fs.unlink(tmpPath, () => {});
    if (job.status === 'cancelled') return;
    job.status = 'error';
    job.error = err.message;
  });

  // A Writable with no 'error' listener turns a full or unwritable temp volume into an uncaught exception, which
  // ends the whole server. Fail only this job instead.
  output.on('error', () => {
    try { archive.abort(); } catch { /* best effort */ }
    fs.unlink(tmpPath, () => {});
    if (job.status !== 'running') return;
    job.status = 'error';
    job.error = 'Could not write the archive to the temp folder.';
  });

  archive.pipe(output);

  for (const entry of entries) {
    if (entry.content !== undefined) archive.append(entry.content, { name: entry.name });
    else if (entry.abs && entry.fits && isPlainFits(entry.abs)) archive.append(fixedFitsStream(entry.abs, entry.fits), { name: entry.name });
    else if (entry.abs) archive.file(entry.abs, { name: entry.name });
  }
  archive.finalize().catch(() => { /* surfaced through the archive 'error' handler above */ });
  return { jobId, filesTotal: entries.length };
}

// Filter query — returns distinct filter names found across sub-frames for the given dates
router.post('/download/objects/:objectId/subframe-filters', strictRateLimiter, (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const bodyParsed = z.object({
    dates: z.array(z.string()).min(1),
    includeVariants: z.boolean().optional(),
  }).safeParse(req.body);
  if (!bodyParsed.success) {
    res.apiError(400, 'INVALID_DATES', 'dates must be a non-empty array');
    return;
  }
  // A mosaic/Ha/etc. variant's sub-frames live in that variant's own object
  // folder, not the base object's — see resolveVariantIds. Uses getLocalFiles
  // (same layout-aware, libraryFiles-backed accessor `getLocalSessions` uses)
  // rather than a flat readdir, because a nested object stores files under
  // per-session subfolders that a flat listing never sees.
  const ids = bodyParsed.data.includeVariants ? resolveVariantIds(objectId, req.userId ?? '') : [objectId];
  const filters = new Set<string>();
  for (const id of ids) {
    for (const date of bodyParsed.data.dates) {
      for (const f of getLocalFiles(id, date)) {
        if (f.fileType === 'sub' && f.filter) filters.add(f.filter);
      }
    }
  }
  res.apiSuccess({ filters: [...filters].sort() });
});

/** Library paths of a night's raw frames that are not kept (the user's reject, or graded bad). Empty for a night with
 *  no analysis and no review. */
function notKeptSubFrames(objectId: string, night: string): Set<string> {
  if (!NIGHT_DATE_RE.test(night)) return new Set();
  return new Set(buildSessionReport([objectId], night).frames.filter(f => !f.kept).map(f => f.path));
}

/** One raw sub-frame picked for a download. */
interface PickedSubFrame {
  /** The object (or variant) folder it belongs to. */
  id: string;
  libPath: string;
  night: string;
  name: string;
  size: number;
  filter: string | null;
  /** The filter's canonical name, the one the stacking plan groups the file under. */
  planFilter: string | null;
  /** Where the bytes are: in the library, or in a linked folder. */
  abs: string;
  /** In a linked folder (its own layout in a zip). */
  linked: boolean;
}

/** A picked sub-frame the index still lists but that is no longer on disk. */
interface MissingSubFrame { libPath: string; night: string; name: string }

/**
 * The raw sub-frames a sub-frame download asks for: the nights, then the filters and the kept frames when given. Shared
 * by the ZIP job and the file list, so both always pick the same frames. Answers the error itself and returns null on a
 * bad body, an unknown object or nothing to send.
 */
function pickSubFrames(req: Request, res: Response): { objectId: string; body: z.infer<typeof SubframesBodySchema>; frames: PickedSubFrame[]; missing: MissingSubFrame[] } | null {
  const objectId = String(req.params.objectId);
  const bodyParsed = SubframesBodySchema.safeParse(req.body);
  if (!bodyParsed.success) {
    res.apiError(400, 'INVALID_DATES', bodyParsed.error.issues[0]?.message ?? 'dates must be a non-empty array');
    return null;
  }
  const { dates, filters, includeVariants, keptOnly } = bodyParsed.data;

  // A filter is asked for by the name its files carry ("Halpha") or by the one the stacking plan groups them under
  // ("Ha", the canonical name after the built-in and user aliases): both pick the same files.
  const aliases = getFilterAliasMap();
  const canonicalOf = (raw: string | null | undefined): string | null => normalizeFilterName(raw, aliases) || null;
  const filterSet = filters && filters.length > 0 ? new Set(filters) : null;
  const canonicalSet = filters && filters.length > 0 ? new Set(filters.map(canonicalOf).filter((f): f is string => f !== null)) : null;
  // A mosaic/Ha/etc. variant's sub-frames live in that variant's own object
  // folder, not the base object's — see resolveVariantIds. Uses getLocalFiles
  // (same layout-aware, libraryFiles-backed accessor `getLocalSessions` uses)
  // rather than a flat readdir, because a nested object stores files under
  // per-session subfolders that a flat listing never sees.
  const ids = includeVariants ? resolveVariantIds(objectId, req.userId ?? '') : [objectId];
  // The database says whether an object exists. A managed folder cannot: a
  // linked-only object has none, its files stay in the folder the user linked.
  if (!ids.some(id => objectStmts.getObject.get(id))) {
    res.apiError(404, 'NOT_FOUND', 'Object not found in local library');
    return null;
  }

  const frames: PickedSubFrame[] = [];
  // The index can list a file that is gone: a linked folder is only checked again when it is rescanned, and a
  // one-time link never is. Such a file would fail on the client, so it is left out and reported apart.
  const missing: MissingSubFrame[] = [];
  for (const id of ids) {
    for (const night of dates) {
      const notKept = keptOnly ? notKeptSubFrames(id, night) : null;
      for (const f of getLocalFiles(id, night)) {
        if (f.fileType !== 'sub') continue;
        if (filterSet !== null && (!f.filter || !(filterSet.has(f.filter) || canonicalSet?.has(canonicalOf(f.filter) ?? '')))) continue;
        if (notKept && notKept.has(f.path)) continue;
        // Never join libPath onto the library folder: a linked file is not in it.
        const resolved = resolveLibraryFile(f.path);
        if (!resolved || !fs.existsSync(resolved.abs)) {
          missing.push({ libPath: f.path, night, name: f.name });
          continue;
        }
        frames.push({ id, libPath: f.path, night, name: f.name, size: f.size, filter: f.filter, planFilter: canonicalOf(f.filter), abs: resolved.abs, linked: resolved.sourceId !== null });
      }
    }
  }

  if (frames.length === 0) {
    res.apiError(404, 'NO_FILES', missing.length > 0
      ? `The ${missing.length} sub-frame(s) of the selected sessions are no longer on disk: rescan the folder they came from`
      : 'No subframes found for the selected sessions');
    return null;
  }
  if (missing.length > 0) log.warn({ objectId, missing: missing.length }, '[library] sub-frames listed in the index but gone from disk');
  return { objectId, body: bodyParsed.data, frames, missing };
}

// The same pick as the ZIP below, as a list to fetch one file at a time from `/library/file` (the PixInsight
// connector). Nothing is built on the server, a file already on the client can be skipped, and `/file` answers Range
// requests, so a cut transfer picks up where it stopped.
router.post('/download/objects/:objectId/subframes/list', strictRateLimiter, async (req: Request, res: Response) => {
  const picked = pickSubFrames(req, res);
  if (!picked) return;
  const { objectId, body } = picked;
  let rigOf: Map<string, string> | null = null;
  if (body.byRig) {
    try {
      const plan = await buildStackingPlan(objectId, body.dates, { includeNotKept: !body.keptOnly });
      // Variant lights (a mosaic, an Ha folder…) are not in the base plan: without this they all fell to RIG_unknown.
      rigOf = await rigFolderByPathWithVariants(plan, objectId, [...new Set(picked.frames.map(f => f.id))], body.dates);
    } catch (err) {
      // Without the plan the files still come, in one tree: better than no download.
      log.warn({ err, objectId }, '[library] sub-frame list: could not split by rig');
    }
  }
  const files = picked.frames.map(f => ({
    path: f.libPath, name: f.name, night: f.night, filter: f.filter, planFilter: f.planFilter, size: f.size,
    ...(rigOf ? { rig: rigOf.get(f.libPath) ?? 'RIG_unknown' } : {}),
  }));
  // The files the index lists but the disk no longer has, so the client can say why they do not come.
  const missing = picked.missing.map(m => ({ path: m.libPath, name: m.name, night: m.night }));
  res.apiSuccess({ files, totalBytes: files.reduce((n, f) => n + f.size, 0), missing });
});

// Phase 1 — start async ZIP job
router.post('/download/objects/:objectId/subframes', strictRateLimiter, (req: Request, res: Response) => {
  const picked = pickSubFrames(req, res);
  if (!picked) return;
  const { objectId, body: { sirilLayout } } = picked;
  const subFrames = picked.frames;

  // Date and time both in the site's zone: this used to join the UTC date to
  // the server's local time, so an evening download in the US was stamped
  // with tomorrow's date and tonight's clock.
  const now = localParts(new Date(), activeSiteTimeZone());
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const datePart = `${now.year}${pad2(now.month)}${pad2(now.day)}`;
  const timePart = `${pad2(now.hour)}${pad2(now.minute)}${pad2(now.second)}`;
  const filename = `${objectId}-${datePart}${timePart}.zip`;
  // By default a managed file keeps its folder structure (see zipEntryNamer),
  // both to avoid same-filename collisions across sessions and to stay
  // meaningful once extracted.
  //
  // With sirilLayout, flatten everything into `<objectFolder>/lights/` so the
  // archive extracts straight into a Siril working folder. Filenames are kept
  // as-is: SeeStar and Dwarf sub-frame names already carry a per-frame timestamp.
  const entryName = zipEntryNamer(sirilLayout ? `${getObjectFolderName(objectId)}/lights` : null);
  const entries: ZipJobEntry[] = [];
  for (const { id, libPath, abs, linked } of subFrames) {
    entries.push({ name: entryName(libPath, id, linked), abs });
  }

  // Respond immediately so client can start polling
  res.apiSuccess(startZipJob(filename, entries));
});

// Phase 2 — poll job status
router.get('/download/status/:jobId', (req: Request, res: Response) => {
  const job = archiveJobs.get(String(req.params.jobId));
  if (!job) {
    res.apiError(404, 'NOT_FOUND', 'Job not found or expired');
    return;
  }
  const payload: Record<string, unknown> = {
    status: job.status,
    filesTotal: job.filesTotal,
    filesDone: job.filesDone,
    elapsedMs: Date.now() - job.startedAt,
  };
  if (job.status === 'done') {
    payload.token = job.token;
    payload.filename = job.filename;
    payload.size = job.size;
    archiveJobs.delete(String(req.params.jobId));
  }
  if (job.status === 'error' || job.status === 'cancelled') {
    payload.error = job.error;
    archiveJobs.delete(String(req.params.jobId));
  }
  res.apiSuccess(payload);
});

// Cancel an in-flight ZIP build. Without this "Cancel" only stopped the client
// poll while the server kept zipping (potentially tens of GB) to the tmp dir.
router.post('/download/status/:jobId/cancel', strictRateLimiter, (req: Request, res: Response) => {
  const jobId = String(req.params.jobId);
  const job = archiveJobs.get(jobId);
  if (job) {
    job.abort?.();
    archiveJobs.delete(jobId);
  }
  // Idempotent: an already-finished / unknown job is a successful no-op.
  res.apiSuccess({ cancelled: true });
});

// Phase 3 — serve pre-built ZIP via one-time token (auth-free; token = credential)
router.get('/download/tmp/:token', (req: Request, res: Response) => {
  const token = String(req.params.token);
  const meta = tempDownloads.get(token);

  if (!meta || Date.now() > meta.expiresAt) {
    res.apiError(404, 'EXPIRED', 'Download link has expired or does not exist');
    return;
  }

  tempDownloads.delete(token);

  res.download(meta.filePath, meta.filename, err => {
    fs.unlink(meta.filePath, () => {});
    if (err && !res.headersSent) res.apiError(500, 'SERVE_FAILED', 'Failed to send file');
  });
});

// ─── Delete local file ────────────────────────────────────────────────────────

router.delete('/file', requireAdmin, (req: Request, res: Response) => {
  if (refuseWhileLibraryBusy(res, 'delete')) return;
  const filePath = queryString(req.query.path);
  if (!filePath) {
    res.apiError(400, 'MISSING_PATH', 'Query parameter "path" is required');
    return;
  }
  try {
    // Read before the file goes: deleting drops the frame's measurement with its library row.
    const deletedFrame = deletedFrameOf(filePath);
    // A linked file is the user's own original: there is no Nebulis copy, so
    // deleting it is permanent. The client has to say it means that.
    const linkedRow = getLinkedFileRow(filePath);
    if (linkedRow) {
      if (queryString(req.query.deleteLinked) !== '1') {
        res.apiError(409, 'LINKED_DELETE_UNCONFIRMED', 'This file is in a linked folder and Nebulis has no other copy. Confirm that you want it deleted from disk.');
        return;
      }
      deleteLinkedFilesFromDisk([linkedRow]);
    } else {
      deleteLocalFile(filePath);
    }
    // The frame's measurement and its decision are keyed by this path, and nothing can ever name it
    // again: leaving them behind grows the store with rows for files that no longer exist.
    forgetFrameAnalysis(filePath);
    // Its measurement still counts in its night, so the frames left keep the grades they were reviewed with.
    if (deletedFrame) keepDeletedFrame(deletedFrame);
    // Nor can it stay an object's picture: the page would wait for it forever.
    forgetGalleryImage(filePath);
    invalidateAllImagesCache();
    res.apiSuccess({ deleted: true });
  } catch (err) {
    if (err instanceof LinkedDeleteError) {
      res.apiError(err.code === 'LINKED_SOURCE_UNAVAILABLE' ? 409 : 500, err.code, err.message);
      return;
    }
    if (err instanceof LinkedFileReadOnlyError) {
      res.apiError(403, err.code, err.message);
      return;
    }
    const message = err instanceof Error ? err.message : 'Delete failed';
    res.apiError(500, 'DELETE_FAILED', message);
  }
});

// ─── Manual observation creation ─────────────────────────────────────────────

const manualUpload = multer({
  defParamCharset: 'utf8', // filenames arrive as UTF-8; multer's default (latin1) garbles them
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, os.tmpdir()),
    filename: (_req, file, cb) => cb(null, `manual_${Date.now()}_${path.basename(file.originalname)}`),
  }),
  limits: { fileSize: 200 * 1024 * 1024, fieldSize: 1 * 1024 * 1024 }, // 200 MB file, 1 MB fields
  fileFilter: (req, file, cb) => {
    const allowed = /\.(jpg|jpeg|png)$/i.test(file.originalname);
    // Refused by the route: skipping the file here alone saved the observation without its photo.
    if (!allowed) req.__refusedImage = file.originalname;
    cb(null, allowed);
  },
});

router.post('/manual-observations', requireAdmin, manualUpload.single('image'), (req: Request, res: Response) => {
  // However this request ends, the received photo does not stay in the temp folder.
  const received = req.file?.path;
  if (received) res.on('finish', () => { fs.promises.rm(received, { force: true }).catch(() => { /* the OS clears its temp folder */ }); });
  if (req.__refusedImage) {
    res.apiError(415, 'UNSUPPORTED_IMAGE_TYPE', 'That photo is not a JPG or PNG, so nothing was saved. Convert it to JPG or PNG and try again.');
    return;
  }

  const { objectName, date, notes, telescopeId } = req.body || {};

  if (!objectName || typeof objectName !== 'string' || !objectName.trim()) {
    res.apiError(400, 'MISSING_OBJECT', 'objectName is required');
    return;
  }
  if (!date || typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    res.apiError(400, 'INVALID_DATE', 'date must be YYYY-MM-DD');
    return;
  }
  if (!isPlausibleCalendarDate(date)) {
    res.apiError(400, 'INVALID_DATE', 'That date is not on the calendar');
    return;
  }
  const parsed = ManualObservationBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(400, 'BAD_REQUEST', 'existingObjectId must be an object id');
    return;
  }

  let imageBuffer: Buffer | null = null;
  let imageExt: string | null = null;

  // req.file is already typed `Express.Multer.File | undefined` by @types/multer.
  const imageFile = req.file;
  if (imageFile) {
    try {
      imageBuffer = fs.readFileSync(imageFile.path);
      imageExt = imageFile.originalname.split('.').pop()?.toLowerCase() || 'jpg';
    } catch (err) {
      log.error({ err }, 'edited_image_read_failed');
      res.locals.errorLogged = true;
      res.apiError(500, 'IMAGE_READ_FAILED', 'The photo could not be read, so nothing was saved. Try again.');
      return;
    }
  }

  log.info(
    { objectName: objectName.trim(), date },
    '[observation] Creating manual observation for %s on %s',
    objectName.trim(), date,
  );
  try {
    const telescopeIdValue = typeof telescopeId === 'string' && telescopeId.trim() ? telescopeId.trim() : null;
    const result = createManualObservation(objectName.trim(), date, imageBuffer, imageExt, telescopeIdValue, parsed.data.existingObjectId);
    invalidateAllImagesCache();

    // Persist notes if provided. A night that already has a note keeps it and gets the new text after it.
    if (notes && typeof notes === 'string' && notes.trim()) {
      appendNote(result.objectId, date, notes.trim());
    }

    res.apiSuccess(result);
  } catch (err) {
    if (err instanceof ObjectDeletedError) {
      res.apiError(409, err.code, err.message);
      return;
    }
    const message = err instanceof Error ? err.message : 'Failed to create observation';
    res.apiError(500, 'CREATE_FAILED', message);
  }
});

// ─── Gallery image ──────────────────────────────────────────────────────────

/** Get the current gallery image path for an object.
 *
 * When no gallery image has been set and the catalog sky-image cache
 * has nothing for this object either, fall back to an existing
 * observation image (thumbnail → stacked → any) and persist it so the
 * UI doesn't show an empty placeholder.
 *
 * Auto-set (non-user-chosen) gallery images are re-evaluated on every
 * call: if a catalog image has since been downloaded, the auto-set
 * fallback is cleared so the catalog image takes over. This self-heals
 * the case where a telescope observation image was set as the fallback
 * before the Caldwell/catalog prefetch ran.
 */
router.get('/objects/:objectId/gallery-image', async (req: Request, res: Response) => {
  if (!(await requireLibraryReachable(res))) return;
  const objectId = String(req.params.objectId);
  const catalogId = normalizeCatalogId(objectId);
  const row = getGalleryImageRow(objectId);
  let galleryImage = row.galleryImage;

  // A picture whose file is gone (deleted before deletes cleared it, or removed
  // on disk) is dropped here, chosen or not, so the object falls back to its
  // automatic picture. Returned as-is, the page loads it, gets a 404, retries,
  // gets the same path back and spins with no way to change it.
  if (galleryImage && isMissingLibraryPicture(galleryImage)) {
    log.warn({ objectId, galleryImage }, '[gallery] %s: picture %s is missing from the library; back to automatic', objectId, galleryImage);
    forgetGalleryImage(galleryImage);
    row.userSet = false;
    galleryImage = null;
  }

  const settings = getSettingsData();
  const preferTelescope = typeof settings.galleryImageSource === 'string'
    ? settings.galleryImageSource === 'telescope'
    : false;

  // Re-evaluate auto-set fallbacks: clear if a catalog image is now available
  // and the user hasn't chosen to prefer telescope images. If they prefer
  // telescope, keep the auto-set telescope image so the detail header matches
  // the library card (which also respects galleryImageSource).
  if (galleryImage && !row.userSet && !preferTelescope && hasCachedCatalogImage(catalogId)) {
    clearAutoGalleryImage(objectId);
    galleryImage = null;
  }

  const resolvedId = caldwellToNgcId(catalogId) ?? catalogId;

  // Set a fallback observation image only when no catalog image exists.
  // Also kick off a background DSS2 prefetch so the next request finds the
  // catalog image on disk — preventing the detail header and library card
  // from diverging on first visit.
  if (!hasCachedCatalogImage(catalogId)) {
    if (!galleryImage) {
      const fallback = findFallbackObservationImage(objectId);
      if (fallback) {
        setAutoGalleryImage(objectId, fallback);
        galleryImage = fallback;
      }
    }
    const dsoEntry = getDsoById(resolvedId);
    const fov = fovForEntry(dsoEntry?.majorAxisArcmin ?? null);
    prefetchSkyImage(resolvedId, {
      fov,
      ra: dsoEntry?.ra != null ? dsoEntry.ra * 15 : undefined,
      dec: dsoEntry?.dec,
    }).catch(() => { /* external service unavailable — silent */ });
  }

  // Fill in Wikipedia and Hubble imagery in the background so a later view can
  // upgrade from a bare DSS2 plate — but NOT when the user has pinned a specific
  // master for this object. findCachedMaster ranks hubble > wiki > dss2, so
  // downloading a higher-priority file for a pinned object just leaves it on
  // disk waiting to override the user's choice on some other screen (the exact
  // "my clean image keeps reverting after a restart" complaint). Both functions
  // are already no-ops once their file exists; this only stops the first fetch.
  if (!row.userSet || !(isCatalogSourceSentinel(row.galleryImage ?? '') || isBuiltinArtSentinel(row.galleryImage))) {
    prefetchObjectWiki(resolvedId).catch(() => {});
    prefetchObjectHubble(resolvedId).catch(() => {});
  }

  res.apiSuccess({ objectId, galleryImage, galleryCrop: getGalleryCrop(objectId) });
});

/** Set the gallery image for an object (from an existing library file path).
 *  Pass imagePath=null to reset to the default sky survey image, or
 *  auto=true to clear the user's choice and follow the gallery source setting. */
router.put('/objects/:objectId/gallery-image', requireAdmin, (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const bodyParsed = GalleryImageBodySchema.safeParse(req.body ?? {});
  if (!bodyParsed.success) {
    res.apiError(400, 'INVALID_PATH', bodyParsed.error.issues[0]?.message ?? 'imagePath must be a string or null');
    return;
  }
  const { imagePath, auto } = bodyParsed.data;
  // `auto` is the "Automatic" choice: drop the user's pick and any crop, then
  // leave the object to the gallery source setting. It wins over `imagePath` so
  // a stale client pick cannot re-pin a picture, and it must not reach the null
  // branch below, which would pin the cached sky image as a user choice.
  if (auto === true) {
    try {
      setGalleryImage(objectId, null);
      res.apiSuccess({ objectId, galleryImage: null });
    } catch (err) {
      res.apiError(500, 'SET_FAILED', err instanceof Error ? err.message : 'Failed');
    }
    return;
  }
  if (imagePath !== null && imagePath !== undefined && !imagePath.trim()) {
    res.apiError(400, 'INVALID_PATH', 'imagePath must be a non-empty string or null');
    return;
  }
  try {
    let resolved = imagePath || null;
    // When resetting to default (null), find the stored sky survey image
    if (resolved === null) {
      // getObjectFolderName falls back to the raw objectId on a DB miss, so a
      // crafted objectId with traversal tokens would otherwise escape LIBRARY_DIR.
      const folderName = getObjectFolderName(objectId);
      const LIBRARY_DIR = getLibraryDir();
      const objDir = path.resolve(LIBRARY_DIR, folderName);
      if (!objDir.startsWith(LIBRARY_DIR + path.sep)) {
        res.apiError(400, 'INVALID_OBJECT_ID', 'Object id resolves outside the library');
        return;
      }
      try {
        const skyFile = fs.readdirSync(objDir).find(f => f.startsWith('sky_') && /\.(jpg|jpeg|png)$/i.test(f));
        if (skyFile) resolved = `${folderName}/${skyFile}`;
      } catch { /* dir may not exist */ }
    }
    // A client-supplied imagePath (the common case: picking one of this
    // object's own images — including a linked object's own linked photo, a
    // legitimate case, not a safety exception: the write here is a DB pointer,
    // never the file's bytes) must resolve to a real, indexed file. Without
    // this, a value like "../../../../etc/passwd" gets stored verbatim and
    // later reaches sharp() on the *public*, auth-bypassed /thumbnail route via
    // resolveObjectImagePath. The catalog-source:* sentinel is a fixed
    // literal, not a path, so it's exempt.
    if (resolved !== null && !isCatalogSourceSentinel(resolved) && !isBuiltinArtSentinel(resolved) && !resolveLibraryFile(resolved)) {
      res.apiError(400, 'INVALID_PATH', 'imagePath resolves outside the library');
      return;
    }
    setGalleryImageUserChosen(objectId, resolved);
    res.apiSuccess({ objectId, galleryImage: resolved });
  } catch (err) {
    res.apiError(500, 'SET_FAILED', err instanceof Error ? err.message : 'Failed');
  }
});

/** Set (or clear, with `crop: null`) the zoom/pan crop of the object's picture.
 *  Only meaningful once the user has chosen an image, so it 409s otherwise. */
router.put('/objects/:objectId/gallery-crop', requireAdmin, (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const parsed = GalleryCropBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(400, 'INVALID_CROP', 'crop must be {x, y, zoom} or null');
    return;
  }
  const crop = parsed.data.crop === null ? null : parseGalleryCrop(parsed.data.crop);
  if (!getGalleryImageRow(objectId).userSet) {
    res.apiError(409, 'NO_CHOSEN_IMAGE', 'Choose an image for this object before framing it');
    return;
  }
  setGalleryCrop(objectId, crop);
  res.apiSuccess({ objectId, galleryCrop: crop });
});

/**
 * Set where an object sits in the user's own processing pipeline
 * (unprocessed → processing → processed). A plain user-set label, not
 * derived from processed-image/project-archive counts — see ProcessingStatus's
 * own doc comment in objects.ts for why. `requireAdmin` matches every other
 * object-metadata write in this file (gallery image, telescope reassignment).
 */
router.put('/objects/:objectId/processing-status', requireAdmin, (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const bodyParsed = ProcessingStatusBodySchema.safeParse(req.body ?? {});
  if (!bodyParsed.success) {
    res.apiError(400, 'BAD_REQUEST', bodyParsed.error.issues[0]?.message ?? 'status must be one of unprocessed, processing, processed');
    return;
  }
  try {
    const { status } = bodyParsed.data;
    const updated = setProcessingStatus(objectId, status);
    if (!updated) {
      res.apiError(404, 'NOT_FOUND', `Library object "${objectId}" not found`);
      return;
    }
    if (status === 'processing') advanceProjects(objectId, 'processing');
    else if (status === 'processed') advanceProjects(objectId, 'review');
    res.apiSuccess({ objectId, processingStatus: status });
  } catch (err) {
    res.apiError(500, 'SET_FAILED', err instanceof Error ? err.message : 'Failed');
  }
});

/** Upload a custom gallery image for an object. */
router.post('/objects/:objectId/gallery-image/upload', requireAdmin, manualUpload.single('image'), (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const imageFile = req.file;

  if (!imageFile) {
    res.apiError(400, 'NO_IMAGE', 'No image file uploaded');
    return;
  }

  try {
    // getObjectFolderName falls back to the raw objectId on a DB miss, and the id
    // also goes into the file name below, so it must be a single path segment.
    const folderName = getObjectFolderName(objectId);
    const objDir = resolveContainedObjectDir(objectId);
    if (!objDir || /[\\/]/.test(objectId)) {
      try { fs.unlinkSync(imageFile.path); } catch { /* ignore */ }
      res.apiError(400, 'INVALID_OBJECT_ID', 'Object id resolves outside the library');
      return;
    }
    if (!fs.existsSync(objDir)) {
      fs.mkdirSync(objDir, { recursive: true });
    }

    const ext = imageFile.originalname.split('.').pop()?.toLowerCase() || 'jpg';
    const filename = `gallery_${objectId}.${ext}`;
    const destPath = path.join(objDir, filename);
    try {
      fs.renameSync(imageFile.path, destPath);
    } catch (renameErr) {
      if (isErrnoException(renameErr) && renameErr.code === 'EXDEV') {
        fs.copyFileSync(imageFile.path, destPath);
        fs.unlinkSync(imageFile.path);
      } else {
        throw renameErr;
      }
    }

    const relativePath = `${folderName}/${filename}`;
    setGalleryImageUserChosen(objectId, relativePath);
    res.apiSuccess({ objectId, galleryImage: relativePath });
  } catch (err) {
    try { if (imageFile) fs.unlinkSync(imageFile.path); } catch { /* ignore */ }
    res.apiError(500, 'UPLOAD_FAILED', err instanceof Error ? err.message : 'Upload failed');
  }
});

// ─── Session image (designated raw telescope JPG per session) ─────────────────

router.get('/objects/:objectId/sessions/:date/session-image', (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const date = String(req.params.date);
  const sessionImage = getSessionImage(objectId, date);
  res.apiSuccess({ objectId, date, sessionImage });
});

router.put('/objects/:objectId/sessions/:date/session-image', requireAdmin, strictRateLimiter, (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const date = String(req.params.date);
  const bodyParsed = SessionImageBodySchema.safeParse(req.body ?? {});
  if (!bodyParsed.success) {
    res.apiError(400, 'INVALID_PATH', bodyParsed.error.issues[0]?.message ?? 'imagePath must be a non-empty string or null');
    return;
  }
  const { imagePath } = bodyParsed.data;
  if (imagePath !== null && imagePath !== undefined && !imagePath.trim()) {
    res.apiError(400, 'INVALID_PATH', 'imagePath must be a non-empty string or null');
    return;
  }
  // Stored verbatim and later joined with LIBRARY_DIR for an existence check
  // (see getLocalSessions) — reject anything that doesn't resolve to a real,
  // indexed file. A linked object's own session image is a legitimate value
  // here (a DB pointer, not a file mutation), same reasoning as the object-
  // level gallery-image route above.
  if (imagePath && !resolveLibraryFile(imagePath)) {
    res.apiError(400, 'INVALID_PATH', 'imagePath resolves outside the library');
    return;
  }
  setSessionImage(objectId, date, imagePath ?? null);
  res.apiSuccess({ objectId, date, sessionImage: imagePath ?? null });
});

// ─── Processed images (user-uploaded post-processing results) ─────────────────
// isRenderableProcessedName / isStoredOnlyProcessedName live in
// lib/library/processed.ts (the domain module), imported below via the
// localLibrary barrel — observations.ts needs the same renderability check for
// the session auto-thumbnail pick, so the single source of truth moved there.

// Limits are read once at startup; see chunkedUploads.ts for the variables.
const PROCESSED_IMAGE_MAX_BYTES = maxUploadBytes('processed-image');
const PROJECT_ARCHIVE_MAX_BYTES = maxUploadBytes('project-archive');

const processedUpload = multer({
  defParamCharset: 'utf8', // filenames arrive as UTF-8; multer's default (latin1) garbles them
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, os.tmpdir()),
    filename: (_req, file, cb) => cb(null, `processed_${randomUUID()}_${path.basename(file.originalname)}`),
  }),
  // 2 GB by default (NEBULIS_MAX_PROCESSED_IMAGE_BYTES): a 32-bit XISF or FITS
  // integration of a multi-night project routinely passes the old 300 MB cap.
  // multer streams to a temp file, so the ceiling is disk rather than memory.
  limits: { fileSize: PROCESSED_IMAGE_MAX_BYTES, fieldSize: 1 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    cb(null, isRenderableProcessedName(file.originalname) || isStoredOnlyProcessedName(file.originalname));
  },
});

/** Room for the multipart boundaries and the small text fields (each capped
 *  at 1 MB by `fieldSize`) on top of the file itself. */
const MULTIPART_OVERHEAD_BYTES = 16 * 1024 * 1024;

function tooLargeMessage(maxSize: number): string {
  return `File is too large for this upload endpoint (limit ${(maxSize / 1e9).toFixed(1)} GB). ` +
    'Larger files, or uploads that must survive a dropped connection, go through the chunked upload API (POST /uploads).';
}

/**
 * Refuse a single-POST upload whose declared Content-Length is already over
 * the limit, before a byte of it is staged. The client gets a 413 with
 * `maxSize` straight away instead of streaming gigabytes to be told no.
 * `Connection: close` because the body is left unread.
 */
function rejectOversizedUpload(maxSize: number) {
  return function rejectOversizedBody(req: Request, res: Response, next: () => void): void {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > maxSize + MULTIPART_OVERHEAD_BYTES) {
      res.set('Connection', 'close');
      res.apiError(413, 'LIMIT_FILE_SIZE', tooLargeMessage(maxSize), { maxSize });
      return;
    }
    next();
  };
}

/**
 * `upload.single(field)`, with the file-size limit answered here as a 413
 * carrying `maxSize` (the global handler's 413 has no limit in it). multer
 * stages to disk, never to memory, and removes the partial file itself.
 */
function singleFileUpload(upload: multer.Multer, field: string, maxSize: number) {
  const handler = upload.single(field);
  return function multerSingleFile(req: Request, res: Response, next: (err?: unknown) => void): void {
    handler(req, res, (err?: unknown) => {
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        log.warn({ maxSize, contentLength: req.headers['content-length'], url: req.originalUrl }, '[upload] refused: file over the limit');
        res.set('Connection', 'close');
        res.apiError(413, 'LIMIT_FILE_SIZE', tooLargeMessage(maxSize), { maxSize });
        return;
      }
      next(err);
    });
  };
}

const UNREADABLE_MESSAGE = 'This file is not a readable picture. It may be empty, cut off or another kind of file.';

/** Answers for an added picture that cannot be read, and removes the staged file. */
async function refuseUnreadable(file: Express.Multer.File, res: Response): Promise<boolean> {
  if (!(await isUnreadablePicture(file.originalname, file.path).catch(() => false))) return false;
  await fs.promises.unlink(file.path).catch(() => { /* the temp folder is swept anyway */ });
  res.apiError(422, 'UNREADABLE_IMAGE', UNREADABLE_MESSAGE);
  return true;
}

/** The processed-image single POST, guarded. */
const processedImageUpload = [
  rejectOversizedUpload(PROCESSED_IMAGE_MAX_BYTES),
  singleFileUpload(processedUpload, 'image', PROCESSED_IMAGE_MAX_BYTES),
];

// Separate, deliberately narrow uploader for the "save edited image back into
// the library folder" route below. That one writes into the *object* directory,
// where getLocalFiles gates visibility on isRealFile's image extensions — a
// stored-only format like XISF would land on disk and then be invisible. The
// image editor only ever exports a canvas as JPG or PNG, so restricting to
// renderable formats matches what that route can actually represent.
const editedImageUpload = multer({
  defParamCharset: 'utf8', // filenames arrive as UTF-8; multer's default (latin1) garbles them
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, os.tmpdir()),
    filename: (_req, file, cb) => cb(null, `edited_${randomUUID()}_${path.basename(file.originalname)}`),
  }),
  limits: { fileSize: 300 * 1024 * 1024, fieldSize: 1 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(null, isRenderableProcessedName(file.originalname)),
});

router.get('/objects/:objectId/sessions/:date/processed-images', (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const date = String(req.params.date);
  const favorites = new Set(getImageFavorites(req.userId ?? ''));
  res.apiSuccess(getProcessedImages(objectId, date).map(p => ({ ...p, isFavorite: favorites.has(p.path) })));
});

router.post('/objects/:objectId/sessions/:date/processed-images', requireAdmin, ...processedImageUpload, async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const date = String(req.params.date);
  const file = req.file;
  if (!file) {
    res.apiError(400, 'NO_IMAGE', 'No image file provided');
    return;
  }

  if (await refuseUnreadable(file, res)) return;

  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';
  const runIdRaw = typeof req.body?.runId === 'string' ? req.body.runId.trim() : '';
  let runId: string | null = null;
  if (runIdRaw) {
    const run = getProcessingRun(runIdRaw);
    if (!run || run.objectId !== objectId) {
      try { fs.unlinkSync(file.path); } catch { /* ignore */ }
      res.apiError(422, 'VALIDATION_ERROR', 'runId does not belong to this object');
      return;
    }
    runId = runIdRaw;
  }

  const mimeType = processedImageMimeType(file.originalname);

  try {
    const record = addProcessedImage(objectId, date, file.path, file.originalname, mimeType, title, notes, runId);
    advanceProjects(objectId, 'review');
    // A renderable upload can now appear in the all-images gallery walk (see
    // gallery.ts), which is cached for 15s — without this the new image would
    // not show up there until the TTL happened to expire.
    invalidateAllImagesCache();
    res.apiSuccess(record);
  } catch (err) {
    try { fs.unlinkSync(file.path); } catch { /* ignore */ }
    res.apiError(500, 'UPLOAD_FAILED', err instanceof Error ? err.message : 'Upload failed');
  }
});

// Promote a telescope-side file already in this object's library folder to a
// processed image (the Images tab → Processed tab drag). The file is copied
// through a temp staging file so addProcessedImage's rename-into-place applies
// unchanged, and only then is the original removed — a failure part-way leaves
// the original untouched. A linked (read-only) source file is never removed, so
// there it is a copy.
router.post('/objects/:objectId/sessions/:date/processed-images/from-file', requireAdmin, (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const date = String(req.params.date);
  const relPath = typeof req.body?.path === 'string' ? req.body.path.trim() : '';
  if (!relPath) {
    res.apiError(400, 'MISSING_PATH', 'Body field "path" is required');
    return;
  }
  const resolved = resolveLibraryFile(relPath);
  if (!resolved || !fs.existsSync(resolved.abs) || !fs.statSync(resolved.abs).isFile()) {
    res.apiError(404, 'NOT_FOUND', 'File not found');
    return;
  }
  // A managed file must sit in this object's own folder; anything else would
  // let the route re-home another object's data.
  if (resolved.sourceId === null) {
    const objDir = path.resolve(getLibraryDir(), getObjectFolderName(objectId));
    if (!resolved.abs.startsWith(objDir + path.sep)) {
      res.apiError(400, 'INVALID_REQUEST', 'File does not belong to this object');
      return;
    }
  }
  const originalName = path.basename(resolved.abs);
  if (!isRenderableProcessedName(originalName) && !isStoredOnlyProcessedName(originalName)) {
    res.apiError(422, 'UNSUPPORTED_FORMAT', 'This file type cannot be stored as a processed image');
    return;
  }

  const staged = path.join(os.tmpdir(), `processed_${randomUUID()}_${originalName}`);
  try {
    fs.copyFileSync(resolved.abs, staged);
    const record = addProcessedImage(objectId, date, staged, originalName, processedImageMimeType(originalName), '', '', null);
    let movedOriginal = false;
    if (resolved.sourceId === null) {
      try {
        deleteLocalFile(relPath);
        movedOriginal = true;
        // The picture is the same one under a new path, so its favorite moves with it.
        moveImageFavorites(relPath, record.path);
      } catch (err) {
        log.warn({ err, relPath }, '[processed] promoted copy saved but original could not be removed');
      }
    }
    invalidateAllImagesCache();
    res.apiSuccess({ ...record, movedOriginal });
  } catch (err) {
    try { fs.unlinkSync(staged); } catch { /* already moved or never created */ }
    res.apiError(500, 'PROMOTE_FAILED', err instanceof Error ? err.message : 'Could not mark as processed');
  }
});

// Move a processed image back into the night's telescope images: the undo of
// the from-file promote above. Only renderable images go back, because the
// Images tab is a grid of pictures; an XISF or PSD deliverable stays processed.
router.post('/objects/:objectId/sessions/:date/processed-images/:id/unmark', requireAdmin, (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const date = String(req.params.date);
  const id = String(req.params.id);
  const record = getProcessedImageRecord(id);
  if (!record || record.objectId !== objectId || record.date !== date) {
    res.apiError(404, 'NOT_FOUND', 'Processed image not found');
    return;
  }
  if (!isRenderableProcessedName(record.filename) && !isFitsProcessedName(record.filename)) {
    res.apiError(422, 'UNSUPPORTED_FORMAT', 'Only JPG, PNG, TIFF and FITS files can go back to Images');
    return;
  }
  try {
    const newPath = moveProcessedImageBackToNight(objectId, date, id);
    if (!newPath) {
      res.apiError(404, 'NOT_FOUND', 'Processed image not found');
      return;
    }
    res.apiSuccess({ id, path: newPath });
  } catch (err) {
    res.apiError(500, 'UNMARK_FAILED', err instanceof Error ? err.message : 'Could not move the image back');
  }
});

// Overwrite an existing processed image's file bytes in place, keeping its row
// and id — the image editor's "Save" (vs the POST above, "Save as new
// version"). Not scoped by session date so it also covers an object-level
// processed image (date NULL).
// The notes of one publication: how this picture was processed. Each processed image has its own, so two
// processings of the same object keep two texts (the AstroBin/Reddit guide reads them).
// Where the picture was published: its AstroBin page and its Reddit post (https, on that site). Null or empty clears.
const siteUrl = (hosts: RegExp, site: string) => z.string().max(500).refine(v => {
  if (!v.trim()) return true;
  try {
    const url = new URL(v.trim());
    return url.protocol === 'https:' && hosts.test(url.hostname);
  } catch { return false; }
}, `Not an address on ${site}`);
const ProcessedImageNotesSchema = z.object({
  notes: z.string().max(20_000).nullable().optional(),
  astrobinUrl: siteUrl(/^(www\.|app\.)?astrobin\.com$/, 'AstroBin').nullable().optional(),
  redditUrl: siteUrl(/^((www|old|new|np)\.)?reddit\.com$|^redd\.it$/, 'Reddit').nullable().optional(),
});

router.patch('/objects/:objectId/processed-images/:id', requireAdmin, (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const id = String(req.params.id);
  const parsed = ProcessedImageNotesSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const existing = getProcessedImageRecord(id);
  if (!existing || existing.objectId !== objectId) {
    res.apiError(404, 'NOT_FOUND', 'Processed image not found');
    return;
  }
  const { notes, astrobinUrl, redditUrl } = parsed.data;
  if (notes === undefined && astrobinUrl === undefined && redditUrl === undefined) {
    res.apiSuccess(existing);
    return;
  }
  if (notes !== undefined) setProcessedImageNotes(id, (notes ?? '').trim());
  const record = astrobinUrl !== undefined || redditUrl !== undefined
    ? setProcessedImagePublication(id, { astrobinUrl, redditUrl })
    : getProcessedImageRecord(id);
  if (!record) {
    res.apiError(404, 'NOT_FOUND', 'Processed image not found');
    return;
  }
  invalidateAllImagesCache();
  res.apiSuccess(record);
});

router.put('/objects/:objectId/processed-images/:id', requireAdmin, ...processedImageUpload, (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const id = String(req.params.id);
  const file = req.file;
  if (!file) {
    res.apiError(400, 'NO_IMAGE', 'No image file provided');
    return;
  }

  const existing = getProcessedImageRecord(id);
  if (!existing || existing.objectId !== objectId) {
    try { fs.unlinkSync(file.path); } catch { /* ignore */ }
    res.apiError(404, 'NOT_FOUND', 'Processed image not found');
    return;
  }

  try {
    const record = replaceProcessedImageFile(
      id, file.path, file.originalname, processedImageMimeType(file.originalname),
    );
    if (!record) {
      res.apiError(404, 'NOT_FOUND', 'Processed image not found');
      return;
    }
    invalidateAllImagesCache();
    res.apiSuccess(record);
  } catch (err) {
    try { fs.unlinkSync(file.path); } catch { /* ignore */ }
    res.apiError(500, 'SAVE_FAILED', err instanceof Error ? err.message : 'Save failed');
  }
});

// ─── Processing runs (which nights a combined processed image draws on) ────

const CreateProcessingRunSchema = z.object({
  dates: z.array(z.string()).min(1, 'dates must be a non-empty array'),
  title: z.string().optional(),
  notes: z.string().optional(),
  software: z.string().optional(),
});

router.get('/objects/:objectId/processing-runs', (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  res.apiSuccess(getProcessingRunsForObject(objectId));
});

router.post('/objects/:objectId/processing-runs', requireAdmin, (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const parsed = CreateProcessingRunSchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const { dates, title, notes, software } = parsed.data;
  const run = createProcessingRun(objectId, dates, title?.trim() ?? '', notes?.trim() ?? '', software?.trim() ?? '');
  res.apiSuccess(run);
});

// ─── Processing-project archives (Siril/PixInsight project bundles) ───────────
// The working project behind a finished processed image (process icons,
// masters, logs, ...) — see server/lib/library/projectArchives.ts for the
// domain reasoning. Object-scoped only, no session date.

const projectArchiveUpload = multer({
  defParamCharset: 'utf8', // filenames arrive as UTF-8; multer's default (latin1) garbles them
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, os.tmpdir()),
    filename: (_req, file, cb) => cb(null, `projectarchive_${randomUUID()}_${path.basename(file.originalname)}`),
  }),
  // 20 GB by default (NEBULIS_MAX_PROJECT_ARCHIVE_BYTES): a real PixInsight
  // project (masters + every intermediate XISF process stage) or a full Siril
  // working folder can run well past the 2 GB cap the processed-image uploader
  // uses for one finished picture — this is meant to hold a whole project, not
  // one file. multer streams to a temp file, so — same as every other uploader
  // in this file — the ceiling bounds temp-disk usage, not memory; see
  // checkArchiveUploadSpace below for the free-space guard that actually
  // protects the disk at this size. Clients that cannot send one multi-GB
  // request (macOS refuses a single send over ~2 GiB) use POST /uploads.
  limits: { fileSize: PROJECT_ARCHIVE_MAX_BYTES, fieldSize: 1 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(null, isProjectArchiveName(file.originalname)),
});

/**
 * Free-space preflight for a project-archive upload, keyed off the
 * Content-Length header before multer starts streaming the body anywhere.
 *
 * At up to 20 GB per upload this is not optional the way it might be for a
 * small JSON body: the file lands in full at `os.tmpdir()` first (multer's
 * diskStorage destination), which on a container/Docker host is routinely a
 * small tmpfs sized off available RAM, not the library's own volume — a
 * 20 GB upload can exhaust that long before it ever reaches the library
 * directory it's ultimately destined for. Checked against *both* candidate
 * volumes (mirrors the same per-request re-check /import/upload-temp already
 * does against IMPORT_TMP_BASE) so a caller gets one clear 507 up front
 * instead of an upload that runs for however long, then fails opaquely with
 * ENOSPC partway through.
 */
function checkArchiveUploadSpace(req: Request, res: Response, next: () => void): void {
  const contentLengthHeader = req.headers['content-length'];
  const declaredBytes = contentLengthHeader ? parseInt(contentLengthHeader, 10) : NaN;
  if (Number.isFinite(declaredBytes)) {
    const tmpSpace = checkFreeSpace(os.tmpdir(), declaredBytes, 'to stage this project archive upload');
    if (!tmpSpace.ok) {
      log.warn({ declaredBytes, free: tmpSpace.freeBytes, path: tmpSpace.path }, '[project-archives] refused: temp storage nearly full');
      res.apiError(507, 'INSUFFICIENT_STORAGE', tmpSpace.message ?? 'Not enough temporary storage to stage this upload.');
      return;
    }
    const libSpace = checkFreeSpace(getLibraryDir(), declaredBytes, 'to store this project archive');
    if (!libSpace.ok) {
      log.warn({ declaredBytes, free: libSpace.freeBytes, path: libSpace.path }, '[project-archives] refused: library volume nearly full');
      res.apiError(507, 'INSUFFICIENT_STORAGE', libSpace.message ?? 'Not enough free space in your library to store this archive.');
      return;
    }
  }
  next();
}

router.get('/objects/:objectId/project-archives', (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  res.apiSuccess(getProjectArchivesForObject(objectId));
});

router.post(
  '/objects/:objectId/project-archives',
  requireAdmin,
  rejectOversizedUpload(PROJECT_ARCHIVE_MAX_BYTES),
  checkArchiveUploadSpace,
  singleFileUpload(projectArchiveUpload, 'archive', PROJECT_ARCHIVE_MAX_BYTES),
  (req: Request, res: Response) => {
    const objectId = String(req.params.objectId);
    const file = req.file;
    if (!file) {
      res.apiError(400, 'NO_ARCHIVE', 'No project file provided, or it was not a .zip, .xpsm or .pxiproject');
      return;
    }

    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';
    const software = typeof req.body?.software === 'string' ? req.body.software.trim() : '';

    try {
      const record = addProjectArchive(objectId, file.path, file.originalname, projectArchiveMimeType(file.originalname), title, notes, software);
      advanceProjects(objectId, 'review');
      res.apiSuccess(record);
    } catch (err) {
      try { fs.unlinkSync(file.path); } catch { /* ignore */ }
      res.apiError(500, 'UPLOAD_FAILED', err instanceof Error ? err.message : 'Upload failed');
    }
  },
);

router.delete('/objects/:objectId/project-archives/:id', requireAdmin, (req: Request, res: Response) => {
  const id = String(req.params.id);
  const record = getProjectArchivePath(id);
  if (!record) {
    res.apiError(404, 'NOT_FOUND', 'Project archive not found');
    return;
  }
  try {
    deleteProjectArchive(id);
  } catch (err) {
    res.apiError(500, 'DELETE_FAILED', `The file could not be removed, so the record was kept. ${err instanceof Error ? err.message : ''}`.trim());
    return;
  }
  res.apiSuccess({ deleted: true, id });
});

/** Serve a project archive by id. Streamed via res.download rather than read
 *  into a Buffer (see getProjectArchivePath's own doc comment) — these files
 *  can legitimately be several GB. */
router.get('/project-archives/:id', async (req: Request, res: Response) => {
  const id = String(req.params.id);
  if (!(await requireLibraryReachable(res))) return;
  const file = getProjectArchivePath(id);
  if (!file) {
    res.status(404).send('Not found');
    return;
  }
  res.download(file.filePath, file.name, err => {
    if (err && !res.headersSent) {
      log.error({ err, id }, 'project_archive_send_failed');
      res.status(500).send('Failed to send file');
    }
  });
});

/** What a processing archive holds: its file list, report, finals and log.
 *  Read from the zip's central directory, so a multi-GB archive is listed
 *  without being unpacked (see processingArchiveContents.ts). */
router.get('/project-archives/:id/contents', async (req: Request, res: Response) => {
  const id = String(req.params.id);
  if (!(await requireLibraryReachable(res))) return;
  const record = getProjectArchiveRecord(id);
  const file = getProjectArchivePath(id);
  if (!record || !file) {
    res.apiError(404, 'NOT_FOUND', 'Project archive not found');
    return;
  }
  if (!/\.zip$/i.test(record.filename)) {
    res.apiError(422, 'NOT_A_ZIP', 'Only a zip archive can be opened; download this file instead.');
    return;
  }
  try {
    res.apiSuccess(await readArchiveContents(id, record.objectId, file.filePath));
  } catch (err) {
    if (err instanceof ZipFormatError) {
      res.apiError(422, 'INVALID_ARCHIVE', `This archive cannot be read: ${err.message}`);
      return;
    }
    throw err;
  }
});

/** One file from inside a processing archive, streamed straight out of the
 *  zip. Only a raster image is ever served inline (for a preview); every
 *  other file, the archive's own HTML documentation included, is an
 *  attachment, so nothing from an archive runs in the page's origin. */
router.get('/project-archives/:id/entry', async (req: Request, res: Response) => {
  const id = String(req.params.id);
  const entryPath = typeof req.query.path === 'string' ? req.query.path : '';
  if (!entryPath) {
    res.apiError(400, 'INVALID_REQUEST', 'path is required');
    return;
  }
  if (!(await requireLibraryReachable(res))) return;
  const file = getProjectArchivePath(id);
  if (!file || !/\.zip$/i.test(file.filePath)) {
    res.apiError(404, 'NOT_FOUND', 'Project archive not found');
    return;
  }
  let entry: ZipEntry | null;
  try {
    entry = await findArchiveEntry(file.filePath, entryPath);
  } catch (err) {
    if (err instanceof ZipFormatError) {
      res.apiError(422, 'INVALID_ARCHIVE', `This archive cannot be read: ${err.message}`);
      return;
    }
    throw err;
  }
  if (!entry) {
    res.apiError(404, 'NOT_FOUND', 'No such file in this archive');
    return;
  }
  if (!isReadableEntry(entry)) {
    res.apiError(422, 'UNREADABLE_ENTRY', 'This file is encrypted or compressed in a way Nebulis cannot read; download the whole archive instead.');
    return;
  }

  let stream: Readable;
  try {
    stream = await openZipEntryStream(file.filePath, entry);
  } catch (err) {
    if (err instanceof ZipFormatError) {
      res.apiError(422, 'INVALID_ARCHIVE', `This archive cannot be read: ${err.message}`);
      return;
    }
    throw err;
  }
  const mime = previewMimeType(entryPath);
  const inline = mime !== null && req.query.download !== '1' && entry.size <= MAX_PREVIEW_BYTES;
  res.setHeader('Content-Type', inline ? mime : 'application/octet-stream');
  res.setHeader('Content-Length', String(entry.size));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  const name = entryPath.slice(entryPath.lastIndexOf('/') + 1);
  res.setHeader('Content-Disposition', contentDispositionHeader(inline ? 'inline' : 'attachment', name));
  pipeline(stream, res).catch(() => {
    // The client went away or the entry was damaged part-way; headers are
    // already sent, so all that is left is to drop the connection.
    if (!res.writableEnded) res.destroy();
  });
});

// ─── Save edited telescope image back into the library folder ─────────────────
// Writes the canvas export alongside the original telescope files so it
// appears in the Telescope Images section instead of Processed Images.
router.post('/objects/:objectId/sessions/:date/library-files', requireAdmin, editedImageUpload.single('image'), async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const date = String(req.params.date);
  const file = req.file;
  if (!file) {
    res.apiError(400, 'NO_IMAGE', 'No image file provided');
    return;
  }

  // Both params are spliced into the destination FILENAME below, and
  // `path.join` normalizes, so leaving them unvalidated made this route an
  // arbitrary-write primitive: `date = 'x/../../../tmp/pwned'` landed the staged
  // upload outside the library entirely. The object half of the path was
  // already contained; the filename half was not. A session date is only ever
  // YYYY-MM-DD, and an object id is only ever a single path segment.
  const rejectUpload = (message: string) => {
    try { fs.unlinkSync(file.path); } catch { /* ignore */ }
    res.apiError(400, 'INVALID_REQUEST', message);
  };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { rejectUpload('Invalid session date'); return; }
  if (!objectId || objectId === '.' || objectId === '..' || /[\\/]/.test(objectId)) {
    rejectUpload('Invalid object id');
    return;
  }

  // What the editor did to the frame, so its plate solution can follow. Absent for a plain overwrite.
  let geometryEdit: GeometryEdit | null = null;
  if (typeof req.body?.edit === 'string') {
    try {
      const parsed = geometryEditSchema.safeParse(JSON.parse(req.body.edit));
      if (!parsed.success) { rejectUpload('Invalid edit'); return; }
      geometryEdit = parsed.data;
    } catch {
      rejectUpload('Invalid edit');
      return;
    }
  }

  try {
    // getObjectFolderName falls back to the raw objectId on a DB miss, so a
    // crafted objectId with traversal tokens would otherwise let this upload
    // (which mkdirs + writes) land outside LIBRARY_DIR. Thrown, not returned
    // directly, so the catch below still cleans up the staged upload.
    const folderName = getObjectFolderName(objectId);
    const LIBRARY_DIR = getLibraryDir();
    const objDir = path.resolve(LIBRARY_DIR, folderName);
    if (!objDir.startsWith(LIBRARY_DIR + path.sep)) {
      throw new Error('Object id resolves outside the library');
    }

    // `overwritePath` (optional): the image editor's "Save", which replaces one
    // exact existing file rather than adding an "…E.jpg" variant ("Save as new
    // version"). Must be a library-relative path resolving to an existing JPEG
    // inside ONE object folder of the library. That folder is the object's own,
    // or the variant object (Mosaic, Hα) that owns the picture: an object page
    // opens its variants' pictures under the page's own id, so the path's
    // folder, not `objectId`, says who owns the file. Anything that escapes the
    // library, or is not a file inside a top-level folder, is rejected.
    const overwriteRaw = typeof req.body?.overwritePath === 'string' ? req.body.overwritePath.trim() : '';
    let filename: string;
    let destPath: string;
    let ownerDir = objDir;
    if (overwriteRaw) {
      const resolved = path.resolve(LIBRARY_DIR, overwriteRaw);
      const relToLibrary = path.relative(LIBRARY_DIR, resolved);
      const relParts = relToLibrary.split(path.sep);
      if (relToLibrary.startsWith('..') || path.isAbsolute(relToLibrary) || relParts.length < 2 || !relParts[0]) {
        throw new Error('overwritePath is outside the library');
      }
      ownerDir = path.resolve(LIBRARY_DIR, relParts[0]);
      if (!/\.jpe?g$/i.test(resolved) || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
        throw new Error('overwritePath does not name an existing JPEG in this object');
      }
      destPath = resolved;
      filename = path.basename(resolved);
    } else {
      // See editedVariantTarget for the naming rules.
      const ext = file.originalname.split('.').pop() ?? 'jpg';
      const target = editedVariantTarget(objectId, date, ext);
      filename = target.filename;
      destPath = target.destPath;
    }
    // Belt and braces: whatever the halves produced, the write must land
    // strictly inside the owning object's folder.
    const destResolved = path.resolve(destPath);
    if (!destResolved.startsWith(ownerDir + path.sep)) {
      throw new Error('Resolved destination is outside this object folder');
    }
    // The solution is keyed to the file's current mtime, so read it before the write replaces the file.
    const carriedBase = overwriteRaw && geometryEdit ? await solutionBeforeEdit(overwriteRaw) : null;
    if (overwriteRaw) {
      // One writer for every in-place overwrite: the version push that keeps what this
      // write destroys, the atomic rename, the format check and the linked-folder
      // confirmation all live in replaceLibraryFile, so this route can no longer be the
      // one door that skipped them.
      replaceLibraryFile(overwriteRaw, file.path, { confirmLinked: queryString(req.query.confirmLinked) === '1' });
    } else {
      try {
        fs.renameSync(file.path, destPath);
      } catch (renameErr) {
        if (isErrnoException(renameErr) && renameErr.code === 'EXDEV') {
          fs.copyFileSync(file.path, destPath);
          fs.unlinkSync(file.path);
        } else {
          throw renameErr;
        }
      }
    }

    // Only an overwrite can leave an old picture with a frame that no longer matches its FITS header.
    if (overwriteRaw && (geometryEdit || req.body?.geometryChanged === '1')) markGeometryEdited(overwriteRaw);
    if (overwriteRaw && geometryEdit && carriedBase) carrySolutionThroughEdit(overwriteRaw, carriedBase, geometryEdit);
    if (overwriteRaw) invalidateAllImagesCache();
    else registerEditedVariant(objectId, date, { filename, destPath });
    res.apiSuccess({ objectId, date, filename });
  } catch (err) {
    try { fs.unlinkSync(file.path); } catch { /* ignore */ }
    if (err instanceof ReplaceFileError) {
      res.apiError(err.status, err.code, err.message);
      return;
    }
    res.apiError(500, 'SAVE_FAILED', err instanceof Error ? err.message : 'Save failed');
  }
});

// ─── Replace a picture in place (viewer Rotate / Edit) ────────────────────────
// Rewrites the pixels of one existing JPEG/PNG. What this destroys is kept as a version under DATA_DIR/image-versions.
router.post('/file/replace', requireAdmin, editedImageUpload.single('image'), (req: Request, res: Response) => {
  const staged = req.file;
  const cleanup = () => { if (staged) { try { fs.unlinkSync(staged.path); } catch { /* ignore */ } } };
  const filePath = queryString(req.query.path);
  if (!staged) { res.apiError(400, 'NO_IMAGE', 'No image file provided'); return; }
  if (!filePath) { cleanup(); res.apiError(400, 'MISSING_PATH', 'Query parameter "path" is required'); return; }
  try {
    const result = replaceLibraryFile(filePath, staged.path, { confirmLinked: queryString(req.query.confirmLinked) === '1' });
    // The viewer's Rotate and Edit both come here without saying what changed, so assume the frame did.
    markGeometryEdited(filePath);
    invalidateAllImagesCache();
    res.apiSuccess({ replaced: true, ...result });
  } catch (err) {
    if (err instanceof ReplaceFileError) { res.apiError(err.status, err.code, err.message); return; }
    res.apiError(500, 'REPLACE_FAILED', err instanceof Error ? err.message : 'Replace failed');
  } finally {
    cleanup();
  }
});

// ─── Image editor: render on the server ───────────────────────────────────────
// The editor sends what to do (crop, flip, turn, color, name, destination) and the server does it to the picture on
// disk, so a 24 MP stack never has to fit in the browser. Text layers arrive as a small transparent PNG in `overlay`.
const imageEditOverlayUpload = multer({
  defParamCharset: 'utf8', // filenames arrive as UTF-8; multer's default (latin1) garbles them
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, fieldSize: 1 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(null, file.mimetype === 'image/png'),
});

router.post('/image-edit', requireAdmin, imageEditOverlayUpload.single('overlay'), async (req: Request, res: Response) => {
  let json: unknown;
  try {
    json = JSON.parse(typeof req.body?.request === 'string' ? req.body.request : '');
  } catch {
    res.apiError(400, 'INVALID_REQUEST', 'Field "request" must be JSON');
    return;
  }
  const parsed = imageEditRequestSchema.safeParse(json);
  if (!parsed.success) {
    res.apiError(400, 'INVALID_REQUEST', parsed.error.issues[0]?.message ?? 'Invalid request');
    return;
  }
  if (!(await requireLibraryReachable(res))) return;
  try {
    const result = await runImageEdit(parsed.data, req.file?.buffer);
    invalidateAllImagesCache();
    res.apiSuccess(result);
  } catch (err) {
    if (err instanceof ImageEditError) { res.apiError(err.status, err.code, err.message); return; }
    res.apiError(500, 'EDIT_FAILED', err instanceof Error ? err.message : 'Edit failed');
  }
});

// A screen-sized copy of the picture the editor is about to work on, so the browser never decodes the full file.
router.get('/image-edit/preview', async (req: Request, res: Response) => {
  const kind = queryString(req.query.kind);
  const key = queryString(req.query.key);
  if ((kind !== 'telescope' && kind !== 'processed') || !key) {
    res.apiError(400, 'INVALID_REQUEST', 'Query parameters "kind" (telescope or processed) and "key" are required');
    return;
  }
  if (!(await requireLibraryReachable(res))) return;
  try {
    const abs = kind === 'telescope' ? resolveLibraryFile(key)?.abs : getProcessedImageFile(key)?.abs;
    if (!abs || !fs.existsSync(abs)) { res.apiError(404, 'NOT_FOUND', 'Picture not found'); return; }
    res.set('Cache-Control', 'no-store');
    res.type('image/jpeg').send(await renderEditorPreview(abs, EDITOR_PREVIEW_MAX_PX));
  } catch (err) {
    res.apiError(500, 'PREVIEW_FAILED', err instanceof Error ? err.message : 'Preview failed');
  }
});

// The first original of a picture that was rotated or edited. Kept as a version under
// DATA_DIR/image-versions, never in the library, so it is not scanned, stacked or counted.
// 404 NO_ORIGINAL when the picture was never replaced (HEAD works as an existence check).
// Deliberately NOT under /file/…: that prefix is on the unauthenticated read bypass in
// middleware/auth.ts (for <img> tags), and this must keep requiring a login.
router.get('/file-original', (req: Request, res: Response) => {
  const filePath = queryString(req.query.path);
  if (!filePath) { res.apiError(400, 'MISSING_PATH', 'Query parameter "path" is required'); return; }
  const backup = originalBackupFile(filePath);
  if (!backup) { res.apiError(404, 'NO_ORIGINAL', 'There is no saved original for this picture'); return; }
  res.set('Cache-Control', 'no-store');
  res.type(path.extname(backup));
  // `dotfiles: 'allow'` for the same reason the thumbnail routes read a buffer: the path is absolute
  // and DATA_DIR may sit under a dot-prefixed folder (`~/.nebulis`, `~/.local/share/...`), which
  // sendFile's default `dotfiles: 'ignore'` turns into a 404 for a file that is right there.
  res.sendFile(backup, { dotfiles: 'allow' });
});

// Puts the kept original back over the picture. The rest of the history stays, and the
// edit this displaced becomes a version, so the restore is reversible (identical live
// bytes answer 200 without touching anything).
router.post('/file/restore-original', requireAdmin, (req: Request, res: Response) => {
  const filePath = queryString(req.query.path);
  if (!filePath) { res.apiError(400, 'MISSING_PATH', 'Query parameter "path" is required'); return; }
  try {
    const result = restoreOriginalBackup(filePath, { confirmLinked: queryString(req.query.confirmLinked) === '1' });
    invalidateAllImagesCache();
    res.apiSuccess({ restored: true, ...result });
  } catch (err) {
    if (err instanceof ReplaceFileError) { res.apiError(err.status, err.code, err.message); return; }
    res.apiError(500, 'RESTORE_FAILED', err instanceof Error ? err.message : 'Restore failed');
  }
});

// ─── Image version history ────────────────────────────────────────────────────
// What every in-place overwrite kept: the untouched original plus each prior edited state,
// under {DATA_DIR}/image-versions, never in the library, so walkers never list it and a
// linked folder never gains a sibling Nebulis invented. Reads require a login for the same
// reason /file-original does (a picture's history is not for a bare URL); restore and
// delete are admin, like every write to a picture.
router.get('/image-history', (req: Request, res: Response) => {
  const kind = queryString(req.query.kind);
  const key = queryString(req.query.key);
  if ((kind !== 'telescope' && kind !== 'processed') || !key) {
    res.apiError(400, 'INVALID_REQUEST', 'Query parameters "kind" (telescope or processed) and "key" are required');
    return;
  }
  // The same kind+key pair the editor preview takes, so a viewer that can open a picture
  // can name it here without a third addressing scheme.
  const owner = kind === 'telescope' ? ownerKeyForLibraryFile(key) : ownerKeyForProcessedImage(key);
  if (owner === null) { res.apiError(404, 'FILE_NOT_FOUND', 'That file is not in the library'); return; }
  let liveAbs: string | undefined;
  try {
    liveAbs = kind === 'telescope' ? resolveLibraryFile(key)?.abs : getProcessedImageFile(key)?.abs;
  } catch { /* a row whose folder no longer resolves still lists its history */ }
  res.apiSuccess({ versions: listImageVersions(owner, liveAbs) });
});

// One version's bytes. Deliberately authenticated (never on the /file bypass) and
// no-store, like /file-original: a superseded state is served by its id, not by a path
// anything can guess.
router.get('/image-history/:id/file', (req: Request, res: Response) => {
  const file = imageVersionFile(String(req.params.id));
  if (!file) { res.apiError(404, 'NOT_FOUND', 'That version is no longer stored'); return; }
  res.set('Cache-Control', 'no-store');
  res.type(path.extname(file.abs));
  // `dotfiles: 'allow'` for the same reason /file-original reads one: DATA_DIR may sit
  // under a dot-prefixed folder, which sendFile's default turns into a 404.
  res.sendFile(file.abs, { dotfiles: 'allow' });
});

// A bounded JPEG of one version, the same render the editor preview uses. The History
// panel's rows are thumbnail-sized; fetching each state's full bytes to show a 56 px
// preview would pull tens of megabytes for a list.
router.get('/image-history/:id/thumbnail', async (req: Request, res: Response) => {
  const file = imageVersionFile(String(req.params.id));
  if (!file) { res.apiError(404, 'NOT_FOUND', 'That version is no longer stored'); return; }
  try {
    res.set('Cache-Control', 'no-store');
    res.type('image/jpeg').send(await renderEditorPreview(file.abs, VERSION_THUMB_MAX_PX));
  } catch (err) {
    res.apiError(500, 'PREVIEW_FAILED', err instanceof Error ? err.message : 'Preview failed');
  }
});

// Restore one version over its picture. The displaced current state is pushed into the
// history first, so this is reversible; identical live bytes are a no-op. A linked
// folder's file needs the same confirmLinked every rewrite of it does.
router.post('/image-history/:id/restore', requireAdmin, (req: Request, res: Response) => {
  const version = imageVersionById(String(req.params.id));
  if (!version) { res.apiError(404, 'NOT_FOUND', 'That version is no longer stored'); return; }
  try {
    const result = version.ownerKey.startsWith('file:')
      ? restoreLibraryFileVersion(version.id, { confirmLinked: queryString(req.query.confirmLinked) === '1' })
      : restoreProcessedFileVersion(version.id);
    invalidateAllImagesCache();
    res.apiSuccess({ restored: result.restored, bytes: result.bytes });
  } catch (err) {
    if (err instanceof ReplaceFileError) { res.apiError(err.status, err.code, err.message); return; }
    res.apiError(500, 'RESTORE_FAILED', err instanceof Error ? err.message : 'Restore failed');
  }
});

// Drop one version. The Original is the safety net this store exists for: it answers
// 409 and only a delete of the picture itself can take it.
router.delete('/image-history/:id', requireAdmin, (req: Request, res: Response) => {
  const version = imageVersionById(String(req.params.id));
  if (!version) { res.apiError(404, 'NOT_FOUND', 'That version is no longer stored'); return; }
  if (version.isOriginal === 1) {
    res.apiError(409, 'ORIGINAL_VERSION', 'The untouched original is the safety net; delete the picture to remove it');
    return;
  }
  const result = deleteImageVersion(version.id);
  if (!result) { res.apiError(404, 'NOT_FOUND', 'That version is no longer stored'); return; }
  res.apiSuccess({ deleted: true, ...result });
});

router.delete('/objects/:objectId/sessions/:date/processed-images/:id', requireAdmin, (req: Request, res: Response) => {
  const id = String(req.params.id);
  const record = getProcessedImageRecord(id);
  if (!record) {
    res.apiError(404, 'NOT_FOUND', 'Processed image not found');
    return;
  }
  try {
    deleteProcessedImage(id);
  } catch (err) {
    res.apiError(500, 'DELETE_FAILED', `The file could not be removed, so the record was kept. ${err instanceof Error ? err.message : ''}`.trim());
    return;
  }
  invalidateAllImagesCache();
  res.apiSuccess({ deleted: true, id });
});

/** Object-scoped delete, no session date — mirrors the session-scoped route
 *  above for the aggregate "Processed" section (see deleteObjectProcessedImage
 *  in src/lib/api/library.ts), which mixes images from many dates. */
router.delete('/objects/:objectId/processed-images/:id', requireAdmin, (req: Request, res: Response) => {
  const id = String(req.params.id);
  const record = getProcessedImageRecord(id);
  if (!record) {
    res.apiError(404, 'NOT_FOUND', 'Processed image not found');
    return;
  }
  try {
    deleteProcessedImage(id);
  } catch (err) {
    res.apiError(500, 'DELETE_FAILED', `The file could not be removed, so the record was kept. ${err instanceof Error ? err.message : ''}`.trim());
    return;
  }
  invalidateAllImagesCache();
  res.apiSuccess({ deleted: true, id });
});

/** Serve a processed image file by id. */
router.get('/processed-images/:id', async (req: Request, res: Response) => {
  const id = String(req.params.id);
  if (!(await requireLibraryReachable(res))) return;
  const file = getProcessedImageFile(id);
  if (!file) {
    res.status(404).send('Not found');
    return;
  }
  await sendLibraryFile(res, file.abs, { contentType: file.mimeType || 'image/jpeg' });
});

/** Object-scoped upload, no session date — for a processed image the user
 *  wants filed against the object itself rather than one observing night.
 *  Stored with date NULL (source stays 'user'), so it shows in the object's
 *  aggregate Processed Images section but under no single observation. No
 *  runId: combining nights is a per-session-upload concept. */
router.post('/objects/:objectId/processed-images', requireAdmin, ...processedImageUpload, async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const file = req.file;
  if (!file) {
    res.apiError(400, 'NO_IMAGE', 'No image file provided');
    return;
  }

  if (await refuseUnreadable(file, res)) return;

  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';
  const mimeType = processedImageMimeType(file.originalname);

  try {
    const record = addProcessedImage(objectId, null, file.path, file.originalname, mimeType, title, notes, null);
    advanceProjects(objectId, 'review');
    invalidateAllImagesCache();
    res.apiSuccess(record);
  } catch (err) {
    try { fs.unlinkSync(file.path); } catch { /* ignore */ }
    res.apiError(500, 'UPLOAD_FAILED', err instanceof Error ? err.message : 'Upload failed');
  }
});

/** List all processed images across all sessions for this object. */
router.get('/objects/:objectId/processed-images', (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  try {
    const favorites = new Set(getImageFavorites(req.userId ?? ''));
    res.apiSuccess(getAllProcessedImagesForObject(objectId).map(p => ({ ...p, isFavorite: favorites.has(p.path) })));
  } catch (err) {
    res.apiError(500, 'LIST_FAILED', err instanceof Error ? err.message : 'Failed');
  }
});

/** List all stacked/image JPGs across all sessions for this object. */
router.get('/objects/:objectId/stacked-images', async (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  try {
    if (!(await requireLibraryReachable(res))) return;
    const images = getStackedImages(objectId);
    res.apiSuccess(images);
  } catch (err) {
    res.apiError(500, 'LIST_FAILED', err instanceof Error ? err.message : 'Failed');
  }
});

// ─── Favorites ────────────────────────────────────────────────────────────────

router.get('/favorites', (req: Request, res: Response) => {
  res.apiSuccess(getFavorites(req.userId ?? ''));
});

router.post('/objects/:objectId/favorite', (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  try {
    setFavorite(objectId, req.userId ?? '', true);
    res.apiSuccess({ objectId, isFavorite: true });
  } catch (err) {
    res.apiError(500, 'FAVORITE_FAILED', err instanceof Error ? err.message : 'Failed');
  }
});

router.delete('/objects/:objectId/favorite', (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  try {
    setFavorite(objectId, req.userId ?? '', false);
    res.apiSuccess({ objectId, isFavorite: false });
  } catch (err) {
    res.apiError(500, 'UNFAVORITE_FAILED', err instanceof Error ? err.message : 'Failed');
  }
});

// ─── Image favorites ──────────────────────────────────────────────────────────

router.get('/image-favorites', (req: Request, res: Response) => {
  res.apiSuccess(getImageFavorites(req.userId ?? ''));
});

router.post('/images/favorite', (req: Request, res: Response) => {
  const bodyParsed = ImageFavoriteBodySchema.safeParse(req.body);
  if (!bodyParsed.success) {
    res.apiError(400, 'MISSING_PATH', bodyParsed.error.issues[0]?.message ?? 'imagePath is required');
    return;
  }
  const { imagePath } = bodyParsed.data;
  try {
    setImageFavorite(imagePath, req.userId ?? '', true);
    res.apiSuccess({ imagePath, isFavorite: true });
  } catch (err) {
    res.apiError(500, 'FAVORITE_FAILED', err instanceof Error ? err.message : 'Failed');
  }
});

router.delete('/images/favorite', (req: Request, res: Response) => {
  const bodyParsed = ImageFavoriteBodySchema.safeParse(req.body);
  if (!bodyParsed.success) {
    res.apiError(400, 'MISSING_PATH', bodyParsed.error.issues[0]?.message ?? 'imagePath is required');
    return;
  }
  const { imagePath } = bodyParsed.data;
  try {
    setImageFavorite(imagePath, req.userId ?? '', false);
    res.apiSuccess({ imagePath, isFavorite: false });
  } catch (err) {
    res.apiError(500, 'UNFAVORITE_FAILED', err instanceof Error ? err.message : 'Failed');
  }
});

router.get('/all-images', async (req: Request, res: Response) => {
  try {
    if (!(await requireLibraryReachable(res))) return;
    // Parse pagination params. Invalid values (non-numeric, out of range) fall
    // through to the helper which clamps rather than 4xx — see contract above.
    const parsed = AllImagesQuerySchema.safeParse(req.query);
    const options = parsed.success ? parsed.data : {};
    // Backwards-compat: if neither was provided, the helper returns the full
    // list with nextOffset=null. iOS passes both; the SPA may not.
    res.apiSuccess(getAllLibraryImages(req.userId ?? '', options));
  } catch (err) {
    res.apiError(500, 'LIST_FAILED', err instanceof Error ? err.message : 'Failed');
  }
});

export { router as libraryRouter };
