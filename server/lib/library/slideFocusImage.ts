/**
 * Where the bright thing is in a picture that cannot be placed on the sky: the Sun, Moon and planets, unsolved
 * pictures and objects the catalog does not have. Stars are removed first, so a faint nebula beats a bright star.
 */
import sharp from '../sharp-optional.js';
import { assertSafeRaster } from '../imageSniff.js';
import { runRender } from '../renderQueue.js';

export interface BrightArea {
  /** 0..1 from the top left of the picture as displayed. */
  x: number;
  y: number;
  /** The area's long side over the picture's width. */
  size: number;
}

const ANALYZE_PX = 256;
/** Low enough for a planet or a small planetary nebula. */
const MIN_AREA = 0.0015;
/** More than this is not a subject on a background: scenery, or a sky that never got dark. */
const MAX_AREA = 0.6;
const MIN_RISE = 8;
/** Half the area has to stand this far above the sky, or zooming in on it shows a black patch. */
const MIN_TYPICAL_RISE = 18;
const NOISE_SIGMAS = 4;

const median = (values: Uint8Array): number => values.slice().sort()[values.length >> 1] ?? 0;

/** The largest 4-connected group of pixels above `threshold`, as pixel indexes. */
function largestArea(pixels: Uint8Array, width: number, threshold: number): number[] {
  const seen = new Uint8Array(pixels.length);
  let best: number[] = [];
  for (let start = 0; start < pixels.length; start++) {
    if (seen[start] || pixels[start]! <= threshold) continue;
    seen[start] = 1;
    const group = [start];
    for (let i = 0; i < group.length; i++) {
      const p = group[i]!;
      const x = p % width;
      for (const n of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) {
        if (n < 0 || n >= pixels.length || seen[n] || pixels[n]! <= threshold) continue;
        seen[n] = 1;
        group.push(n);
      }
    }
    if (group.length > best.length) best = group;
  }
  return best;
}

async function analyze(abs: string): Promise<BrightArea | null> {
  await assertSafeRaster(abs);
  const { data, info } = await sharp(abs)
    .rotate()
    .resize(ANALYZE_PX, ANALYZE_PX, { fit: 'inside', withoutEnlargement: true })
    .grayscale()
    .median(5)
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const pixels = new Uint8Array(width * height);
  for (let i = 0; i < pixels.length; i++) pixels[i] = data[i * channels]!;

  const background = median(pixels);
  const deviation = median(pixels.map(v => Math.abs(v - background)));
  const area = largestArea(pixels, width, background + Math.max(NOISE_SIGMAS * 1.4826 * deviation, MIN_RISE));
  if (area.length < MIN_AREA * pixels.length || area.length > MAX_AREA * pixels.length) return null;
  if (median(Uint8Array.from(area, p => pixels[p]!)) - background < MIN_TYPICAL_RISE) return null;

  let sumX = 0, sumY = 0, weight = 0, minX = width, maxX = 0, minY = height, maxY = 0;
  for (const p of area) {
    const x = p % width;
    const y = Math.floor(p / width);
    const w = pixels[p]! - background;
    sumX += (x + 0.5) * w;
    sumY += (y + 0.5) * w;
    weight += w;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  return {
    x: sumX / weight / width,
    y: sumY / weight / height,
    size: Math.max(maxX - minX + 1, maxY - minY + 1) / width,
  };
}

export function brightAreaFocus(abs: string): Promise<BrightArea | null> {
  return runRender(() => analyze(abs));
}
