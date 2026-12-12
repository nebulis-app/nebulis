import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import sharp from './sharp-optional.js';
import { computeAutoStretch, applyStretch } from './mtfStretch.js';
import { renderReducedFits } from './fitsReducedRender.js';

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
// Two size tiers share the same pipeline:
//   - 'thumb'   256px, for grid/list previews (generated eagerly on import).
//   - 'preview' 1024px, for a full-screen preview that still avoids shipping
//     the multi-MB FITS to a phone. Generated lazily on first request.
export type FitsThumbnailTier = 'thumb' | 'preview';

// Exposed so route handlers can put it in the URL's query string. The
// `/fits-thumbnail` route is served with a long-lived `Cache-Control`, so a
// pipeline change that doesn't also change the *request URL* never reaches a
// client that already has the old image cached — it'll keep serving the
// stale render indefinitely regardless of what regenerates on disk.
export const FITS_THUMBNAIL_PIPELINE_VERSION = 'v6';

const TIERS: Record<FitsThumbnailTier, { size: number; suffix: string }> = {
  thumb: { size: 256, suffix: `.${FITS_THUMBNAIL_PIPELINE_VERSION}.jpg` },
  preview: { size: 1024, suffix: `.preview.${FITS_THUMBNAIL_PIPELINE_VERSION}.jpg` },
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
 * file's own `.v<N>.jpg` / `.preview.v<N>.jpg` renders of another version are touched. Best-effort: a thumbnail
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
    const m = /^(?:preview\.)?v(\d+)\.jpg$/.exec(name.slice(prefix.length));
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
async function saveRender(rgb: Buffer, width: number, height: number, thumbPath: string): Promise<void> {
  const partial = path.join(path.dirname(thumbPath), `.${crypto.randomUUID()}.tmp`);
  try {
    await sharp(rgb, { raw: { width, height, channels: 3 } }).jpeg({ quality: 85 }).toFile(partial);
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

  // Async: a synchronous read of a 50 MB frame (or any frame on a network or USB volume) held the event loop, and with
  // it every other request, for the whole read.
  const nodeBuffer = await fs.promises.readFile(fitsPath);
  const size = TIERS[tier].size;

  // Large frames: average blocks while the file streams past, never holding the picture at full size.
  // A file whose name says "stack" is looked at, so it is averaged in full; anything else is a raw sub-frame and
  // is read sparsely.
  const reduced = renderReducedFits(nodeBuffer, size, !/stack/i.test(path.basename(fitsPath)));
  if (reduced) {
    await saveRender(reduced.rgb, reduced.width, reduced.height, thumbPath);
    await writeRenderStamp(thumbPath, sourceStat);
    if (!thumbPathOverride) purgeStaleFitsThumbnails(fitsPath);
    return;
  }

  // A Buffer from readFile of a file this size owns its whole ArrayBuffer, so hand that over instead of copying the
  // frame a second time. A pooled (small) Buffer shares its ArrayBuffer with others and has to be sliced out.
  const owned = nodeBuffer.buffer;
  const ab: ArrayBuffer = owned instanceof ArrayBuffer && nodeBuffer.byteOffset === 0 && nodeBuffer.byteLength === owned.byteLength
    ? owned
    : new Uint8Array(nodeBuffer).buffer;

  const parsed = parseFitsPixels(ab);
  if (parsed.width === 0 || parsed.height === 0 || parsed.imageData.length === 0) {
    throw new Error('FITS file has zero dimensions or no pixel data');
  }

  const { rgb, width, height } = renderToRgbBuffer(parsed, size);

  await saveRender(rgb, width, height, thumbPath);
  await writeRenderStamp(thumbPath, sourceStat);
  if (!thumbPathOverride) purgeStaleFitsThumbnails(fitsPath);
}

// ─── FITS pixel parser (mirrors src/lib/fits.ts — browser DataView works in Node too) ───

interface RgbPlanes {
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
  width: number;
  height: number;
}

interface FitsPixels {
  imageData: Float32Array;
  width: number;
  height: number;
  /** Present when the file is an RGB cube (NAXIS3=3). */
  rgb: RgbPlanes | null;
  /** Bayer pattern when the file is an un-debayered CFA mosaic. */
  bayerPattern: string | null;
  rowOrder: string;
}

const BAYER_PATTERNS = new Set(['RGGB', 'BGGR', 'GRBG', 'GBRG']);

function parseFitsPixels(buffer: ArrayBuffer): FitsPixels {
  const view = new DataView(buffer);
  let offset = 0;
  let bitpix = 16, width = 0, height = 0, naxis3 = 1, bzero = 0, bscale = 1;
  // No ROWORDER keyword means top-down for smart-telescope files (their own
  // JPG renders confirm it), despite the FITS standard saying bottom-up.
  let bayerRaw = '', rowOrder = '';
  let headerDone = false;

  while (!headerDone) {
    for (let i = 0; i < 36 && !headerDone; i++) {
      const card = new TextDecoder('ascii').decode(new Uint8Array(buffer, offset, 80));
      offset += 80;
      const key = card.substring(0, 8).trim();
      if (key === 'END') { headerDone = true; break; }
      if (card[8] === '=' && key) {
        let val = card.substring(10, 80).trim();
        const sl = val.indexOf('/');
        if (sl > 0 && !val.startsWith("'")) val = val.substring(0, sl).trim();
        if (val.startsWith("'")) {
          const str = val.replace(/^'|'.*$/g, '').trim();
          if      (key === 'BAYERPAT') bayerRaw = str.toUpperCase();
          else if (key === 'ROWORDER') rowOrder = str.toUpperCase();
          continue;
        }
        const num = parseFloat(val);
        if (!isNaN(num)) {
          if      (key === 'BITPIX') bitpix = num;
          else if (key === 'NAXIS1') width  = num;
          else if (key === 'NAXIS2') height = num;
          else if (key === 'NAXIS3') naxis3 = num;
          else if (key === 'BZERO')  bzero  = num;
          else if (key === 'BSCALE') bscale = num;
        }
      }
    }
    if (!headerDone) continue;
    const rem = offset % 2880;
    if (rem !== 0) offset += 2880 - rem;
  }

  // Sanity-check the header BEFORE allocating anything. `count` comes straight
  // from two header cards, so a truncated download or a header that simply lies
  // about NAXIS1/NAXIS2 used to allocate `count` floats (a 30000x30000 claim is
  // a 3.6 GB Float32Array) and then fill the missing tail with zeros via the
  // `break` in readPlane, producing a plausible-looking half-black thumbnail
  // instead of an error.
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error(`Invalid FITS: no usable image dimensions (NAXIS1=${width}, NAXIS2=${height})`);
  }
  const count = width * height;
  const bpp   = Math.abs(bitpix) / 8;
  if (!Number.isFinite(bpp) || bpp <= 0) {
    throw new Error(`Invalid FITS: unsupported BITPIX ${bitpix}`);
  }
  // Only the planes this parser actually decodes have to be present.
  const planesToRead = naxis3 === 3 ? 3 : 1;
  const requiredBytes = count * bpp * planesToRead;
  const availableBytes = buffer.byteLength - offset;
  if (requiredBytes > availableBytes) {
    throw new Error(`Invalid FITS: pixel data truncated (${availableBytes} of ${requiredBytes} bytes)`);
  }

  const readPlane = (planeIndex: number): Float32Array => {
    const plane = new Float32Array(count);
    const planeOffset = offset + planeIndex * count * bpp;
    for (let i = 0; i < count; i++) {
      const pos = planeOffset + i * bpp;
      if (pos + bpp > buffer.byteLength) break;
      let raw: number;
      switch (bitpix) {
        case   8: raw = view.getUint8(pos); break;
        case  16: raw = view.getInt16(pos, false); break;
        case  32: raw = view.getInt32(pos, false); break;
        case -32: raw = view.getFloat32(pos, false); break;
        case -64: raw = view.getFloat64(pos, false); break;
        default:  raw = view.getInt16(pos, false);
      }
      plane[i] = raw * bscale + bzero;
    }
    return plane;
  };

  const imageData = readPlane(0);
  let rgb: RgbPlanes | null = null;
  if (naxis3 === 3) {
    rgb = { r: imageData, g: readPlane(1), b: readPlane(2), width, height };
  }
  const bayerPattern = rgb === null && BAYER_PATTERNS.has(bayerRaw) ? bayerRaw : null;

  return { imageData, width, height, rgb, bayerPattern, rowOrder };
}

// ─── Superpixel debayer (mirrors src/lib/fits.ts) ─────────────────────────────

// BAYERPAT applies directly in storage order — verified empirically against
// Dwarf 3 frames (the row-phase-flipped alternative produces a magenta
// checkerboard). See src/lib/fits.ts for the full notes.
function debayerSuperpixel(mosaic: Float32Array, width: number, height: number, pattern: string): RgbPlanes {
  const pat = pattern;
  const w2 = Math.floor(width / 2);
  const h2 = Math.floor(height / 2);
  const r = new Float32Array(w2 * h2);
  const g = new Float32Array(w2 * h2);
  const b = new Float32Array(w2 * h2);

  const rOff = pat.indexOf('R');
  const bOff = pat.indexOf('B');
  const g1 = pat.indexOf('G');
  const g2 = pat.lastIndexOf('G');

  const blockVal = (bx: number, by: number, cell: number): number => {
    const y = by * 2 + (cell >> 1);
    const x = bx * 2 + (cell & 1);
    return mosaic[y * width + x];
  };

  for (let by = 0; by < h2; by++) {
    for (let bx = 0; bx < w2; bx++) {
      const idx = by * w2 + bx;
      r[idx] = blockVal(bx, by, rOff);
      b[idx] = blockVal(bx, by, bOff);
      g[idx] = (blockVal(bx, by, g1) + blockVal(bx, by, g2)) / 2;
    }
  }

  return { r, g, b, width: w2, height: h2 };
}

// ─── Render to an RGB Buffer at the frame's own aspect ───────────────────────

/**
 * 3x3 box blur, edge-clamped. Used only to derive autostretch statistics, never
 * to render pixels.
 *
 * The superpixel debayer above keeps exactly one raw, un-averaged CFA sample
 * per 2x2 block for the R and B channels (only G gets a 2-tap average). That
 * raw noise inflates the MAD estimate in computeAutoStretch enough that the
 * shadow-clip point collapses to 0 — the background noise floor never gets
 * crushed to black, and the thumbnail reads as flat and washed out. The
 * full-resolution viewer (src/lib/fits.ts) doesn't hit this: its bilinear
 * debayer interpolates every pixel from 2-4 neighbors, which is inherently
 * smoother. Blurring a copy purely for statistics — while still stretching
 * the original, unsmoothed plane per-pixel — gives the thumbnail the same
 * stable black point without softening the rendered image.
 */
function smoothForStats(plane: Float32Array, width: number, height: number): Float32Array {
  const out = new Float32Array(plane.length);
  const at = (x: number, y: number): number => {
    const cx = x < 0 ? 0 : x >= width ? width - 1 : x;
    const cy = y < 0 ? 0 : y >= height ? height - 1 : y;
    return plane[cy * width + cx];
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) sum += at(x + dx, y + dy);
      }
      out[y * width + x] = sum / 9;
    }
  }
  return out;
}

