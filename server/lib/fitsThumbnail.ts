import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import sharp from './sharp-optional.js';
import { renderFits } from './fitsRender.js';
import { VIEWER_TARGET_BG } from './mtfStretch.js';
import { renderOffThread } from './stacking/renderOffThread.js';

// Bumped when the rendering pipeline changes so stale thumbnails regenerate.
// v2: color (RGB cubes + debayered CFA mosaics) with MTF autostretch.
// v3: autostretch statistics are computed from a blurred copy of each channel
//     (smoothForStats) instead of the raw superpixel-debayered plane. The raw
//     R/B channels keep one un-averaged CFA sample per 2x2 block, which
//     inflated the MAD estimate enough to collapse the shadow-clip point to 0
//     and leave Bayer-mosaic thumbnails looking washed out next to the
//     full-resolution viewer's bilinear-smoothed stats.
// v4: large frames are rendered by averaging blocks of source pixels as the
//     file streams past (fitsReducedRender.ts) instead of decoding every plane
//     at full size and sampling pixels back out. About 1 s to ~0.1 s for a
//     50 MB frame, and the picture is block-averaged rather than point-sampled,
//     so faint stars are no longer dropped between sample points. Frames not
//     much larger than the thumbnail still take the full-resolution path.
// v5: a render now records the frame it was made from and is redrawn when that
//     frame changes (see fitsThumbnailIsStale). The bump also retires every v4
//     render once, so an install that already holds a picture of a frame it
//     replaced picks up the fix by opening the page, without anyone deleting a
//     folder by hand.
//
// The tiers share the same pipeline:
//   - 'thumb'   256px, for grid/list previews (generated eagerly on import).
//   - 'preview' 1024px, for a full-screen preview that still avoids shipping
//     the multi-MB FITS to a phone. Generated lazily on first request.
//   - 'viewer'  the preview at the FITS viewer's darker sky, so it matches the frame that replaces it.
//   - 'print'   up to 4096px, for a page of a printed book. Generated when a book first prints the picture.
export type FitsThumbnailTier = 'thumb' | 'preview' | 'viewer' | 'print';

// Exposed so route handlers can put it in the URL's query string. The
// `/fits-thumbnail` route is served with a long-lived `Cache-Control`, so a
// pipeline change that doesn't also change the *request URL* never reaches a
// client that already has the old image cached — it'll keep serving the
// stale render indefinitely regardless of what regenerates on disk.
export const FITS_THUMBNAIL_PIPELINE_VERSION = 'v6';

/** Bytes. A smaller file is drawn sooner than a worker starts. */
const WORTH_A_WORKER = 8 * 1024 * 1024;

/** The longest side of a picture rendered for print: about 350 dpi over the height of a Letter page. */
export const PRINT_RENDER_PX = 4096;

const TIERS: Record<FitsThumbnailTier, { size: number; suffix: string; targetBg?: number }> = {
  thumb: { size: 256, suffix: `.${FITS_THUMBNAIL_PIPELINE_VERSION}.jpg` },
  preview: { size: 1024, suffix: `.preview.${FITS_THUMBNAIL_PIPELINE_VERSION}.jpg` },
  viewer: { size: 1024, suffix: `.viewer.${FITS_THUMBNAIL_PIPELINE_VERSION}.jpg`, targetBg: VIEWER_TARGET_BG },
  print: { size: PRINT_RENDER_PX, suffix: `.print.${FITS_THUMBNAIL_PIPELINE_VERSION}.jpg` },
};

/** Thumbnail path for a FITS file (in the `.thumbs/` dir next to it). */
export function fitsThumbnailPath(fitsPath: string, tier: FitsThumbnailTier = 'thumb'): string {
  return path.join(path.dirname(fitsPath), '.thumbs', path.basename(fitsPath) + TIERS[tier].suffix);
}

/** Thumbnail filename relative to the object folder, for URL building. */
export function fitsThumbnailRelName(fileName: string, tier: FitsThumbnailTier = 'thumb'): string {
  return fileName + TIERS[tier].suffix;
}

