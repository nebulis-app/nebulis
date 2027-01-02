/**
 * Post-import pipeline. EVERY path that adds files to the library (telescope
 * import, folder import, sub-frame sync, manual observation, linked-folder
 * link and rescan, archive restore, a processed image moved back to its night) ends by calling `runPostImport`, so a file gets the same
 * follow-up work no matter how it arrived:
 *
 *   foreground (the import waits for these, each with a cap)
 *     1. catalog enrichment      Wikipedia / SIMBAD, per touched object
 *     2. session coordinates     FITS SITELAT or a DWARF stacked.jpg's GPS,
 *                                per touched object (sessionLocation.ts)
 *     3. session weather         queued, never awaited (FC-3)
 *     4. gallery thumbnails      capped at THUMB_PREWARM_MAX_WAIT_MS
 *   background (never awaited, serialized across runs)
 *     4. library index           reconcile `libraryFiles` with the disk for the
 *                                touched objects (a sweep: the whole library, a
 *                                full pass when one is due), so read paths can
 *                                answer from the database (libraryIndex.ts)
 *     5. session thumbnails      the Nights calendar's per-night images
 *     6. sub-frame headers       FITS filter / exposure, persisted in
 *                                `subFrameHeaderCache` for the integration view
 *     7. session figures         frames and exposure the library holds for telescope-plan
 *                                sessions, saved on the session for the History page
 *
 * Boot and the nightly housekeeping call it with no objects, which runs only
 * the background stages across the whole library.
 *
 * Adding a new follow-up job means adding a stage here, not a new hook in an
 * import path. tests/backend/postImportGuard.test.ts fails if a stage function
 * is called from anywhere else.
 */
import { refreshGoodHours } from '../best/haveHours.js';
import { log } from '../logger.js';
import { enrichObjectData } from './objects.js';
import { enqueueSessionWeatherBackfill, healAllSessions, healObjectSessions } from './observations.js';
import { warmObjectThumbnails, type ThumbnailProgress } from './galleryThumbnailWarm.js';
import { prewarmSessionThumbnails } from './sessionThumbnailPrewarm.js';
import { refreshIntegrationTotals, warmSubFrameHeaders } from './integration.js';
import { isFullPassDue, reconcileLibraryIndex, type LibraryIndexSummary } from './libraryIndex.js';
import { refreshSessionLibraryFigures } from '../seestar/sessionFigures.js';
import { measureNightlyFrames } from '../frameAnalysis/autoMeasure.js';
import { resolveObjectSessionCoords, objectsWithUnresolvedDwarfCoords } from './sessionLocation.js';

export type PostImportReason =
  | 'telescope-import'
  | 'folder-import'
  | 'subframe-sync'
  | 'manual-observation'
  | 'linked-folder'
  | 'linked-rescan'
  | 'adopt-library'
  | 'archive-restore'
  | 'processed-unmark'
  | 'editor-save'
  | 'boot'
  | 'nightly';

export interface PostImportOptions {
  reason: PostImportReason;
  /** Objects whose rows or files changed: catalog enrichment and weather.
   *  Omit for a library-wide sweep (boot, nightly). */
  touched?: Iterable<string>;
  /** The subset that received new files: thumbnails and header analysis.
   *  Defaults to `touched`. */
  withNewFiles?: Iterable<string>;
  /** Progress of the gallery-thumbnail stage, for the import status panel. */
  onThumbnailProgress?: (progress: ThumbnailProgress) => void;
}

export interface PostImportHandle {
  /** Resolves once enrichment (capped at ENRICH_MAX_WAIT_MS), weather and (capped) gallery thumbnails are done. Never rejects. */
  foreground: Promise<void>;
  /** Resolves once the background stages are done too. Never rejects. */
  done: Promise<void>;
}

/** How long an import waits for thumbnail pre-warming before it reports done.
 *  A target with no local image falls back to a sky-survey fetch with a long
 *  timeout, so on a slow or offline network the wait used to hold the progress
 *  dialog at 100% for a minute or more. The workers keep running after this and
 *  anything unfinished is generated on first view. */
export const THUMB_PREWARM_MAX_WAIT_MS = 10_000;

/** How long an import waits for catalog enrichment before it reports done and releases the library lock. Enrichment
 *  calls Wikipedia and SIMBAD per object, and an offline or slow service used to keep every other library operation
 *  (archive, linked scan, repair, a second telescope) answering 409 until the last timeout expired. The rest carries on
 *  in the background, so the thumbnails still follow it and nothing is skipped. */
export const ENRICH_MAX_WAIT_MS = 30_000;

/** Resolve when `work` settles or `ms` passes, whichever is first. Never rejects:
 *  the work's own errors are handled inside it, and the caller only wants to stop
 *  waiting. */
