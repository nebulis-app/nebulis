import { Router, Request, Response } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { strictRateLimiter, takeRenderTurn } from '../middleware/rateLimit.js';
import fs from 'fs';
import path from 'path';
import sharp from '../lib/sharp-optional.js';
import { assertSafeRaster } from '../lib/imageSniff.js';
import { getCatalogEntry, resolveCatalogId, searchCatalog, getAllCatalogEntries, getAlsoKnownAs, isShippedCatalogId } from '../lib/catalogLookup.js';
import { parsePagination, paginate } from '../middleware/pagination.js';
import { raToDegs, decToDegs } from '../lib/astroCalc.js';
import { queryString } from '../lib/queryHelpers.js';
import { normalizeCatalogId } from '../lib/telescopeFiles.js';
import { looksLikeComet } from '../lib/library/movingObject.js';
import { cometPicture } from '../lib/cometPicture.js';
import { nearestObject } from '../lib/seestar/nowImaging.js';
import { recordFor } from '../lib/dsoCatalogData.js';
import { CATALOG_TIERS } from '../lib/catalogPack/manifest.js';
import {
  startPrefetch,
  cancelPrefetch,
  getPrefetchStatus,
  getCatalogCacheEntry,
  getCatalogCacheStats,
  wipeCatalogCache,
  fovForEntry,
  wikiImagePath,
  hubbleImagePath,
  imageCachePath,
  resizedImagePath,
  findCachedMaster,
  prefetchObjectWiki,
  prefetchObjectHubble,
  MASTER_WIDTH,
  MASTER_HEIGHT,
  isRunnablePrefetchPhase,
  isCanonicalResizedFilename,
  type ResizeFit,
} from '../lib/catalogPrefetch.js';
import { getPinnedCatalogSource } from '../lib/library/gallery.js';
import { getAllPackStates } from '../lib/catalogPack/state.js';
import { getById as getDsoById } from '../lib/dsoCatalog.js';
import { getSharplessEntry } from '../lib/sharplessCatalog.js';
import { prefetchSkyImage, fetchSkyCutout, skyCacheHasRoom } from '../lib/skyImage.js';
import {
  enrichObjectData,
  applyCatalogMetaToLibraryObject,
  catalogSizeText,
  resetEnrichmentCooldown,
  getLibraryObjectCoords,
  getObjectInfo,
  getObjectCatalogFallback,
} from '../lib/localLibrary.js';
import { DATA_DIR } from '../lib/paths.js';
import { isRecord, parseJsonRecord } from '../lib/typeGuards.js';
import { caldwellToNgcId, CALDWELL_FALLBACK_COORDS } from '../lib/caldwellCatalog.js';
import { getOverride, saveOverride, deleteOverride, getOverrideRecord } from '../lib/catalogOverrides.js';
import { getCuratedDescription, getSiblingDescription } from '../lib/curatedDescriptions.js';
import { lookupTimeZoneForCoordinates } from '../lib/observerTimezone.js';
import { catalogImageCacheControl } from '../lib/catalogImageCache.js';
import { getSkyDome, SkyDomeQuerySchema } from '../lib/skyDome.js';
import { log } from '../lib/logger.js';

/** Max requested thumbnail size — caps Sharp work and disk usage. */
const MAX_REQUEST_DIMENSION = 1920;

const router = Router();

/** Format a distance in light-years to a human-readable string. */
function formatDistance(ly: number): string {
  if (ly >= 1_000_000) {
    const mly = ly / 1_000_000;
    return `${mly % 1 === 0 ? mly.toFixed(0) : mly.toFixed(2)} million light-years`;
  }
  return `${ly.toLocaleString('en-US')} light-years`;
}

// ─── Sky image cache (disk-backed) ─────────────────────────────────
// Must use DATA_DIR (not process.cwd()) so the on-demand fetch writes to the
// same directory that the catalog prefetch job reads from. On Windows the
// installed app's cwd is the install directory, not the data directory.
const SKY_CACHE_DIR = path.join(DATA_DIR, 'sky-cache');
try { fs.mkdirSync(SKY_CACHE_DIR, { recursive: true }); } catch (err) {
  // Keep booting: the on-demand fetch will fail with a clearer error when it
  // cannot write, but say here why, instead of letting the first cache write
  // fail with no trace of the permission problem.
  console.warn(`[catalog] Could not create the sky image cache at ${SKY_CACHE_DIR}:`, err);
}

// List all catalog entries with optional search and pagination
router.get('/', (req: Request, res: Response) => {
  let entries = getAllCatalogEntries();

  // Optional type filter
  const typeFilter = queryString(req.query.type);
  if (typeFilter) {
    entries = entries.filter(e => e.type.toLowerCase().includes(typeFilter.toLowerCase()));
  }

  // Optional constellation filter
  const constellation = queryString(req.query.constellation);
  if (constellation) {
    entries = entries.filter(e => e.constellation.toLowerCase() === constellation.toLowerCase());
  }

  const pagination = parsePagination(req, 100);
  const result = paginate(entries, pagination);

  res.apiSuccess(result.items, { pagination: result.pagination });
});

// Search catalog
router.get('/search', (req: Request, res: Response) => {
  const q = String(req.query.q || '');
  if (!q) {
    res.apiError(400, 'MISSING_QUERY', 'Query parameter "q" is required');
    return;
  }
  const results = searchCatalog(q);
  const pagination = parsePagination(req);
  const result = paginate(results, pagination);

  res.apiSuccess(result.items, { pagination: result.pagination, query: q });
});

// The catalog object nearest a position, for a field the owner picked in the sky.
router.get('/nearest', (req: Request, res: Response) => {
  const ra = Number(req.query.ra);
  const dec = Number(req.query.dec);
  const fov = Number(req.query.fov);
  if (!Number.isFinite(ra) || ra < 0 || ra >= 24 || !Number.isFinite(dec) || dec < -90 || dec > 90) {
    res.apiError(400, 'BAD_COORDINATES', 'ra (hours) and dec (degrees) are required');
    return;
  }
  const longSide = Number.isFinite(fov) && fov > 0 ? Math.min(Math.max(fov, 0.5), 20) : 3;
  const near = nearestObject({ raDeg: ra * 15, decDeg: dec }, longSide);
  if (!near) {
    res.apiSuccess(null);
    return;
  }
  const record = recordFor(near.id);
  res.apiSuccess(record ? { id: record.id, name: record.name, type: record.type } : { id: near.id, name: near.label, type: null });
});

// What the sky map draws: the catalog to a magnitude limit, plus every imaged and wishlisted object, with status.
// Registered before `/:id`, which would otherwise take "skydome" for an object id.
router.get('/skydome', (req: Request, res: Response) => {
  const parsed = SkyDomeQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.apiError(400, 'INVALID_QUERY', parsed.error.issues[0]?.message ?? 'Invalid query parameters');
    return;
  }
  try {
    // Private: the statuses come from the library. Not kept by the browser, so a wishlist change shows on the next
    // visit; the server's own cache keeps a reload cheap.
    res.setHeader('Cache-Control', 'private, no-cache');
    res.apiSuccess(getSkyDome(parsed.data.magLimit));
  } catch (err) {
    res.apiError(500, 'SKYDOME_FAILED', err instanceof Error ? err.message : 'Failed to build the sky map');
  }
});