/**
 * Remove the thumbnails of a FITS file that an older pipeline version left in its `.thumbs/` folder. A version
 * bump changes the file name, so the old renders are never read again and would otherwise stay forever. Only this
 * file's own `.v<N>.jpg` / `.preview.v<N>.jpg` / `.viewer.v<N>.jpg` / `.print.v<N>.jpg` renders of another version are touched. Best-effort: a thumbnail
 * that cannot be removed is a few kilobytes, never a reason to fail the render that just succeeded.
 */
export function purgeStaleFitsThumbnails(fitsPath: string): number {
  const dir = path.join(path.dirname(fitsPath), '.thumbs');
  const base = path.basename(fitsPath);
  let removed = 0;
  let entries: string[];
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return 0;
  }
  const prefix = `${base}.`;
  for (const name of entries) {
    if (!name.startsWith(prefix)) continue;
    const m = /^(?:(?:preview|viewer|print)\.)?v(\d+)\.jpg$/.exec(name.slice(prefix.length));
    if (!m || `v${m[1]}` === FITS_THUMBNAIL_PIPELINE_VERSION) continue;
    try {
      fs.unlinkSync(path.join(dir, name));
      try { fs.unlinkSync(path.join(dir, `${name}.json`)); } catch { /* no stamp */ }
      removed++;
    } catch { /* leave it */ }
  }
  return removed;
}

/**
 * What the source looked like when a render of it was made.
 *
 * A name and a length are not enough: two frames off the same sensor have both. Size, write time and
 * change time together are what tell a replaced file from the one that was rendered, including a copy
 * that arrived with an older timestamp than the file it replaced.
 */
interface RenderStamp {
  size: number;
  mtimeMs: number;
  ctimeMs: number;
}

/** Where a render's stamp lives: beside it in `.thumbs/`, so it is cleaned up with it. */
function renderStampPath(thumbPath: string): string {
  return `${thumbPath}.json`;
}

function stampOf(stat: fs.Stats): RenderStamp {
  return { size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs };
}

async function readRenderStamp(thumbPath: string): Promise<RenderStamp | null> {
  try {
    const raw = await fs.promises.readFile(renderStampPath(thumbPath), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null) {
      const { size, mtimeMs, ctimeMs } = parsed as Partial<RenderStamp>;
      if (typeof size === 'number' && typeof mtimeMs === 'number' && typeof ctimeMs === 'number') {
        return { size, mtimeMs, ctimeMs };
      }
    }
  } catch { /* no stamp, or one this version cannot read */ }
  return null;
}

async function writeRenderStamp(thumbPath: string, stat: fs.Stats): Promise<void> {
  // Best effort: a render without a stamp is redrawn once on its next request, which is cheap
  // insurance against failing a render that already succeeded.
  try {
    await fs.promises.writeFile(renderStampPath(thumbPath), JSON.stringify(stampOf(stat)));
  } catch { /* the next request redraws it */ }
}

/** True when there is a picture at `thumbPath`. An empty file is a render that failed to save, not a picture. */
export function hasFitsRender(thumbPath: string): boolean {
  try {
    return fs.statSync(thumbPath).size > 0;
  } catch {
    return false;
  }
}

/**
 * Encode a render beside its final name and move it into place, so a reader never sees half a picture and a full
 * disk or a crash never leaves a broken one under the name that is served. The temporary name is short and unrelated
 * to the frame's, so a long file name cannot push it past the filesystem's limit.
 */
async function saveRender(rgb: Buffer, width: number, height: number, thumbPath: string, quality: number): Promise<void> {
  const partial = path.join(path.dirname(thumbPath), `.${crypto.randomUUID()}.tmp`);
  try {
    await sharp(rgb, { raw: { width, height, channels: 3 } }).jpeg({ quality, ...(quality > 90 ? { chromaSubsampling: '4:4:4' } : {}) }).toFile(partial);
    await fs.promises.rename(partial, thumbPath);
  } catch (err) {
    await fs.promises.rm(partial, { force: true });
    throw err;
  }
}

