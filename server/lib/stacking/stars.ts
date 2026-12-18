/**
 * Finds stars well enough to align frames, ported from `StarFinder.swift` in the Apple repo's NebulisStacking package.
 *
 * It works on a 2 x 2 binned copy: every 2 x 2 cell of a Bayer mosaic holds one red, two green and one blue sample, so the
 * sum is brightness whatever the pattern and no debayer is needed. The frame analyzer (frameAnalysis/measure.ts) grades
 * frames and does not keep star places, which is why this is separate.
 */
import type { PixelSource } from './types.js';
import { medianOf } from './numeric.js';

/** Pixel coordinates in the full-size frame; the center of the top-left pixel is (0, 0). */
export interface Star { x: number; y: number; flux: number }
export interface StarField {
  /** Brightest first. */
  stars: Star[];
  /** Typical sky level of the binned picture (a sum of four pixels). */
  background: number;
}

const TILE = 16;
const SIGMAS = 5;
const MAX_CANDIDATES = 600;

export function findStars(frame: PixelSource, maxStars = 150): StarField {
  const { width: w, height: h } = frame.info;
  const bw = w >> 1, bh = h >> 1;
  if (bw < 16 || bh < 16) return { stars: [], background: 0 };

  const binned = new Float32Array(bw * bh);
  // A few rows at a time: enough to read in sensible pieces, little enough to stay small.
  const STRIP = 64;
  const rows = new Float32Array(w * STRIP);
  for (let top = 0; top < bh * 2; top += STRIP) {
    const height = Math.min(STRIP, bh * 2 - top);
    frame.read({ x: 0, y: top, width: w, height }, rows);
    for (let r = 0; r < height; r += 2) {
      const out = ((top + r) >> 1) * bw, a = r * w, b = a + w;
      for (let x = 0; x < bw; x++) binned[out + x] = rows[a + 2 * x] + rows[a + 2 * x + 1] + rows[b + 2 * x] + rows[b + 2 * x + 1];
    }
  }

  // Sky level and noise per tile, from medians, so stars do not lift either.
  const tw = Math.ceil(bw / TILE), th = Math.ceil(bh / TILE);
  const bg = new Float32Array(tw * th), sd = new Float32Array(tw * th);
  const scratch = new Float32Array(TILE * TILE);
  for (let ty = 0; ty < th; ty++) {
    for (let tx = 0; tx < tw; tx++) {
      let n = 0;
      for (let y = ty * TILE; y < Math.min(bh, (ty + 1) * TILE); y++) {
        for (let x = tx * TILE; x < Math.min(bw, (tx + 1) * TILE); x++) scratch[n++] = binned[y * bw + x];
      }
      const med = medianOf(scratch, n);
      for (let i = 0; i < n; i++) scratch[i] = Math.abs(scratch[i] - med);
      bg[ty * tw + tx] = med;
      sd[ty * tw + tx] = 1.4826 * medianOf(scratch, n);
    }
  }

  const candidates: Star[] = [];
  for (let y = 3; y < bh - 3; y++) {
    for (let x = 3; x < bw - 3; x++) {
      const t = Math.trunc(y / TILE) * tw + Math.trunc(x / TILE);
      const sigma = Math.max(sd[t], 1e-3), sky = bg[t], i = y * bw + x, v = binned[i];
      if (!(v - sky > SIGMAS * sigma)) continue;
      // Strictly brighter than the four neighbors already visited, at least as bright as the rest: a flat top counts once.
      if (!(v > binned[i - 1] && v > binned[i - bw - 1] && v > binned[i - bw] && v > binned[i - bw + 1]
        && v >= binned[i + 1] && v >= binned[i + bw - 1] && v >= binned[i + bw] && v >= binned[i + bw + 1])) continue;
      let above = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (binned[i + dy * bw + dx] - sky > 2 * sigma) above++;
      if (above < 3) continue; // a hot pixel is one bright pixel on its own
      let sum = 0, sx = 0, sy = 0;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const value = Math.max(0, binned[i + dy * bw + dx] - sky);
          sum += value; sx += value * (x + dx); sy += value * (y + dy);
        }
      }
      if (!(sum > 0) || (v - sky) / sum >= 0.7) continue;
      // A satellite trail or a spike is a line, and a line of "stars" would match itself under almost any shift.
      if (!isRound(binned, bw, i, sky, sigma, sx / sum - x, sy / sum - y)) continue;
      // The center of binned pixel (bx, by) is the middle of full-size pixels 2bx and 2bx + 1.
      candidates.push({ x: 2 * (sx / sum) + 0.5, y: 2 * (sy / sum) + 0.5, flux: sum });
    }
  }
  candidates.sort((a, b) => b.flux - a.flux);
  candidates.length = Math.min(candidates.length, MAX_CANDIDATES);

  // None within 6 pixels of a brighter one (a spike, or a halo counted twice).
  const stars: Star[] = [];
  for (const c of candidates) {
    if (stars.some(s => Math.hypot(s.x - c.x, s.y - c.y) < 6)) continue;
    stars.push(c);
    if (stars.length >= maxStars) break;
  }
  return { stars, background: medianOf(bg, bg.length) };
}

/** Whether the light around a peak is under 2.2 times as long as it is wide, from its second moments in a 7 x 7 window. */
function isRound(binned: Float32Array, bw: number, i: number, sky: number, sigma: number, offX: number, offY: number): boolean {
  let w = 0, mxx = 0, myy = 0, mxy = 0;
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      const value = binned[i + dy * bw + dx] - sky;
      if (!(value > sigma)) continue;
      const ex = dx - offX, ey = dy - offY;
      w += value; mxx += value * ex * ex; myy += value * ey * ey; mxy += value * ex * ey;
    }
  }
  if (!(w > 0)) return false;
  mxx /= w; myy /= w; mxy /= w;
  const half = (mxx + myy) / 2, gap = Math.sqrt(Math.max(0, half * half - (mxx * myy - mxy * mxy)));
  return Math.sqrt((half + gap) / Math.max(1e-6, half - gap)) < 2.2;
}