// In-flight resize lock — prevents duplicate Sharp work and clobbering writes
// when two requests for the same novel (id, w, h) arrive simultaneously. The
// second caller awaits the first's promise instead of starting its own resize.
// Keys are removed on completion (or failure) so transient errors retry.
const inflightResizes = new Map<string, Promise<void>>();

// Resized-cache pruning.
//
// The canonical thumbnail sizes (see CANONICAL_THUMBNAIL_SIZES) are a fixed set
// that every client requests. A resize of a static DSS2/Hubble/Wikipedia master
// is deterministic and permanently reusable, and its cache key already carries
// the source segment so it self-busts when the picked master changes. That
// population is naturally bounded by catalog size (~a few thousand objects ×
// 4 sizes), so canonical files are NEVER evicted — pruning them only forces a
// re-resize on the next view, and when the nightly prefetch regenerates them it
// thrashes the whole cache (the churn that used to freeze the event loop
// mid-prune and 404 every in-flight /library/file and /fits-thumbnail request).
//
// Only NON-canonical sizes grow without bound — a debug tool, integration test,
// or third-party client asking for an arbitrary W×H that nothing reuses. Those
// are the only files this pruner touches, capped and evicted oldest-first.
const NON_CANONICAL_CACHE_MAX_FILES = 1000;
// A canonical count far past catalog-size × sizes × sources means something is
// generating garbage names; log it rather than silently deleting real cache.
const CANONICAL_CACHE_WARN_THRESHOLD = 50_000;
// Stat/unlink in chunks, yielding to the event loop between each, so a large
// one-time cleanup never blocks request handling.
const PRUNE_BATCH = 250;
let pruneInProgress = false;
let lastPruneAt = 0;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000; // throttle to once per hour

const yieldToEventLoop = () => new Promise<void>(resolve => setImmediate(resolve));

async function maybePruneResizedCache(): Promise<void> {
  const now = Date.now();
  if (pruneInProgress) return;
  if (now - lastPruneAt < PRUNE_INTERVAL_MS) return;
  pruneInProgress = true;
  lastPruneAt = now;
  try {
    const dir = path.join(DATA_DIR, 'sky-cache', 'resized');
    let names: string[];
    try { names = await fs.promises.readdir(dir); } catch { return; }

    const disposable = names.filter(n => !isCanonicalResizedFilename(n));
    if (disposable.length <= NON_CANONICAL_CACHE_MAX_FILES) {
      const canonicalCount = names.length - disposable.length;
      if (canonicalCount > CANONICAL_CACHE_WARN_THRESHOLD) {
        console.warn(
          `[catalog] resized cache holds ${canonicalCount} canonical thumbnails ` +
          `(expected well under ${CANONICAL_CACHE_WARN_THRESHOLD}) — possible cache-key bug`,
        );
      }
      return;
    }

    // atime (last access) evicts cold files first; fall back to mtime where the
    // filesystem doesn't track atime.
    const stats: { name: string; atime: number }[] = [];
    for (let i = 0; i < disposable.length; i += PRUNE_BATCH) {
      await Promise.all(disposable.slice(i, i + PRUNE_BATCH).map(async name => {
        try {
          const s = await fs.promises.stat(path.join(dir, name));
          stats.push({ name, atime: s.atimeMs || s.mtimeMs });
        } catch { /* vanished between readdir and stat — nothing to do */ }
      }));
      await yieldToEventLoop();
    }
    stats.sort((a, b) => a.atime - b.atime); // oldest first

    const victims = stats.slice(0, Math.max(0, stats.length - NON_CANONICAL_CACHE_MAX_FILES));
    let deleted = 0;
    for (let i = 0; i < victims.length; i += PRUNE_BATCH) {
      await Promise.all(victims.slice(i, i + PRUNE_BATCH).map(async ({ name }) => {
        try { await fs.promises.unlink(path.join(dir, name)); deleted++; } catch { /* skip */ }
      }));
      await yieldToEventLoop();
    }
    if (deleted > 0) {
      console.log(`[catalog] pruned ${deleted} non-canonical resized thumbnails (cap: ${NON_CANONICAL_CACHE_MAX_FILES})`);
    }
  } finally {
    pruneInProgress = false;
  }
}

/**
 * Resize `masterPath` to `dest` at `w×h` with the canonical Sharp options.
 * Concurrent calls for the same `dest` share one resize operation.
 */
async function runResize(
  id: string,
  w: number,
  h: number,
  masterPath: string,
  dest: string,
  fit: ResizeFit = 'inside',
): Promise<void> {
  const key = `${id}_${w}x${h}_${fit}`;
  const existing = inflightResizes.get(key);
  if (existing) return existing;

  const work = (async () => {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    // `cover` fills the requested W×H exactly by center-cropping the master.
    // Used by tvOS full-screen so a 3:2 master fills a 16:9 TV without bars.
    // `withoutEnlargement` is omitted in cover mode — letterboxing a small
    // master into a TV frame defeats the point of asking for a fill.
    await assertSafeRaster(masterPath);
    await sharp(masterPath)
      .resize(w, h, fit === 'cover'
        ? { fit: 'cover', position: 'centre' }
        : { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 85, mozjpeg: true })
      .toFile(dest);
  })();

  inflightResizes.set(key, work);
  try {
    await work;
  } finally {
    inflightResizes.delete(key);
  }

  // Fire and forget — pruning is throttled internally and doesn't affect this response.
  void maybePruneResizedCache();
}

/**
 * Master priority (best → worst), checked in order:
 *   - `hubble_<ID>.webp` — NASA Hubble (Caldwell objects, full resolution)
 *   - `wiki_<ID>.jpg`    — Wikipedia thumbnail (curated astrophotography)
 *   - `<ID>_master.jpg`  — DSS2 plate at MASTER_WIDTH × MASTER_HEIGHT
 *
 * Request shape:
 *   - No `?w=&h=`  → serve the master directly (full quality, for full-screen views).
 *   - With `?w=H&h=H` → return a Sharp-resized JPG cached at `resized/<ID>_<w>x<h>.jpg`
 *                       so subsequent same-size requests are instant disk reads.
 *
 * Cold cache (no master available) triggers a live DSS2 fetch at master size,
 * then resizes from that for the requested thumbnail. Subsequent calls for
 * any size hit the disk-cached master and resize instantly.
 *
 * Caldwell C-numbers (e.g. "C21") are resolved to their canonical NGC/IC id
 * (e.g. "NGC4449") at the top of the handler. All file paths are built from
 * the canonical id, so there is exactly one master per object.
 */