/**
 * True when the cached render is missing, or was made from a different file than the one on disk now.
 *
 * The render's name is only `<basename>.<pipeline>.jpg`, with nothing in it that identifies the
 * pixels, and its existence used to be the whole cache test. A FITS rewritten under the same name (a
 * re-download after a dropped connection, a partial copy healed on the next import, a restored
 * backup) therefore kept its old picture forever: `generateFitsThumbnail` returned early on
 * `existsSync`, and the thumbnail route never even asked. A stamp of the source's size and
 * timestamps answers the same question the way `linkedThumbnailPath` does for a linked file's render,
 * without putting those values in this file's name.
 *
 * A missing source is not "stale": the route stats the source itself and reports the real read error,
 * and re-rendering a file that is gone could only fail.
 */
export async function fitsThumbnailIsStale(
  fitsPath: string,
  thumbPath: string = fitsThumbnailPath(fitsPath),
): Promise<boolean> {
  let source: fs.Stats;
  try {
    source = await fs.promises.stat(fitsPath);
  } catch {
    return false;
  }
  let thumb: fs.Stats;
  try {
    thumb = await fs.promises.stat(thumbPath);
  } catch {
    return true;
  }
  if (thumb.size === 0) return true;
  const recorded = await readRenderStamp(thumbPath);
  if (!recorded) {
    // A render from before stamps existed. Its mtime is right for every normal file; the next write
    // records the stamp, so this fallback is paid at most once per file.
    return thumb.mtimeMs < source.mtimeMs;
  }
  const current = stampOf(source);
  return recorded.size !== current.size
    || recorded.mtimeMs !== current.mtimeMs
    || recorded.ctimeMs !== current.ctimeMs;
}

/**
 * Generate a JPEG thumbnail for a FITS subframe, at the frame's own aspect within `size`, and save it to a
 * `.thumbs/` subdirectory next to the source file. No-ops while the existing
 * render is newer than the source. Throws on parse or write failure.
 *
 * Color handling mirrors src/lib/fits.ts: RGB cubes (NAXIS3=3) read all three
 * planes; Bayer mosaics (BAYERPAT) are debayered with a 2x2 superpixel pass;
 * everything is stretched with a per-channel MTF autostretch.
 */
export async function generateFitsThumbnail(
  fitsPath: string,
  tier: FitsThumbnailTier = 'thumb',
  /** Write here instead of beside the source. Set for a linked file, which Nebulis must never write next to. */
  thumbPathOverride?: string,
): Promise<void> {
  const thumbPath = thumbPathOverride ?? fitsThumbnailPath(fitsPath, tier);
  // An override name already carries the source's size and mtime (see
  // linkedDerivativeKey), so its presence is a hit. The managed name carries nothing, so it has to be
  // compared against the source.
  if (thumbPathOverride ? hasFitsRender(thumbPath) : !(await fitsThumbnailIsStale(fitsPath, thumbPath))) return;

  fs.mkdirSync(path.dirname(thumbPath), { recursive: true });

  // Stamp what we are about to read, not what is on disk when the encode finishes. A frame that is
  // downloaded again mid-render then compares unequal on the next request and redraws once, instead of
  // being recorded as already rendered while the picture still holds the old bytes.
  const sourceStat = await fs.promises.stat(fitsPath);

  const { size, targetBg } = TIERS[tier];

  // A file whose name says "stack" is looked at, so it is averaged in full; anything else is a raw sub-frame and
  // is read sparsely.
  const sparse = tier !== 'print' && !/stack/i.test(path.basename(fitsPath));
  // Reading every pixel of a large stack takes seconds, so a worker does it. The read itself is async: a synchronous read of a
  // 50 MB frame (or any frame on a network or USB volume) held the event loop, and with it every other request.
  const { rgb, width, height } = (!sparse && sourceStat.size >= WORTH_A_WORKER ? await renderOffThread(fitsPath, size, targetBg) : null)
    ?? renderFits(await fs.promises.readFile(fitsPath), size, sparse, targetBg);

  await saveRender(rgb, width, height, thumbPath, tier === 'print' ? 94 : 85);
  await writeRenderStamp(thumbPath, sourceStat);
  if (!thumbPathOverride) purgeStaleFitsThumbnails(fitsPath);
}
