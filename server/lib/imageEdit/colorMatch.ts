/**
 * Matching a picture's stars to the Gaia catalog: solve the picture to know where each star is in the sky, ask for the stars
 * there and their colors, and fit the gains that make the measured stars those colors (colorCatalog.ts). The answer is kept with
 * the picture, so asking again is free. Anything that goes wrong is a reason, never an error: the color step then carries on with
 * the star balance it always had.
 */
import type { Wcs } from '../annotate/wcs.js';
import { pixelScaleArcsec, pixelToSky, skyToPixel } from '../annotate/wcs.js';
import { fitCatalogColor, type CatalogFit, type GaiaStar } from './colorCatalog.js';
import type { StarFlux } from './starPhotometry.js';

export type ColorMatchReason = 'off' | 'mono' | 'not-installed' | 'no-solution' | 'offline' | 'few-stars';

export type ColorMatch =
  | { ok: true; gains: [number, number, number]; matched: number; spread: number; fromCache: boolean }
  | { ok: false; reason: ColorMatchReason };

/** What a match needs from outside, so a test can give it a picture without a solver or the internet. */
export interface ColorMatchDeps {
  enabled(): boolean;
  /** The picture's size and whether it has color. */
  info(): Promise<{ width: number; height: number; color: boolean }>;
  /** Where the picture is in the sky, or the reason it could not be placed. */
  solve(): Promise<Wcs | 'not-installed' | 'no-solution'>;
  stars(): Promise<StarFlux[]>;
  catalog(raDeg: number, decDeg: number, radiusDeg: number): Promise<GaiaStar[] | 'offline'>;
}

/** The gains that fit under a solution, trying the other row direction too: a FITS file does not say which way its rows run. */
export function fitUnderBestOrientation(stars: StarFlux[], catalog: GaiaStar[], wcs: Wcs): CatalogFit | null {
  let best: CatalogFit | null = null;
  for (const yDown of [!!wcs.yDown, !wcs.yDown]) {
    const flipped = { ...wcs, yDown };
    const fit = fitCatalogColor(stars, catalog, (ra, dec) => skyToPixel(flipped, ra, dec));
    if (fit && (!best || fit.matched > best.matched)) best = fit;
  }
  return best;
}

export async function matchCatalogColor(deps: ColorMatchDeps): Promise<ColorMatch> {
  if (!deps.enabled()) return { ok: false, reason: 'off' };
  const info = await deps.info();
  if (!info.color) return { ok: false, reason: 'mono' };
  const wcs = await deps.solve();
  if (wcs === 'not-installed' || wcs === 'no-solution') return { ok: false, reason: wcs };
  const centre = pixelToSky(wcs, info.width / 2, info.height / 2);
  // Half the picture's diagonal, so every corner is covered.
  const radius = (Math.hypot(info.width, info.height) / 2) * pixelScaleArcsec(wcs) / 3600;
  const [stars, catalog] = await Promise.all([deps.stars(), deps.catalog(centre.raDeg, centre.decDeg, radius)]);
  if (catalog === 'offline') return { ok: false, reason: 'offline' };
  const fit = fitUnderBestOrientation(stars, catalog, wcs);
  if (!fit) return { ok: false, reason: 'few-stars' };
  return { ok: true, gains: fit.gains, matched: fit.matched, spread: fit.spread, fromCache: false };
}
