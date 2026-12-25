import type { StarFlux } from './starPhotometry.js';

/** A catalog star: where it is (degrees), its Gaia G magnitude and its Gaia BP-RP color. */
export interface GaiaStar { ra: number; dec: number; g: number; bpRp: number }

/** BP-RP of a Sun-like star. A star this color is white, so its red and blue light equal its green. */
export const WHITE_BP_RP = 0.82;
/**
 * How much of a star's color index shows in the camera's blue and red against its green. The filters on a color sensor overlap, so
 * it records about 0.6 of the difference Gaia's own bands (0.6 and 0.4) do. Measured on the stars of eight Seestar fields without a filter, S50 and
 * S50 Pro alike: 0.27 to 0.40 in blue, 0.23 to 0.27 in red. Taking Gaia's own made every picture about 5% too warm.
 */
const NO_FILTER = { red: 0.25, blue: 0.35 };
/**
 * The same through a light pollution filter, which leaves two narrow bands: red changes twice as fast with a star's color and blue hardly
 * at all. Medians over seven Seestar LP fields: 0.35 to 0.51 in red, 0.02 to 0.13 in blue. Taking the numbers above left LP pictures 5 to 10% too green.
 */
const LP_FILTER = { red: 0.48, blue: 0.08 };

/** What red and blue should be as a share of green for a star of this BP-RP, as `[red, 1, blue]`. */
export function expectedRatios(bpRp: number, share = NO_FILTER): [number, number, number] {
  const d = bpRp - WHITE_BP_RP;
  return [10 ** (0.4 * share.red * d), 1, 10 ** (-0.4 * share.blue * d)];
}

/** Farthest a measured star may sit from its catalog position, in pixels. */
const MATCH_RADIUS = 3;
/** A catalog star with a brighter-or-similar neighbor this close (pixels) is a blend: its measured color is not its own. */
const BLEND_RADIUS = 7;
export const MIN_MATCHES = 12;
/** The spread (log units) the individual stars may disagree by before the catalog colors are not trusted. */
export const MAX_SPREAD = 0.3;
const GAIN_RANGE: [number, number] = [0.4, 2.5];

export interface CatalogFit {
  /** Red, green and blue gains that make the measured stars the catalog's colors. Green is 1. */
  gains: [number, number, number];
  matched: number;
  /** How far the stars disagree, as a robust standard deviation of the log gains (the larger of red and blue). */
  spread: number;
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const robustSpread = (values: number[], center: number): number => 1.4826 * median(values.map(v => Math.abs(v - center)));

/** How far the stars disagree about the red gain and the blue gain together. */
const disagreement = (logs: number[][]): number => [0, 1].reduce((sum, c) => sum + robustSpread(logs.map(l => l[c]), median(logs.map(l => l[c]))), 0);

/** Pairs each catalog star with the measured star at its position, one to one, leaving out blends. */
function pair(measured: StarFlux[], catalog: GaiaStar[], toPixel: (ra: number, dec: number) => { x: number; y: number } | null): { star: StarFlux; ref: GaiaStar }[] {
  const cell = 16;
  const grid = new Map<number, StarFlux[]>();
  const key = (cx: number, cy: number): number => cy * 100000 + cx;
  for (const s of measured) {
    const k = key(Math.floor(s.x / cell), Math.floor(s.y / cell));
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(s);
  }
  const points = catalog.map(ref => ({ ref, at: toPixel(ref.ra, ref.dec) })).filter((p): p is { ref: GaiaStar; at: { x: number; y: number } } => p.at !== null);
  const claimed = new Map<StarFlux, { ref: GaiaStar; distance: number }>();
  for (const { ref, at } of points) {
    if (points.some(o => o.ref !== ref && o.ref.g < ref.g + 2.5 && Math.hypot(o.at.x - at.x, o.at.y - at.y) < BLEND_RADIUS)) continue;
    let best: StarFlux | null = null, bestDistance = MATCH_RADIUS;
    const cx = Math.floor(at.x / cell), cy = Math.floor(at.y / cell);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      for (const s of grid.get(key(cx + dx, cy + dy)) ?? []) {
        const d = Math.hypot(s.x - at.x, s.y - at.y);
        if (d < bestDistance) { best = s; bestDistance = d; }
      }
    }
    if (!best) continue;
    const held = claimed.get(best);
    if (!held || bestDistance < held.distance) claimed.set(best, { ref, distance: bestDistance });
  }
  return [...claimed].map(([star, { ref }]) => ({ star, ref }));
}

/**
 * Gains that make the measured stars the colors the catalog says they are. Each matched star gives the gain that would put its red
 * and blue (as a share of its green) where Gaia's BP-RP says they should be; the answer is the median over all of them, after one
 * pass that drops the stars far from it. The stars say whether a light pollution filter was used: the response under which they agree best is the
 * one taken, so a file whose header does not name its filter is matched too. Null when too few stars match or they disagree too much to trust.
 */
export function fitCatalogColor(measured: StarFlux[], catalog: GaiaStar[], toPixel: (ra: number, dec: number) => { x: number; y: number } | null): CatalogFit | null {
  const pairs = pair(measured, catalog, toPixel).filter(({ star }) => star.flux[1] > 0 && star.flux[0] > 0 && star.flux[2] > 0);
  if (pairs.length < MIN_MATCHES) return null;
  const [plain, filtered] = [NO_FILTER, LP_FILTER].map(share => pairs.map(({ star, ref }) => {
    const e = expectedRatios(ref.bpRp, share);
    return [Math.log(e[0] / (star.flux[0] / star.flux[1])), Math.log(e[2] / (star.flux[2] / star.flux[1]))];
  }));
  const logs = disagreement(filtered) < disagreement(plain) ? filtered : plain;
  let kept = logs;
  for (let pass = 0; pass < 2; pass++) {
    const centers = [median(kept.map(l => l[0])), median(kept.map(l => l[1]))];
    const spreads = [robustSpread(kept.map(l => l[0]), centers[0]), robustSpread(kept.map(l => l[1]), centers[1])];
    const next = kept.filter(l => Math.abs(l[0] - centers[0]) <= 2.5 * Math.max(spreads[0], 0.02) && Math.abs(l[1] - centers[1]) <= 2.5 * Math.max(spreads[1], 0.02));
    if (next.length < MIN_MATCHES) return null;
    kept = next;
  }
  const centers = [median(kept.map(l => l[0])), median(kept.map(l => l[1]))];
  const spread = Math.max(robustSpread(kept.map(l => l[0]), centers[0]), robustSpread(kept.map(l => l[1]), centers[1]));
  if (spread > MAX_SPREAD) return null;
  const clamp = (v: number): number => Math.min(GAIN_RANGE[1], Math.max(GAIN_RANGE[0], v));
  return { gains: [clamp(Math.exp(centers[0])), 1, clamp(Math.exp(centers[1]))], matched: kept.length, spread };
}