router.get('/:id/image', async (req: Request, res: Response) => {
  const rawId = normalizeCatalogId(resolveCatalogId(String(req.params.id)));
  // Resolve Caldwell C-numbers once — everything below uses the canonical id.
  const id = caldwellToNgcId(rawId) ?? rawId;

  // Parse optional resize params. Missing or zero = serve master at native size.
  const reqW = Number(req.query.w);
  const reqH = Number(req.query.h);
  const wantsResize = reqW > 0 && reqH > 0;
  const width = Math.min(reqW || MASTER_WIDTH, MAX_REQUEST_DIMENSION);
  const height = Math.min(reqH || MASTER_HEIGHT, MAX_REQUEST_DIMENSION);
  // `?fill=cover` center-crops the master to exactly W×H — used by tvOS
  // full-screen so a 3:2 master fills a 16:9 TV without pillarbox bars.
  // Anything else (including missing) falls back to letterboxing aspect-fit.
  const fit: ResizeFit = req.query.fill === 'cover' ? 'cover' : 'inside';
  // `?source=hubble|wiki|dss2` pins to a specific cached master, bypassing
  // the default Hubble > Wikipedia > DSS2 priority. Used by the gallery
  // modal so users can choose which variant to render. Unknown values fall
  // through to the default priority.
  const requestedSource = String(req.query.source ?? '');
  const explicitSource: 'hubble' | 'wiki' | 'dss2' | null =
    requestedSource === 'hubble' || requestedSource === 'wiki' || requestedSource === 'dss2'
      ? requestedSource
      : null;

  // With no explicit `?source=`, honor a master the user pinned for this
  // object on its library page (the gallery image picker's "use this variant").
  // Without this the catalog browser kept showing Hubble/Wikipedia for an
  // object whose object page shows the DSS2 plate the user chose. Only affects
  // objects with a user-set `catalog-source:*` pin; everything else is
  // unchanged. Try the raw id and the canonicalised id since a library object
  // may be keyed under either ("M100" vs "NGC4321").
  const pinnedSource: 'hubble' | 'wiki' | 'dss2' | null =
    explicitSource
    ?? getPinnedCatalogSource(rawId)
    ?? (id !== rawId ? getPinnedCatalogSource(id) : null);

  // A comet has no catalog master and no fixed position to fetch one for. An explicit `?source=` still goes the
  // ordinary way. Kept for an hour only: importing the comet changes the answer under the same URL.
  if (!explicitSource && looksLikeComet(String(req.params.id))) {
    try {
      const picture = await cometPicture(String(req.params.id), { width, height, fit });
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.type('image/jpeg').send(picture);
    } catch (err) {
      console.error('[catalog] comet picture failed for', req.params.id, err);
      res.apiError(500, 'RESIZE_FAILED', 'Failed to resize image');
    }
    return;
  }

  // ── Find best available master ──
  // Shared with /api/library/objects/:id/thumbnail via findCachedMaster, so
  // the gallery card and the object detail header always pick the same file.
  // Resize logic below uses Sharp's withoutEnlargement: true so a small
  // master is served at native size rather than upscaled-and-softened.
  //
  // Note: master selection runs BEFORE the resize-cache check so the cache
  // file name can include the master source. Otherwise an old DSS2-derived
  // thumbnail would keep being served forever after the priority changed
  // to prefer Hubble — `Cache-Control: immutable` stops the browser from
  // re-fetching, and the file name was previously unkeyed by source.
  let master = findCachedMaster(id, pinnedSource);

  // ── Cold cache: live fetch DSS2 master ──
  if (!master) {
    if (!(await takeRenderTurn(req, res))) return;
    try {
      const dsoEntry = getDsoById(id);
      let raDegs: number | undefined = dsoEntry?.ra != null ? dsoEntry.ra * 15 : undefined;
      let decDegs: number | undefined = dsoEntry?.dec;

      if (raDegs == null || decDegs == null) {
        // Try original (pre-canonicalization) id in library DB for objects that
        // were imported under their C-number before canonicalization was added.
        const libCoords = getLibraryObjectCoords(id, rawId);
        if (libCoords?.ra) raDegs = raToDegs(libCoords.ra);
        if (libCoords?.dec) decDegs = decToDegs(libCoords.dec);
      }

      // Last resort: built-in coords for Caldwell objects with no NGC/IC designation
      // (e.g. C99 Coalsack) that are absent from the DSO catalog and library.
      const caldwellFallback = (() => {
        const m = rawId.match(/^C(\d{1,3})$/i);
        return m ? (CALDWELL_FALLBACK_COORDS[parseInt(m[1], 10)] ?? null) : null;
      })();
      if ((raDegs == null || decDegs == null) && caldwellFallback) {
        raDegs = caldwellFallback.ra * 15;
        decDegs = caldwellFallback.dec;
      }

      // Sharpless emission nebulas are absent from the DSO/OpenNGC catalog.
      // Fall back to the Sharpless catalog's own coordinates (stored in decimal
      // degrees) so a cold cache can still fetch a DSS2 master.
      const sh2Fallback = (raDegs == null || decDegs == null) ? getSharplessEntry(id) : null;
      if (sh2Fallback) { raDegs = sh2Fallback.raDeg; decDegs = sh2Fallback.decDeg; }

      const fov = req.query.fov != null && req.query.fov !== ''
        ? Number(req.query.fov) || 1.0
        : fovForEntry(
            dsoEntry?.majorAxisArcmin
            ?? caldwellFallback?.majorAxisArcmin
            ?? (sh2Fallback && sh2Fallback.sizeArcmin > 0 ? sh2Fallback.sizeArcmin : null),
          );

      // Interactive request: use a short fetch deadline. The default 60s suits
      // the background prefetch job, but here the browser is holding one of its
      // ~6 per-origin connections open for the answer — on a dead/offline
      // network a long hang per uncached thumbnail starves real API calls.
      const fetched = await prefetchSkyImage(id, {
        fov,
        ra: raDegs,
        dec: decDegs,
        timeoutMs: 15_000,
      });
      if (fetched) master = { source: 'dss2', path: fetched, contentType: 'image/jpeg' };
    } catch { /* external service unavailable */ }
  }

  if (!master) {
    res.apiError(404, 'NOT_CACHED', `No image available for "${rawId}".`);
    return;
  }

  // ── No resize requested: stream the master directly ──
  if (!wantsResize) {
    const masterStat = fs.statSync(master.path);
    const lastModified = new Date(masterStat.mtimeMs).toUTCString();
    const ifModSince = req.headers['if-modified-since'];
    if (ifModSince && masterStat.mtimeMs <= new Date(ifModSince).getTime() + 1000) {
      res.status(304).end();
      return;
    }
    res.setHeader('Content-Type', master.contentType);
    res.setHeader('Last-Modified', lastModified);
    res.setHeader('Cache-Control', catalogImageCacheControl(master.source));
    const s = fs.createReadStream(master.path);
    s.on('error', err => {
      log.error({ err }, 'catalog_image_stream_failed');
      if (!res.headersSent) res.status(500).end();
    });
    s.pipe(res);
    return;
  }

  // ── Resized cache hit ──
  // Keyed on (id, source, w, h, fit) so the file name changes when the
  // selected master does — preventing stale cross-source thumbnails.
  // Cache-Control comes from catalogImageCacheControl: immutable for a final
  // Hubble/Wikipedia master, 30 days for a DSS2 plate that a pack could still
  // replace with something better.
  const resizedPath = resizedImagePath(id, width, height, fit, master.source);
  try {
    const stat = fs.statSync(resizedPath);
    if (stat.isFile() && stat.size > 0) {
      const lastModified = new Date(stat.mtimeMs).toUTCString();
      const ifModSince = req.headers['if-modified-since'];
      if (ifModSince && stat.mtimeMs <= new Date(ifModSince).getTime() + 1000) {
        res.status(304).end();
        return;
      }
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Last-Modified', lastModified);
      res.setHeader('Cache-Control', catalogImageCacheControl(master.source));
      const s = fs.createReadStream(resizedPath);
      s.on('error', err => {
      log.error({ err }, 'catalog_image_stream_failed');
      if (!res.headersSent) res.status(500).end();
    });
      s.pipe(res);
      return;
    }
  } catch { /* not cached, fall through to resize */ }

  // ── No room for another thumbnail: send the master as it is ──
  // Not cacheable, so the client asks again and gets the real size once there is room.
  if (!skyCacheHasRoom()) {
    res.setHeader('Content-Type', master.contentType);
    res.setHeader('Cache-Control', 'no-store');
    const s = fs.createReadStream(master.path);
    s.on('error', err => {
      log.error({ err }, 'catalog_image_stream_failed');
      if (!res.headersSent) res.status(500).end();
    });
    s.pipe(res);
    return;
  }

  // ── Resize from master via Sharp, cache to disk, stream result ──
  // fit: 'inside' preserves the master's aspect ratio without cropping —
  // critical for astronomical imagery where every part of the frame may
  // contain real signal. The output may be smaller than W×H in one
  // dimension; clients should render with .scaledToFit / object-contain.
  // withoutEnlargement: true keeps small masters at native size rather
  // than upscaling and softening them.
  if (!(await takeRenderTurn(req, res))) return;
  try {
    await runResize(id, width, height, master.path, resizedPath, fit);

    const resizedStat = fs.statSync(resizedPath);
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Last-Modified', new Date(resizedStat.mtimeMs).toUTCString());
    res.setHeader('Cache-Control', catalogImageCacheControl(master.source));
    const s = fs.createReadStream(resizedPath);
    s.on('error', err => {
      log.error({ err }, 'catalog_image_stream_failed');
      if (!res.headersSent) res.status(500).end();
    });
    s.pipe(res);
  } catch (err) {
    console.error('[catalog] resize failed for', id, `${width}x${height}:`, err);
    if (!res.headersSent) res.apiError(500, 'RESIZE_FAILED', 'Failed to resize image');
  }
});

