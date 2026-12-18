/**
 * Where the pictured object sits, for the slideshow's Zoom out style. A plate solve plus the catalog position is
 * exact; without one, the bright area of the picture is used. Null when neither is confident.
 */
import { pictureStamp, solvedFrame, type SolvedFrame } from '../annotate/annotateService.js';
import { pixelScaleArcsec, skyToPixel } from '../annotate/wcs.js';
import { getAnnotationEntry } from '../annotate/ringCentres.js';
import { isUnsolvableObject } from '../annotate/unsolvable.js';
import { brightAreaFocus } from './slideFocusImage.js';

export interface SlideFocus {
  /** 0..1 from the top left of the picture as the thumbnail route serves it. */
  x: number;
  y: number;
  /** The object's long axis over the picture's width, null when the catalog has none. */
  size: number | null;
  source: 'solve' | 'image';
}

function focusFromSolve({ wcs, objectId, width, height, orientation }: SolvedFrame): SlideFocus | null {
  // A solve is on the stored pixels; a camera-rotated file is shown turned, so its solve does not line up.
  if (!wcs || !objectId || orientation > 1 || isUnsolvableObject(objectId)) return null;
  const entry = getAnnotationEntry(objectId) ?? getAnnotationEntry(objectId.replace(/_mosaic$/i, ''));
  if (!entry) return null;
  // The catalog's right ascension is in hours.
  const point = skyToPixel(wcs, entry.ra * 15, entry.dec);
  if (!point || point.x < 0 || point.y < 0 || point.x > width || point.y > height) return null;
  const size = entry.majorAxisArcmin
    ? (entry.majorAxisArcmin * 60) / pixelScaleArcsec(wcs) / width
    : null;
  return { x: point.x / width, y: point.y / height, size, source: 'solve' };
}

async function workOut(relPath: string): Promise<SlideFocus | null> {
  const frame = await solvedFrame(relPath);
  const solved = focusFromSolve(frame);
  if (solved) return solved;
  const area = await brightAreaFocus(frame.abs);
  return area ? { ...area, source: 'image' } : null;
}

const CACHE_MAX = 2000;
const cache = new Map<string, Promise<SlideFocus | null>>();

/** Cached while the picture and its solve are unchanged, so a slideshow going round does not redo the work. */
export async function findSlideFocus(relPath: string): Promise<SlideFocus | null> {
  // Throws for a path or type that must not be read, so nothing unchecked goes further.
  const key = await pictureStamp(relPath);
  const known = cache.get(key);
  if (known) return known;
  const work = workOut(relPath);
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, work);
  // A failure (a share that dropped, say) is tried again next time.
  work.catch(() => cache.delete(key));
  return work;
}