function renderToRgbBuffer(parsed: FitsPixels, size: number): { rgb: Buffer; width: number; height: number } {
  // Pick the color source: cube planes, debayered mosaic, or mono.
  const planes = parsed.rgb
    ?? (parsed.bayerPattern
      ? debayerSuperpixel(parsed.imageData, parsed.width, parsed.height, parsed.bayerPattern)
      : null);

  // Smart telescopes store rows top-down (matching their own JPG renders);
  // flip only on an explicit FITS-standard BOTTOM-UP keyword.
  const flip = parsed.rowOrder === 'BOTTOM-UP';

  const srcW = planes ? planes.width : parsed.width;
  const srcH = planes ? planes.height : parsed.height;

  // Scale to fit within `size` on the long side, at the frame's own aspect. Earlier versions letterboxed into a
  // black square (v5 and before), which every grid then showed as black bars beside a portrait Seestar stack;
  // the picture is now the whole file and the tile decides how to crop it.
  const scale = Math.min(size / srcW, size / srcH);
  const dstW  = Math.max(1, Math.round(srcW * scale));
  const dstH  = Math.max(1, Math.round(srcH * scale));

  const rgb = Buffer.alloc(dstW * dstH * 3, 0);

  if (planes) {
    const pr = computeAutoStretch(smoothForStats(planes.r, planes.width, planes.height));
    const pg = computeAutoStretch(smoothForStats(planes.g, planes.width, planes.height));
    const pb = computeAutoStretch(smoothForStats(planes.b, planes.width, planes.height));
    for (let y = 0; y < dstH; y++) {
      const srcY = Math.min(srcH - 1, Math.floor(y / scale));
      const rowBase = (flip ? srcH - 1 - srcY : srcY) * srcW;
      for (let x = 0; x < dstW; x++) {
        const srcIdx = rowBase + Math.min(srcW - 1, Math.floor(x / scale));
        const dstIdx = (y * dstW + x) * 3;
        rgb[dstIdx]     = Math.round(applyStretch(planes.r[srcIdx], pr) * 255);
        rgb[dstIdx + 1] = Math.round(applyStretch(planes.g[srcIdx], pg) * 255);
        rgb[dstIdx + 2] = Math.round(applyStretch(planes.b[srcIdx], pb) * 255);
      }
    }
  } else {
    const p = computeAutoStretch(smoothForStats(parsed.imageData, parsed.width, parsed.height));
    for (let y = 0; y < dstH; y++) {
      const srcY = Math.min(srcH - 1, Math.floor(y / scale));
      const rowBase = (flip ? srcH - 1 - srcY : srcY) * srcW;
      for (let x = 0; x < dstW; x++) {
        const srcIdx = rowBase + Math.min(srcW - 1, Math.floor(x / scale));
        const byte = Math.round(applyStretch(parsed.imageData[srcIdx], p) * 255);
        const dstIdx = (y * dstW + x) * 3;
        rgb[dstIdx] = rgb[dstIdx + 1] = rgb[dstIdx + 2] = byte;
      }
    }
  }

  return { rgb, width: dstW, height: dstH };
}
