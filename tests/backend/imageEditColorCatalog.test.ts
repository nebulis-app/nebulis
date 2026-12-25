import { describe, expect, it } from 'vitest';
import { expectedRatios, fitCatalogColor, MIN_MATCHES, type GaiaStar } from '../../server/lib/imageEdit/colorCatalog';
import type { StarFlux } from '../../server/lib/imageEdit/starPhotometry';

/** A field of catalog stars on a 40 px grid, and the stars a camera with the given color response would measure for them. */
function field(response: [number, number], count = 40, jitter = 0.05): { stars: StarFlux[]; catalog: GaiaStar[]; toPixel: (ra: number, dec: number) => { x: number; y: number } } {
  const stars: StarFlux[] = [], catalog: GaiaStar[] = [];
  for (let i = 0; i < count; i++) {
    const x = 20 + (i % 8) * 40, y = 20 + Math.floor(i / 8) * 40;
    const bpRp = 0.3 + ((i * 37) % 20) * 0.12;
    const e = expectedRatios(bpRp);
    const wobble = 1 + jitter * Math.sin(i * 12.9898);
    // The camera reads red and blue `response` times too strong or weak relative to the truth.
    stars.push({ x: x + 0.4, y: y - 0.3, flux: [0.5 * e[0] * response[0] * wobble, 0.5, 0.5 * e[2] * response[1]] });
    catalog.push({ ra: x / 1000, dec: y / 1000, g: 10, bpRp });
  }
  return { stars, catalog, toPixel: (ra, dec) => ({ x: ra * 1000, y: dec * 1000 }) };
}

describe('catalog color', () => {
  it('expects a Sun-like star white and a red star redder than blue', () => {
    const sun = expectedRatios(0.82);
    expect(sun[0]).toBeCloseTo(1, 6);
    expect(sun[2]).toBeCloseTo(1, 6);
    const red = expectedRatios(2);
    expect(red[0]).toBeGreaterThan(1);
    expect(red[2]).toBeLessThan(1);
    const blue = expectedRatios(0);
    expect(blue[2]).toBeGreaterThan(1);
  });

  it('expects no more color of a star than the camera records', () => {
    // Medians over eight real fields: a star one BP-RP redder gives 10^0.10 more red and 10^0.14 less blue against its green.
    const [red, , blue] = expectedRatios(1.82);
    expect(Math.log10(red)).toBeCloseTo(0.1, 6);
    expect(Math.log10(blue)).toBeCloseTo(-0.14, 6);
  });

  it('finds the gains that undo a camera that reads red strong and blue weak', () => {
    const { stars, catalog, toPixel } = field([1.4, 0.7]);
    const fit = fitCatalogColor(stars, catalog, toPixel);
    expect(fit).not.toBeNull();
    expect(fit!.gains[0]).toBeCloseTo(1 / 1.4, 1);
    expect(fit!.gains[1]).toBe(1);
    expect(fit!.gains[2]).toBeCloseTo(1 / 0.7, 1);
    expect(fit!.matched).toBeGreaterThanOrEqual(MIN_MATCHES);
  });

  it('knows a picture taken through a light pollution filter by its stars', () => {
    // As seven real LP fields measure: red follows a star's color about twice as fast as without the filter, blue hardly.
    const { stars, catalog, toPixel } = field([1, 1], 40, 0);
    stars.forEach((s, i) => { const d = catalog[i].bpRp - 0.82; s.flux = [0.5 * 0.7 * 10 ** (0.19 * d), 0.5, 0.5 * 1.1 * 10 ** (-0.03 * d)]; });
    const fit = fitCatalogColor(stars, catalog, toPixel)!;
    expect(fit.gains[0]).toBeCloseTo(1 / 0.7, 2);
    expect(fit.gains[2]).toBeCloseTo(1 / 1.1, 2);
    expect(fit.spread).toBeLessThan(0.02);
  });

  it('is not moved by a few stars with the wrong color', () => {
    const { stars, catalog, toPixel } = field([1, 1], 60);
    for (let i = 0; i < 6; i++) stars[i].flux = [stars[i].flux[0] * 3, stars[i].flux[1], stars[i].flux[2] / 3];
    const fit = fitCatalogColor(stars, catalog, toPixel)!;
    expect(fit.gains[0]).toBeCloseTo(1, 1);
    expect(fit.gains[2]).toBeCloseTo(1, 1);
  });

  it('gives nothing when too few measured stars sit on catalog stars', () => {
    const { stars, catalog, toPixel } = field([1, 1], 40);
    expect(fitCatalogColor(stars.slice(0, MIN_MATCHES - 1), catalog, toPixel)).toBeNull();
    expect(fitCatalogColor(stars, catalog, () => ({ x: -500, y: -500 }))).toBeNull();
  });

  it('gives nothing when the stars do not follow the catalog colors', () => {
    const { stars, catalog, toPixel } = field([1, 1], 40);
    stars.forEach((s, i) => { s.flux = [0.5 * (i % 2 ? 4 : 0.25), 0.5, 0.5 * (i % 3 ? 0.3 : 3)]; });
    expect(fitCatalogColor(stars, catalog, toPixel)).toBeNull();
  });

  it('leaves out a catalog star that has a neighbor too close to be measured alone', () => {
    const { stars, catalog, toPixel } = field([1, 1], 20);
    const crowded = catalog.map((c, i) => (i < 4 ? [c, { ...c, ra: c.ra + 0.003, g: c.g - 1 }] : [c])).flat();
    expect(fitCatalogColor(stars, crowded, toPixel)!.matched).toBeLessThanOrEqual(16);
  });
});