/** Resolve an object's RA/Dec to decimal degrees (DSO catalog → library DB →
 *  Caldwell and Sharpless fallbacks). Mirrors the resolution in the /:id/image
 *  route, including the Sharpless fallback a cold image fetch has always had. */
function resolveObjectRaDecDegs(id: string, rawId: string): { ra: number; dec: number } | null {
  const dsoEntry = getDsoById(id);
  let raDegs: number | undefined = dsoEntry?.ra != null ? dsoEntry.ra * 15 : undefined;
  let decDegs: number | undefined = dsoEntry?.dec;

  if (raDegs == null || decDegs == null) {
    const libCoords = getLibraryObjectCoords(id, rawId);
    if (libCoords?.ra) raDegs = raToDegs(libCoords.ra);
    if (libCoords?.dec) decDegs = decToDegs(libCoords.dec);
  }

  if (raDegs == null || decDegs == null) {
    const m = rawId.match(/^C(\d{1,3})$/i);
    const fallback = m ? (CALDWELL_FALLBACK_COORDS[parseInt(m[1], 10)] ?? null) : null;
    if (fallback) { raDegs = fallback.ra * 15; decDegs = fallback.dec; }
  }

  if (raDegs == null || decDegs == null) {
    const sh2 = getSharplessEntry(id);
    if (sh2) { raDegs = sh2.raDeg; decDegs = sh2.decDeg; }
  }

  if (raDegs == null || decDegs == null) return null;
  return { ra: raDegs, dec: decDegs };
}

// ─── Framing atlas: square sky cutout at an arbitrary FOV ────────────────
//
// Unlike /:id/image (one master per object at a fixed field), this returns a
// square DSS2 cutout spanning the requested `fov` degrees, centered on the
// object, cached per FOV bucket. The framing/mosaic modal uses it so the sky
// fills the background at any zoom level. Public (see auth bypass list) so a
// plain <img> tag can load it without an Authorization header.

/**
 * The same square cutout centred on a position rather than an object, for a mosaic whose centre is a patch of sky
 * between catalog objects. `ra` is decimal hours, `dec` decimal degrees, `fov` the whole square's width in degrees.
 */
router.get('/sky', strictRateLimiter, async (req: Request, res: Response) => {
  const raHours = Number(req.query.ra);
  const dec = Number(req.query.dec);
  const fovDeg = Number(req.query.fov);
  if (!Number.isFinite(raHours) || raHours < 0 || raHours >= 24 || !Number.isFinite(dec) || dec < -90 || dec > 90) {
    res.apiError(400, 'BAD_COORDINATES', 'ra (hours, 0 to 24) and dec (degrees, -90 to 90) are required.');
    return;
  }
  if (!Number.isFinite(fovDeg) || fovDeg <= 0 || fovDeg > 30) {
    res.apiError(400, 'BAD_FOV', 'A fov from 0 to 30 degrees is required.');
    return;
  }
  const sizePx = Number(req.query.size) || 800;
  const file = await fetchSkyCutout({
    id: `sky_${raHours.toFixed(4)}_${dec.toFixed(4)}`,
    ra: raHours * 15,
    dec,
    fovDeg,
    sizePx,
  });
  if (!file) {
    res.apiError(404, 'NOT_CACHED', 'No sky image available for that position.');
    return;
  }
  try {
    const stat = fs.statSync(file);
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
    const s = fs.createReadStream(file);
    s.on('error', err => {
      log.error({ err }, 'catalog_image_stream_failed');
      if (!res.headersSent) res.status(500).end();
    });
    s.pipe(res);
  } catch {
    res.apiError(404, 'NOT_CACHED', 'No sky image available for that position.');
  }
});