export async function waitUpTo(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      work.catch(() => undefined),
      new Promise<void>(resolve => { timer = setTimeout(resolve, ms); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Background stages of different runs queue here instead of competing for the disk. */
let backgroundTail: Promise<void> = Promise.resolve();

/** Run one stage, logging its outcome. A failing stage never stops the next one. */
async function stage(reason: PostImportReason, name: string, work: () => Promise<unknown>): Promise<void> {
  const startedAt = Date.now();
  try {
    await work();
    log.debug({ reason, stage: name, ms: Date.now() - startedAt }, '[post-import] %s done', name);
  } catch (err) {
    log.warn({ reason, stage: name, err: err instanceof Error ? err.message : String(err) }, '[post-import] %s failed', name);
  }
}

/** How long a scoped index pass waits for the library lock to free, and how often it asks. */
const INDEX_RETRY_MS = 5_000;
const INDEX_RETRY_LIMIT = 12;

/**
 * Stage: bring the library index up to date. A sweep is awaited (boot and nightly are the
 * passes that build and verify the index). A run for touched objects is a safety net for a
 * path that wrote a file without its row, so it must not hold up thumbnails: it retries on its own
 * while an import still holds the library lock, and gives up quietly to the nightly pass.
 */
async function libraryIndexStage(objectIds: readonly string[] | undefined): Promise<LibraryIndexSummary | null> {
  if (objectIds === undefined) {
    const summary = await reconcileLibraryIndex({ full: isFullPassDue(), reason: 'post-import sweep' });
    // Reads no longer re-bucket sessions for an indexed object, so this is where a changed library gets healed.
    if (summary.result === 'ok') healAllSessions();
    return summary;
  }
  const attempt = async (left: number): Promise<void> => {
    const result = await reconcileLibraryIndex({ objectIds, reason: 'post-import' });
    if (result.result === 'ok') for (const objectId of objectIds) healObjectSessions(objectId);
    if (result.result === 'busy' && left > 0) {
      await new Promise(resolve => setTimeout(resolve, INDEX_RETRY_MS));
      await attempt(left - 1);
    }
  };
  void attempt(INDEX_RETRY_LIMIT).catch(() => undefined);
  return null;
}

export function runPostImport(opts: PostImportOptions): PostImportHandle {
  const { reason } = opts;
  const sweep = opts.touched === undefined;
  const touched = [...(opts.touched ?? [])];
  const withNewFiles = sweep ? undefined : [...(opts.withNewFiles ?? touched)];

  const enrichment = (async () => {
    if (sweep) return;
    for (const objectId of touched) {
      await stage(reason, `enrich ${objectId}`, () => enrichObjectData(objectId));
      // Before weather, so the weather is fetched where the files say the scope
      // was (a DWARF stacked.jpg's GPS, a FITS SITELAT). A linked folder's
      // refresh also re-checks the sessions that had no location last time.
      await stage(reason, `session-coords ${objectId}`, async () =>
        resolveObjectSessionCoords(objectId, { recheckUnresolved: reason === 'linked-folder' || reason === 'linked-rescan' }));
      // Queued, not awaited: a slow archive API for a 25-night object used to
      // add minutes to import completion (FC-3).
      await stage(reason, `weather ${objectId}`, async () => enqueueSessionWeatherBackfill(objectId));
    }
  })();

  // Thumbnails follow enrichment because a target with no local image needs the coordinates it fetches.
  const thumbnails = enrichment.then(async () => {
    if (sweep || !withNewFiles || withNewFiles.length === 0) return;
    await stage(reason, 'gallery-thumbnails', () => warmObjectThumbnails(withNewFiles, opts.onThumbnailProgress));
  });

  const foreground = (async () => {
    await waitUpTo(enrichment, ENRICH_MAX_WAIT_MS);
    if (withNewFiles && withNewFiles.length > 0) await waitUpTo(thumbnails, THUMB_PREWARM_MAX_WAIT_MS);
  })();

  // A targeted run with nothing new has no background work; a sweep always does.
  const hasBackgroundWork = sweep || (withNewFiles?.length ?? 0) > 0;
  const done = hasBackgroundWork
    ? Promise.all([foreground, thumbnails]).then(() => {
      const run = backgroundTail.then(async () => {
        await stage(reason, 'library-index', () => libraryIndexStage(withNewFiles));
        // Sweeps only: DWARF sessions that have never had their GPS read (an
        // existing library after upgrading). Targeted runs do their own objects.
        if (sweep) {
          await stage(reason, 'session-coords-dwarf', async () => {
            for (const objectId of objectsWithUnresolvedDwarfCoords()) {
              if (resolveObjectSessionCoords(objectId, { recheckUnresolved: false }) > 0) enqueueSessionWeatherBackfill(objectId);
            }
          });
        }
        await stage(reason, 'session-thumbnails', () => prewarmSessionThumbnails(reason));
        await stage(reason, 'sub-frame-headers', async () => {
          const r = await warmSubFrameHeaders(withNewFiles);
          log.info({ reason, objects: r.objects, frames: r.frames }, '[post-import] sub-frame headers: %d object(s), %d frame(s)', r.objects, r.frames);
        });
        // After the headers it adds up. Objects whose files did not change are skipped by their fingerprint.
        await stage(reason, 'integration-totals', async () => {
          const r = await refreshIntegrationTotals(withNewFiles);
          log.info({ reason, objects: r.objects }, '[post-import] integration totals: %d object(s)', r.objects);
        });
        // After the totals, which say what the stacks hold beyond the sub-frames. The ranking of targets reads it.
        await stage(reason, 'good-hours', async () => {
          const r = await refreshGoodHours(withNewFiles);
          log.info({ reason, ...r }, '[post-import] good hours: %d object(s), %d worked out', r.objects, r.changed);
        });
        // After the headers: the exposure comes from them. A sweep covers every session, which is also the backfill.
        await stage(reason, 'session-figures', async () => {
          const r = refreshSessionLibraryFigures({ objectIds: withNewFiles });
          log.info({ reason, ...r }, '[post-import] session figures: %d checked, %d changed', r.checked, r.changed);
        });
        // Frame quality: linked folders that asked for it, plus (when Settings → Maintenance says so) every frame
        // the library still has unmeasured. Only the nightly sweep: it is the slow stage, and it is the one job that
        // may run for hours.
        if (reason === 'nightly') {
          await stage(reason, 'frame-analysis', async () => {
            const r = await measureNightlyFrames();
            log.info({ reason, ...r }, '[post-import] frame analysis: %d measured, %d failed (%s)', r.measured, r.failed, r.stoppedFor);
          });
        }
      });
      backgroundTail = run;
      return run;
    })
    : foreground;

  return { foreground, done };
}
