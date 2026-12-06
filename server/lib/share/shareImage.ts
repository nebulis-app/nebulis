/**
 * The picture a share page shows, always a fresh JPEG re-encode of the processed image.
 *
 * Re-encoding with sharp drops every metadata block (EXIF, XMP, ICC beyond sRGB, GPS), so a TIFF or JPEG that carried
 * the site's position or the original file name in its tags never reaches a visitor; the original bytes are never
 * served. Renders are cached on disk by image, size and the file's modification time.
 */
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { DATA_DIR } from '../paths.js';
import { getProcessedImageFile } from '../library/processed.js';

/** What the page can ask for: the shown picture, and a 1200 px wide card for link previews (Open Graph). */
export type ShareRender = 'screen' | 'full' | 'card' | 'thumb';

/** `thumb`: a gallery tile. */
const LONG_EDGE: Record<ShareRender, number | null> = { screen: 2048, full: null, card: 1200, thumb: 720 };
/** A full-size share still stops somewhere: a 60 MP stack re-encoded whole is a 30 MB JPEG nobody needs. */
const FULL_CAP = 8192;

/** Formats sharp decodes. FITS and XISF have no renderer here, so such an image cannot be shared yet. */
const RENDERABLE = new Set(['image/jpeg', 'image/png', 'image/tiff', 'image/webp', 'image/avif']);

export function isShareableMime(mimeType: string): boolean {
  return RENDERABLE.has(mimeType.toLowerCase());
}

const cacheDir = () => path.join(DATA_DIR, 'cache', 'shares');

/** The JPEG for one processed image at one size, with its pixel size. Null when the image is gone or not renderable. */
export async function renderShareImage(processedImageId: string, kind: ShareRender): Promise<{ file: string; width: number; height: number } | null> {
  const src = getProcessedImageFile(processedImageId);
  if (!src || !isShareableMime(src.mimeType)) return null;
  let mtimeMs: number;
  try { mtimeMs = Math.round(fs.statSync(src.abs).mtimeMs); } catch { return null; }
  const out = path.join(cacheDir(), `${processedImageId.replace(/[^A-Za-z0-9_-]/g, '')}-${kind}-${mtimeMs}.jpg`);
  const meta = `${out}.json`;
  if (fs.existsSync(out) && fs.existsSync(meta)) {
    try {
      const m = JSON.parse(fs.readFileSync(meta, 'utf8')) as { width: number; height: number };
      return { file: out, width: m.width, height: m.height };
    } catch { /* rebuild below */ }
  }
  fs.mkdirSync(cacheDir(), { recursive: true });
  const edge = LONG_EDGE[kind] ?? FULL_CAP;
  const tmp = `${out}.${process.pid}.tmp`;
  const info = await sharp(src.abs, { limitInputPixels: false })
    .rotate()
    .toColorspace('srgb')
    .resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: kind === 'card' || kind === 'thumb' ? 82 : 90, mozjpeg: true })
    .toFile(tmp);
  fs.renameSync(tmp, out);
  fs.writeFileSync(meta, JSON.stringify({ width: info.width, height: info.height }));
  return { file: out, width: info.width, height: info.height };
}