router.get('/:id/sky', strictRateLimiter, async (req: Request, res: Response) => {
  const rawId = normalizeCatalogId(String(req.params.id));
  const id = caldwellToNgcId(rawId) ?? rawId;

  const fovDeg = Number(req.query.fov);
  if (!Number.isFinite(fovDeg) || fovDeg <= 0) {
    res.apiError(400, 'BAD_FOV', 'A positive fov (degrees) is required.');
    return;
  }
  const sizePx = Number(req.query.size) || 800;

  const coords = resolveObjectRaDecDegs(id, rawId);
  if (!coords) {
    res.apiError(404, 'NO_COORDS', `No coordinates known for "${rawId}".`);
    return;
  }

  const file = await fetchSkyCutout({ id, ra: coords.ra, dec: coords.dec, fovDeg, sizePx });
  if (!file) {
    res.apiError(404, 'NOT_CACHED', `No sky image available for "${rawId}".`);
    return;
  }

  try {
    const stat = fs.statSync(file);
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
    const s = fs.createReadStream(file);
    s.on('error', err => {
      log.error({ err }, 'catalog_image_stream_failed');
      if (!res.headersSent) res.status(500).end();
    });
    s.pipe(res);
  } catch {
    res.apiError(404, 'NOT_CACHED', `No sky image available for "${rawId}".`);
  }
});

// ─── Cached master inventory ────────────────────────────────────────────
/**
 * Lists which masters are currently cached on disk for one object. Used by
 * the gallery image picker so the user can browse cached variants (Hubble
 * vs Wikipedia vs DSS2) and pin a specific source instead of letting the
 * server auto-pick by priority.
 *
 * Each entry has a thumbnail URL the client can render directly:
 *   /api/catalog/<id>/image?source=<source>&w=…&h=…
 */
router.get('/:id/sources', async (req: Request, res: Response) => {
  const rawId = normalizeCatalogId(String(req.params.id));
  const id = caldwellToNgcId(rawId) ?? rawId;

  type SourceEntry = {
    source: 'hubble' | 'wiki' | 'dss2';
    label: string;
    sizeBytes: number;
    width: number | null;
    height: number | null;
  };
  const candidates: { source: SourceEntry['source']; label: string; path: string }[] = [
    { source: 'hubble', label: 'NASA Hubble',     path: hubbleImagePath(id) },
    { source: 'wiki',   label: 'Wikipedia',       path: wikiImagePath(id) },
    { source: 'dss2',   label: 'CDS DSS2 Survey', path: imageCachePath(id) },
  ];

  const sources: SourceEntry[] = [];
  for (const c of candidates) {
    try {
      const stat = fs.statSync(c.path);
      if (!stat.isFile() || stat.size === 0) continue;
      // Cheap header read — no full decode.
      await assertSafeRaster(c.path);
      const meta = await sharp(c.path).metadata();
      sources.push({
        source: c.source,
        label: c.label,
        sizeBytes: stat.size,
        width: meta.width ?? null,
        height: meta.height ?? null,
      });
    } catch { /* not present */ }
  }

  res.apiSuccess({ id, sources });
});

// ─── Per-object force re-fetch ──────────────────────────────────────────
/**
 * Force-fetch the DSS2 master for one catalog object. Used by the gallery
 * image picker's "re-fetch" button so users can recover from a single
 * object that was missed by the bulk prefetch (alasky timeout, transient
 * 5xx, etc.) without having to wipe and rerun the whole catalog.
 *
 * Always blocks until the fetch completes (success or failure) so the
 * client can show a loading state and immediately invalidate its
 * `catalog-sources` query when the response arrives.
 */
router.post('/:id/prefetch', requireAdmin, async (req: Request, res: Response) => {
  const rawId = normalizeCatalogId(String(req.params.id));
  const id = caldwellToNgcId(rawId) ?? rawId;
  const dsoEntry = getDsoById(id);
  const fov = fovForEntry(dsoEntry?.majorAxisArcmin ?? null);
  const ra = dsoEntry?.ra != null ? dsoEntry.ra * 15 : undefined;
  const dec = dsoEntry?.dec ?? undefined;

  try {
    const [dss2Result, wikiResult, hubbleResult] = await Promise.allSettled([
      prefetchSkyImage(id, { fov, ra, dec, force: true }),
      prefetchObjectWiki(id, undefined, true),
      prefetchObjectHubble(id),
    ]);
    res.apiSuccess({
      id,
      dss2: dss2Result.status === 'fulfilled' ? !!dss2Result.value : false,
      wiki: wikiResult.status === 'fulfilled' ? wikiResult.value : false,
      hubble: hubbleResult.status === 'fulfilled' ? hubbleResult.value : false,
    });
  } catch (err) {
    res.apiError(500, 'PREFETCH_FAILED', err instanceof Error ? err.message : 'Prefetch failed');
  }
});

// ─── Object info (served from DB — enriched during import) ──────────────
/** Ids already sent for a Wikipedia lookup this run, so repeated opens do not repeat it. */
const wikiLookupsTried = new Set<string>();

router.get('/:id/info', (_req: Request, res: Response) => {
  const id = resolveCatalogId(String(_req.params.id));

  // Try library DB first (pre-enriched during import)
  const obj = getObjectInfo(id);

  // Fall back to static catalog for non-imported objects
  const entry = getCatalogEntry(id);

  // Reject completely unknown objects — if the ID is neither in the user's
  // library nor in the static catalog, there is nothing real to return.
  if (!obj && !entry) {
    res.apiError(404, 'NOT_FOUND', `Catalog entry "${id}" not found`);
    return;
  }

  // Pre-fetched Wikipedia cache — populated by the catalog prefetch job
  const cached = getCatalogCacheEntry(id);
  const curated = getCuratedDescription(id);

  // Prefer the Wikipedia extract when available — it's richer than the
  // short one-liners saved during library import. Fall back to curated
  // descriptions for popular objects, then the library/static description.
  const wikiExtract = cached?.status === 'ok' ? cached.extract : '';
  const ownDescription = curated?.extract || wikiExtract || obj?.description || entry?.description || '';
  // Last resort: borrow the text of an object that shares this one's common
  // name (a section of the same nebula), so it never replaces real data.
  const sibling = ownDescription ? null : getSiblingDescription(id);
  const description = ownDescription || sibling?.extract || '';

  const wikiUrl =
    curated?.wikiUrl
    || (cached?.status === 'ok' ? cached.wikiUrl : '')
    || obj?.wikiUrl
    || sibling?.wikiUrl
    || null;

  // User overrides win over every other source — they're the user's intent.
  // Crucially this beats the Wikipedia extract for description, which the
  // base merge inside getCatalogEntry can't do (the extract is only
  // consulted in this route).
  const override = getOverride(id);
  // The library row is a copy taken at import, so the current catalog comes first. Not for an entry that exists only
  // as an override: its blank fields are placeholders ("Unknown", the bare id), not catalog values.
  const known = isShippedCatalogId(id) ? entry : undefined;
  const distanceLy = override?.distanceLy ?? entry?.distanceLy ?? obj?.distanceLy;

  const info = {
    name: override?.name ?? known?.name ?? obj?.objectName ?? entry?.name ?? id,
    type: override?.type ?? known?.type ?? obj?.objectType ?? entry?.type ?? 'Unknown',
    constellation: override?.constellation ?? obj?.constellation ?? entry?.constellation ?? 'Unknown',
    magnitude: override?.magnitude ?? (known ? known.magnitude : obj?.magnitude ?? entry?.magnitude) ?? null,
    description: override?.description ?? description,
    ra: override?.ra ?? obj?.ra ?? entry?.ra ?? null,
    dec: override?.dec ?? obj?.dec ?? entry?.dec ?? null,
    distance: distanceLy != null ? formatDistance(distanceLy) : null,
    distanceLy: distanceLy ?? null,
    size: catalogSizeText(id) || obj?.sizeArcmin || (entry?.majorAxisArcmin != null ? `${entry.majorAxisArcmin.toFixed(1)}'` : null),
    imageUrl: `/api/catalog/${encodeURIComponent(id)}/image`,
    wikiUrl,
    alsoKnownAs: getAlsoKnownAs(id),
    override: getOverrideRecord(id) ?? null,
  };

  // When the object is in the library but has no description yet, trigger a
  // background re-enrichment. Skip if catalogCache already recorded not_found —
  // the prefetch job already determined Wikipedia has no page for this object,
  // so retrying on every /info request just hammers Wikipedia pointlessly.
  if (!ownDescription && obj && cached?.status !== 'not_found') {
    enrichObjectData(id).catch(() => {});
  }

  // An object that is not in the library (a planner or wishlist target) never
  // got that fetch, so it stayed empty. Ask Wikipedia once per run for it; the
  // answer is cached, so the next open of the same object has the text.
  if (!ownDescription && !obj && cached?.status !== 'not_found' && !wikiLookupsTried.has(id)) {
    wikiLookupsTried.add(id);
    prefetchObjectWiki(id).catch(() => {});
  }

  res.apiSuccess(info);
});

