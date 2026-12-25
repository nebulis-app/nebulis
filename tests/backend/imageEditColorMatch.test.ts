import { describe, expect, it } from 'vitest';
import { matchCatalogColor, type ColorMatchDeps } from '../../server/lib/imageEdit/colorMatch';
import { expectedRatios, type GaiaStar } from '../../server/lib/imageEdit/colorCatalog';
import { parseGaiaCsv, coneQuery, gaiaStars, GaiaLookupError } from '../../server/lib/imageEdit/gaia';
import { pixelToSky, type Wcs } from '../../server/lib/annotate/wcs';
import type { StarFlux } from '../../server/lib/imageEdit/starPhotometry';
import { prepare, type LinearImage } from '../../server/lib/imageEdit/pipeline';
import { RecipeSchema } from '../../server/lib/imageEdit/schemas';

/** A 400 x 200 picture centered on RA 10, Dec 20 at 10 arcseconds a pixel, with a catalog star on a grid and a camera that reads red 1.3 times strong. */
const wcs: Wcs = { crval1: 10, crval2: 20, crpix1: 200.5, crpix2: 100.5, cd: { cd11: -10 / 3600, cd12: 0, cd21: 0, cd22: 10 / 3600 }, width: 400, height: 200, yDown: true };

function scene(): { stars: StarFlux[]; catalog: GaiaStar[] } {
  const stars: StarFlux[] = [], catalog: GaiaStar[] = [];
  for (let i = 0; i < 30; i++) {
    const x = 30 + (i % 10) * 36, y = 30 + Math.floor(i / 10) * 60;
    const bpRp = 0.4 + ((i * 7) % 15) * 0.14;
    const { raDeg, decDeg } = pixelToSky(wcs, x, y);
    catalog.push({ ra: raDeg, dec: decDeg, g: 11, bpRp });
    const e = expectedRatios(bpRp);
    stars.push({ x, y, flux: [0.4 * e[0] * 1.3, 0.4, 0.4 * e[2]] });
  }
  return { stars, catalog };
}

const deps = (over: Partial<ColorMatchDeps> = {}): ColorMatchDeps => {
  const { stars, catalog } = scene();
  return {
    enabled: () => true,
    info: async () => ({ width: 400, height: 200, color: true }),
    solve: async () => wcs,
    stars: async () => stars,
    catalog: async () => catalog,
    ...over,
  };
};

describe('matching a picture to the star catalog', () => {
  it('gives the gains that undo a red-heavy camera', async () => {
    const match = await matchCatalogColor(deps());
    expect(match.ok).toBe(true);
    if (match.ok) {
      expect(match.gains[0]).toBeCloseTo(1 / 1.3, 1);
      expect(match.gains[2]).toBeCloseTo(1, 1);
    }
  });

  it('says why it did nothing, in each case', async () => {
    expect(await matchCatalogColor(deps({ enabled: () => false }))).toEqual({ ok: false, reason: 'off' });
    expect(await matchCatalogColor(deps({ info: async () => ({ width: 400, height: 200, color: false }) }))).toEqual({ ok: false, reason: 'mono' });
    expect(await matchCatalogColor(deps({ solve: async () => 'not-installed' }))).toEqual({ ok: false, reason: 'not-installed' });
    expect(await matchCatalogColor(deps({ solve: async () => 'no-solution' }))).toEqual({ ok: false, reason: 'no-solution' });
    expect(await matchCatalogColor(deps({ catalog: async () => 'offline' }))).toEqual({ ok: false, reason: 'offline' });
    expect(await matchCatalogColor(deps({ stars: async () => [] }))).toEqual({ ok: false, reason: 'few-stars' });
  });

  it('asks nothing of the internet while it is switched off', async () => {
    let asked = false;
    await matchCatalogColor(deps({ enabled: () => false, catalog: async () => { asked = true; return []; } }));
    expect(asked).toBe(false);
  });
});

describe('the Gaia lookup', () => {
  it('reads the archive\'s csv and skips rows without a color', () => {
    const stars = parseGaiaCsv('ra,dec,phot_g_mean_mag,bp_rp\n10.5,41.2,9.1,1.2\n10.6,41.3,9.4,\n10.7,41.4,9.9,0.7\n');
    expect(stars).toEqual([{ ra: 10.5, dec: 41.2, g: 9.1, bpRp: 1.2 }, { ra: 10.7, dec: 41.4, g: 9.9, bpRp: 0.7 }]);
  });

  it('sends only the field: a position, a radius and magnitude limits', () => {
    const query = coneQuery(10.65, 41.25, 0.6);
    expect(query).toContain('CIRCLE(\'ICRS\',10.65,41.25,0.6)');
    expect(query).toContain('gaiadr3.gaia_source');
    expect(query).not.toMatch(/user|name|file|path/i);
  });

  it('asks once for a field and then answers from disk', async () => {
    let asks = 0;
    const csv = 'ra,dec,phot_g_mean_mag,bp_rp\n133.7,11.3,9.0,1.0\n';
    const ask = async (): Promise<string> => { asks++; return csv; };
    const first = await gaiaStars(133.7, 11.3, 0.33, ask);
    const second = await gaiaStars(133.71, 11.31, 0.33, ask);
    expect(first).toEqual(second);
    expect(asks).toBe(1);
  });

  it('reports an unreachable archive as offline, not as an error to the owner', async () => {
    await expect(gaiaStars(5.05, 5.05, 0.2, async () => { throw new Error('ENOTFOUND'); })).rejects.toBeInstanceOf(GaiaLookupError);
  });
});

describe('catalog gains in the color step', () => {
  const picture = (): LinearImage => {
    const plane = (level: number) => Float32Array.from({ length: 64 * 64 }, (_, i) => (i === 32 * 64 + 32 ? 0.6 : level));
    return { width: 64, height: 64, planes: [plane(0.05), plane(0.05), plane(0.05)] };
  };
  const recipe = (catalog: [number, 1, number] | null) => RecipeSchema.parse({ color: { neutralSky: true, starBalance: true, catalog }, stretch: null, adjust: { brightness: 0, contrast: 0, saturation: 1 } });

  it('scales red and blue by the gains and leaves green and the sky where they were', () => {
    const out = prepare(picture(), recipe([1.5, 1, 0.5]));
    const star = 32 * 64 + 32, sky = 5 * 64 + 5;
    expect(out.planes[0][star] - out.planes[0][sky]).toBeCloseTo(1.5 * (0.6 - 0.05), 4);
    expect(out.planes[1][star] - out.planes[1][sky]).toBeCloseTo(0.6 - 0.05, 4);
    expect(out.planes[2][star] - out.planes[2][sky]).toBeCloseTo(0.5 * (0.6 - 0.05), 4);
    expect(out.planes[0][sky]).toBeCloseTo(0.05, 4);
  });

  it('is only used when the recipe carries it, and an older recipe has none', () => {
    expect(RecipeSchema.parse({ color: { neutralSky: true, starBalance: true }, stretch: null, adjust: { brightness: 0, contrast: 0, saturation: 1 } }).color?.catalog).toBeNull();
  });

  it('refuses gains that are not a red, green and blue with green left alone', () => {
    expect(() => RecipeSchema.parse({ color: { neutralSky: true, starBalance: true, catalog: [1, 2, 1] }, stretch: null, adjust: { brightness: 0, contrast: 0, saturation: 1 } })).toThrow();
  });
});
