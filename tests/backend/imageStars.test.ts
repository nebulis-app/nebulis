import { describe, it, expect } from 'vitest';
import { reduceStars, starMask } from '../../server/lib/imageEdit/stars';
import { RecipeSchema } from '../../server/lib/imageEdit/schemas';
import { autoRecipe } from '../../server/lib/imageEdit/service';
import { prepare, type LinearImage } from '../../server/lib/imageEdit/pipeline';

const W = 320, H = 240;
const stars = [[60, 50, 0.5], [250, 60, 0.3], [90, 190, 0.8], [230, 180, 0.4]] as const;
const nebula = (x: number, y: number) => 0.06 * Math.exp(-(((x - 170) ** 2 + (y - 120) ** 2) / (2 * 35 ** 2)));
const noise = (x: number, y: number) => ((x * 7 + y * 13) % 11) / 5000;

function field(withStars = true): LinearImage {
  const planes = [1, 0.8, 0.6].map(tint => Float32Array.from({ length: W * H }, (_, i) => {
    const x = i % W, y = Math.floor(i / W);
    let v = 0.05 + x / 8000 + nebula(x, y) * tint + noise(x, y);
    if (withStars) for (const [sx, sy, a] of stars) v += a * Math.exp(-((x - sx) ** 2 + (y - sy) ** 2) / (2 * 1.6 ** 2));
    return v;
  }));
  return { width: W, height: H, planes };
}
const at = (image: LinearImage, x: number, y: number, p = 1) => image.planes[p][y * W + x];

describe('star reduction', () => {
  it('leaves the picture alone at zero', () => {
    const image = field();
    expect(reduceStars(image, 0)).toBe(image);
  });

  it('takes the stars down and leaves the nebula and the sky', () => {
    const image = field(), plain = field(false);
    const out = reduceStars(image, 1);
    for (const [x, y] of stars) {
      const sky = at(plain, x, y);
      expect(at(out, x, y) - sky).toBeLessThan((at(image, x, y) - sky) * 0.15);
    }
    expect(Math.abs(at(out, 170, 120) - at(plain, 170, 120))).toBeLessThan(0.004);
    expect(Math.abs(at(out, 20, 200) - at(plain, 20, 200))).toBeLessThan(0.001);
  });

  it('goes part of the way at half', () => {
    const image = field(), full = reduceStars(image, 1), half = reduceStars(image, 0.5);
    const [x, y] = [90, 190];
    expect(at(half, x, y)).toBeLessThan(at(image, x, y));
    expect(at(half, x, y)).toBeGreaterThan(at(full, x, y));
  });

  it('keeps each color its own, never brightens, and finds stars where they are', () => {
    const image = field(), out = reduceStars(image, 1);
    for (let p = 0; p < 3; p++) for (let i = 0; i < W * H; i += 37) expect(out.planes[p][i]).toBeLessThanOrEqual(image.planes[p][i] + 1e-7);
    const { mask } = starMask(image);
    expect(mask[190 * W + 90]).toBeGreaterThan(0.9);
    expect(mask[120 * W + 170]).toBeLessThan(0.05);
  });

  it('is part of the recipe, off in Auto and in old recipes, and used by prepare', () => {
    expect(autoRecipe(true, true, false).stars).toBeNull();
    const old = RecipeSchema.parse({ adjust: { brightness: 0, contrast: 0, saturation: 1 } });
    expect(old.stars).toBeNull();
    const recipe = { ...autoRecipe(true, true, false), background: null, color: null, denoise: null, stars: { reduce: 1 } };
    const image = field();
    expect(at(prepare(image, recipe), 90, 190)).toBeLessThan(at(image, 90, 190) * 0.4);
  });
});