// ─── User overrides for catalog metadata ─────────────────────────────────
// Layered on top of every read path via getCatalogEntry / the /info route.
// Admin-only (matches the prefetch routes' permission model).
// The current override (if any) is exposed on /info via the `override` field
// so the UI can pre-fill its edit form without a second request.

router.put('/:id/override', requireAdmin, (req: Request, res: Response) => {
  const id = String(req.params.id);
  // `req.body` is `any` in the Express types. Funnel it through `unknown` and a
  // real runtime guard so nothing downstream inherits that `any` — and so an
  // array body (which passes a bare `typeof === 'object'` test) is rejected
  // rather than read field-by-field as an object with every field undefined.
  const rawBody: unknown = req.body;
  const body: Record<string, unknown> = isRecord(rawBody) ? rawBody : {};

  const asString = (v: unknown): string | undefined =>
    typeof v === 'string' ? v : undefined;
  const asNumber = (v: unknown): number | undefined => {
    if (v === '' || v == null) return undefined;
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? n : undefined;
  };

  const patch = {
    name: asString(body.name),
    type: asString(body.type),
    constellation: asString(body.constellation),
    magnitude: asNumber(body.magnitude),
    description: asString(body.description),
    ra: asString(body.ra),
    dec: asString(body.dec),
    distanceLy: asNumber(body.distanceLy),
  };
  const record = saveOverride(id, patch, req.userId ?? null);
  syncLibraryObjectAfterOverride(id);
  res.apiSuccess(record);
});

router.delete('/:id/override', requireAdmin, (req: Request, res: Response) => {
  const id = String(req.params.id);
  const removed = deleteOverride(id);
  syncLibraryObjectAfterOverride(id);
  res.apiSuccess({ removed });
});

/**
 * Push a just-changed override down onto the object's denormalized
 * `libraryObjects` columns.
 *
 * Overrides merge into `getCatalogEntry` at read time, so the object detail
 * page reflected an edit straight away, but the library grid and the object
 * type filter chips read the stored columns and kept the stale value until an
 * import happened to re-resolve them. Correcting an object's type therefore
 * looked like it had done nothing.
 *
 * Correcting the identity is also the one event that can turn a permanent
 * enrichment miss into a hit, so the negative cache is cleared here and a
 * fresh lookup forced. Best-effort and fire-and-forget: it is a network call,
 * and the edit itself has already been saved.
 */
function syncLibraryObjectAfterOverride(id: string): void {
  try {
    if (!applyCatalogMetaToLibraryObject(id)) return;
    resetEnrichmentCooldown(id);
    enrichObjectData(id, { force: true }).catch(() => {});
  } catch {
    // A failed re-resolve must not fail the edit the user just made. The next
    // import re-resolves these columns anyway.
  }
}

// ─── Catalog credits ────────────────────────────────────────────────────
// Returns image credit info for a specific object. Reads from credits-{tier}.json
// files installed into sky-cache/ by the catalog pack installer.
router.get('/credits/:id', (req: Request, res: Response) => {
  const id = normalizeCatalogId(String(req.params.id || ''));
  const creditsDir = path.join(DATA_DIR, 'sky-cache');

  for (const tier of CATALOG_TIERS) {
    const creditsPath = path.join(creditsDir, `credits-${tier}.json`);
    try {
      // credits-*.json is installed from a downloaded catalog pack, so it is
      // parsed with a guard rather than asserted: a truncated or replaced file
      // moves on to the next tier instead of `id in credits` throwing on a
      // non-object.
      const credits = parseJsonRecord(fs.readFileSync(creditsPath, 'utf8'));
      if (credits && id in credits) {
        res.apiSuccess(credits[id]);
        return;
      }
    } catch { /* file not present or unreadable */ }
  }

  res.apiError(404, 'NOT_FOUND', 'No credits found for this object');
});

// ─── Catalog prefetch job routes ─────────────────────────────────────────

// Admin-only diagnostic endpoint — walks each pack install step and reports
// exactly where the process fails without modifying any state. It makes two
// outbound downloads per call, so it is not public.
router.get('/prefetch/pack-debug', requireAdmin, async (_req: Request, res: Response) => {
  const PACK_INDEX_URL = 'https://downloads.nebulis.app/catalog/v1/index.json';
  const PACK_INDEX_SIG_URL = 'https://downloads.nebulis.app/catalog/v1/index.json.sig';
  const { verifyManifestSignature } = await import('../lib/catalogPack/verify.js');
  const { PackIndex } = await import('../lib/catalogPack/manifest.js');
  const { fetchJson, fetchText } = await import('../lib/catalogPack/download.js');
  const skyCacheDir = path.join(DATA_DIR, 'sky-cache');
  const signal = AbortSignal.timeout(15_000);

  const steps: Record<string, unknown> = {};

  // Step 1: sky-cache inventory
  try {
    const files = fs.readdirSync(skyCacheDir);
    const masters = files.filter(f => f.endsWith('_master.jpg'));
    const hubble  = files.filter(f => f.startsWith('hubble_'));
    const wiki    = files.filter(f => f.startsWith('wiki_'));
    steps.skyCacheInventory = { total: files.length, masters: masters.length, hubble: hubble.length, wiki: wiki.length };
  } catch (err) {
    steps.skyCacheInventory = { error: err instanceof Error ? err.message : String(err) };
  }

  // Step 2: pack state from DB
  steps.installedPacks = getAllPackStates();

  // Step 3: fetch index.json
  let indexBuf: Buffer | null = null;
  try {
    indexBuf = await fetchJson(PACK_INDEX_URL, signal);
    steps.indexFetch = { ok: true, bytes: indexBuf.length };
  } catch (err) {
    steps.indexFetch = { ok: false, error: err instanceof Error ? err.message : String(err) };
    return res.apiSuccess({ steps });
  }

  // Step 4: fetch index.json.sig
  let indexSig: string | null = null;
  try {
    indexSig = await fetchText(PACK_INDEX_SIG_URL, signal);
    steps.indexSigFetch = { ok: true, bytes: indexSig.length };
  } catch (err) {
    steps.indexSigFetch = { ok: false, error: err instanceof Error ? err.message : String(err) };
    return res.apiSuccess({ steps });
  }

  // Step 5: signature verification
  const sigValid = verifyManifestSignature(indexBuf, indexSig);
  steps.indexSignature = { valid: sigValid };
  if (!sigValid) return res.apiSuccess({ steps });

  // Step 6: parse index
  let parsedIndex: { tiers: { tier: string; version: string; totalObjects: number; archiveUrl: string; manifestUrl: string; manifestSigUrl: string; archiveSha256: string }[] } | null = null;
  try {
    // Annotated `unknown` so JSON.parse's `any` return stops here rather than
    // flowing into the call as an unchecked argument. PackIndex.parse does the
    // real validation.
    const rawIndex: unknown = JSON.parse(indexBuf.toString('utf8'));
    parsedIndex = PackIndex.parse(rawIndex);
    steps.indexParse = { ok: true, tiers: parsedIndex.tiers.map(t => ({
      tier: t.tier, version: t.version, totalObjects: t.totalObjects, archiveUrl: t.archiveUrl,
    })) };
  } catch (err) {
    steps.indexParse = { ok: false, error: err instanceof Error ? err.message : String(err) };
    return res.apiSuccess({ steps });
  }

  // Step 7: fetch manifest for each tier
  const tierResults: Record<string, unknown> = {};
  for (const entry of parsedIndex.tiers) {
    const t: Record<string, unknown> = { version: entry.version, totalObjects: entry.totalObjects, archiveUrl: entry.archiveUrl };
    try {
      const [mBuf, mSig] = await Promise.all([
        fetchJson(entry.manifestUrl, signal),
        fetchText(entry.manifestSigUrl, signal),
      ]);
      t.manifestFetch = { ok: true, bytes: mBuf.length };
      t.manifestSignature = { valid: verifyManifestSignature(mBuf, mSig) };
    } catch (err) {
      t.manifestFetch = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    tierResults[entry.tier] = t;
  }
  steps.tiers = tierResults;

  res.apiSuccess({ steps });
});

router.get('/prefetch/status', (_req: Request, res: Response) => {
  res.apiSuccess({
    ...getPrefetchStatus(),
    stats: getCatalogCacheStats(),
    packStates: getAllPackStates(),
  });
});

router.post('/prefetch/start', requireAdmin, (req: Request, res: Response) => {
  const force = req.query.force === '1' || req.query.force === 'true';
  const packsOnly = req.query.packsOnly === '1' || req.query.packsOnly === 'true';
  const rawPhase = String(req.query.phase || '');
  // Narrow via the same guard catalogPrefetch.ts uses internally, so a new
  // runnable phase added there doesn't silently fall through to "run everything".
  const phase = isRunnablePrefetchPhase(rawPhase) ? rawPhase : undefined;
  const rawScope = String(req.query.scope || '');
  const scope: 'curated' | 'full' =
    rawScope === 'full' ? 'full' : 'curated';
  const result = startPrefetch({ force, phase, scope, packsOnly });
  res.apiSuccess({ ...result, status: getPrefetchStatus() });
});

router.post('/prefetch/cancel', requireAdmin, (_req: Request, res: Response) => {
  const cancelled = cancelPrefetch();
  res.apiSuccess({ cancelled, status: getPrefetchStatus() });
});

// Dump everything and reset to a fresh state. Destructive — requires the
// client to echo `confirmation: "reinitialize"` in the request body.
router.delete('/prefetch/cache', requireAdmin, (req: Request, res: Response) => {
  // Narrow the JSON body at the boundary instead of casting. Express types
  // `req.body` as `any`; we treat it as `unknown` and verify the shape.
  const body: unknown = req.body;
  let confirmation: unknown;
  if (body !== null && typeof body === 'object') {
    // `in` operator narrows `body` to an object with the property — no cast needed.
    confirmation = 'confirmation' in body ? body.confirmation : undefined;
  }
  if (confirmation !== 'reinitialize') {
    res.apiError(
      400,
      'CONFIRMATION_REQUIRED',
      'Send { "confirmation": "reinitialize" } to confirm cache wipe',
    );
    return;
  }
  wipeCatalogCache();
  res.apiSuccess({ wiped: true, stats: getCatalogCacheStats() });
});

// ─── Reverse geocode cache (disk-backed) ─────────────────────────────────
const geocodeCache = new Map<string, string | null>();
const GEOCODE_CACHE_FILE = path.join(SKY_CACHE_DIR, '_geocode_cache.json');

try {
  const raw: unknown = JSON.parse(fs.readFileSync(GEOCODE_CACHE_FILE, 'utf-8'));
  // isRecord (not a bare `typeof === 'object'`): narrowing to the plain
  // `object` type makes Object.entries return `[string, any][]`, which would
  // hand every `v` below an `any` and make the typeof checks decorative.
  // Narrowed to Record<string, unknown>, `v` is `unknown` and they're real.
  if (isRecord(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      if (v === null) geocodeCache.set(k, null);
      else if (typeof v === 'string') geocodeCache.set(k, v);
    }
  }
} catch { /* no cache yet */ }

function saveGeocodeCache() {
  const obj: Record<string, unknown> = {};
  for (const [k, v] of geocodeCache) obj[k] = v;
  fs.writeFile(GEOCODE_CACHE_FILE, JSON.stringify(obj), () => {});
}

async function reverseGeocode(lat: number, lon: number): Promise<string | null> {
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  const cachedName = geocodeCache.get(key);
  if (cachedName !== undefined) return cachedName;
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}&zoom=10`;
    const resp = await fetch(url, {
      signal: AbortSignal.timeout(5000),
      headers: { 'User-Agent': 'Nebulis/1.0 (astronomy observation app)' },
    });
    if (!resp.ok) { geocodeCache.set(key, null); saveGeocodeCache(); return null; }
    const data: unknown = await resp.json();
    // Narrow the Nominatim response at the boundary — we only need data.address.
    const addr: Record<string, string> = {};
    if (isRecord(data) && 'address' in data) {
      const rawAddr: unknown = data.address;
      // isRecord again, for the same reason as the cache load above: `object`
      // would give Object.entries an `any` value type and silently defeat the
      // `typeof v === 'string'` filter guarding this Nominatim response.
      if (isRecord(rawAddr)) {
        for (const [k, v] of Object.entries(rawAddr)) {
          if (typeof v === 'string') addr[k] = v;
        }
      }
    }
    const city = addr.city || addr.town || addr.village || addr.county || null;
    // ISO3166-2-lvl4 gives e.g. "US-TN" — parse to get the abbreviation "TN"
    const isoRegion = addr['ISO3166-2-lvl4'];
    const stateAbbr = isoRegion ? isoRegion.split('-').pop() ?? null : null;
    const state = stateAbbr || addr.state || null;
    const location = city && state ? `${city}, ${state}` : city || state || null;
    geocodeCache.set(key, location);
    saveGeocodeCache();
    // `location`, not `city`: the cache-hit path above returns what was stored,
    // so returning the bare city here made the first view of a location show
    // "Destin" and every later view show "Destin, FL".
    return location;
  } catch {
    return null; // Don't cache network errors
  }
}

router.get('/geocode/reverse', async (req: Request, res: Response) => {
  const lat = parseFloat(String(req.query.lat));
  const lon = parseFloat(String(req.query.lon));
  if (isNaN(lat) || isNaN(lon)) {
    res.apiError(400, 'INVALID_PARAMS', 'lat and lon are required');
    return;
  }
  const [city, timezone] = await Promise.all([
    reverseGeocode(lat, lon),
    lookupTimeZoneForCoordinates(lat, lon),
  ]);
  res.apiSuccess({ city, timezone });
});

// ─── Forward geocode (city / place search) ───────────────────────────────
// Open-Meteo geocoding: free, no API key, CORS-friendly, and already the
// source of the weather forecast. Returns lat/lon plus the IANA timezone, so
// selecting a place can also set the planner/forecast timezone correctly.
interface ForwardGeocodeResult {
  name: string;
  label: string;
  latitude: number;
  longitude: number;
  timezone: string | null;
  country: string | null;
  admin1: string | null;
}

// In-memory only (search queries are varied and transient — no disk cache like
// the coordinate-keyed reverse lookup). Bounded so a long typing session can't
// grow it without limit.
const geocodeSearchCache = new Map<string, ForwardGeocodeResult[]>();
const GEOCODE_SEARCH_CACHE_MAX = 200;

async function forwardGeocode(query: string): Promise<ForwardGeocodeResult[] | null> {
  const q = query.trim();
  if (q.length < 2) return [];
  const key = q.toLowerCase();
  const cached = geocodeSearchCache.get(key);
  if (cached) return cached;
  try {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8&language=en&format=json`;
    const resp = await fetch(url, {
      signal: AbortSignal.timeout(8000),
      headers: { 'User-Agent': 'Nebulis/1.0 (astronomy observation app)' },
    });
    if (!resp.ok) return null;
    const data: unknown = await resp.json();
    const rawResults: unknown[] =
      data !== null && typeof data === 'object' && 'results' in data && Array.isArray(data.results)
        ? data.results
        : [];
    const results: ForwardGeocodeResult[] = [];
    for (const rec of rawResults) {
      if (!isRecord(rec)) continue;
      const name = typeof rec.name === 'string' ? rec.name : null;
      const latitude = typeof rec.latitude === 'number' ? rec.latitude : null;
      const longitude = typeof rec.longitude === 'number' ? rec.longitude : null;
      if (!name || latitude === null || longitude === null) continue;
      const admin1 = typeof rec.admin1 === 'string' ? rec.admin1 : null;
      const country = typeof rec.country === 'string' ? rec.country : null;
      const timezone = typeof rec.timezone === 'string' ? rec.timezone : null;
      const label = [name, admin1, country].filter(Boolean).join(', ');
      results.push({ name, label, latitude, longitude, timezone, country, admin1 });
    }
    if (geocodeSearchCache.size >= GEOCODE_SEARCH_CACHE_MAX) {
      const firstKey = geocodeSearchCache.keys().next().value;
      if (firstKey !== undefined) geocodeSearchCache.delete(firstKey);
    }
    geocodeSearchCache.set(key, results);
    return results;
  } catch {
    return null; // could not search, which is not the same as no such place
  }
}

router.get('/geocode/search', async (req: Request, res: Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  if (q.trim().length < 2) {
    res.apiSuccess([]);
    return;
  }
  const results = await forwardGeocode(q);
  if (results === null) res.apiError(502, 'GEOCODE_UNAVAILABLE', 'The place search could not be reached');
  else res.apiSuccess(results);
});

// Get specific catalog entry by ID (must be after /:id/image and /:id/info)
// Falls back to libraryObjects for IDs not in the static catalog (e.g. Caldwell C-numbers).
router.get('/:id', (req: Request, res: Response) => {
  const id = String(req.params.id);

  // Wikipedia extract from pre-downloaded catalog pack (or live prefetch result).
  // This is the authoritative description source — richer than the static catalog's
  // one-liners and covers Sharpless objects whose static description is always ''.
  const cached = getCatalogCacheEntry(id);
  const wikiExtract = cached?.status === 'ok' ? cached.extract : '';
  const wikiUrl = cached?.status === 'ok' ? cached.wikiUrl : null;
  const curated = getCuratedDescription(id);

  // User override wins over every auto-populated field.
  const override = getOverride(id);

  const entry = getCatalogEntry(id);
  if (entry) {
    res.apiSuccess({
      ...entry,
      // The hand-written layer and the OpenNGC rows do not carry it, so it is read off the catalog record.
      minorAxisArcmin: getDsoById(id)?.minorAxisArcmin ?? null,
      description: override?.description ?? (curated?.extract || wikiExtract || entry.description || ''),
      wikiUrl: curated?.wikiUrl || wikiUrl || undefined,
      alsoKnownAs: getAlsoKnownAs(id),
    });
    return;
  }

  // Library fallback — any object the user has imported (Caldwell objects, custom objects)
  const libObj = getObjectCatalogFallback(id);

  if (libObj) {
    // Parse sizeArcmin display string ("13.5' x 5.2'" or "13.5'") to a number
    const majorAxisArcmin = libObj.sizeArcmin
      ? parseFloat(libObj.sizeArcmin) || null
      : null;
    res.apiSuccess({
      id: libObj.objectId,
      name: libObj.objectName || libObj.objectId,
      type: libObj.objectType || 'Unknown',
      constellation: libObj.constellation || '',
      magnitude: libObj.magnitude ?? undefined,
      description: override?.description ?? (curated?.extract || wikiExtract || libObj.description || ''),
      alsoKnownAs: getAlsoKnownAs(id),
      ra: libObj.ra ?? undefined,
      dec: libObj.dec ?? undefined,
      distanceLy: libObj.distanceLy ?? undefined,
      majorAxisArcmin,
      wikiUrl: curated?.wikiUrl || wikiUrl || undefined,
    });
    return;
  }

  res.apiError(404, 'NOT_FOUND', `Catalog entry "${id}" not found`);
});

export { router as catalogRouter };
