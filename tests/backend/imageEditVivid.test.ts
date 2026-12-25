/** The Vivid look: its four finishing controls, and the recipe each kind of object gets. */
import { describe, expect, it } from 'vitest';
import { prepare, preparedKey, render, type LinearImage } from '../../server/lib/imageEdit/pipeline.js';
import { RecipeSchema, type Recipe } from '../../server/lib/imageEdit/schemas.js';
import { vividRecipe } from '../../server/lib/imageEdit/vivid.js';
import { STRETCH_PROFILES } from '../../server/lib/imageEdit/stretchProfile.js';

const adjust = { brightness: 0, contrast: 0, saturation: 1 };
const noise = (i: number) => (((i * 2654435761) >>> 0) % 1000) / 1000 - 0.5;
const picture = (width: number, height: number, at: (x: number, y: number, c: number, i: number) => number): LinearImage => ({
  width, height,
  planes: [0, 1, 2].map(c => Float32Array.from({ length: width * height }, (_, i) => at(i % width, Math.floor(i / width), c, i))),
});
const stretch = { background: 0.12, blackSigma: 1.5, linked: true };
const px = (out: { rgb: Uint16Array; width: number }, x: number, y: number) => [0, 1, 2].map(c => out.rgb[(y * out.width + x) * 3 + c] / 65535);

describe('older recipes', () => {
  it('have every Vivid control off', () => {
    const recipe = RecipeSchema.parse({ color: { neutralSky: true, starBalance: true }, stretch, adjust });
    expect(recipe.color?.greenFull).toBe(false);
    expect(recipe.stretch?.coreProtect).toBe(0);
    expect(recipe.stretch?.coreCurve).toBe(false);
    expect(recipe.stretch?.coreDetail).toBe(0);
    expect(recipe.adjust.skyCut).toBe(0);
    expect(recipe.adjust.skyDark).toBe(0);
    expect(recipe.adjust.starColor).toBe(0);
    expect(recipe.adjust.gasColor).toBe(0);
  });
});

describe('remove all green', () => {
  const image = () => picture(90, 90, (x, _y, c, i) => (x < 30 ? [0.03, 0.07, 0.07][c] : 0.02 + 0.002 * noise(i * 3 + c)));
  const recipe = (greenCast: boolean, greenFull: boolean) => RecipeSchema.parse({ color: { neutralSky: false, starBalance: false, greenCast, greenFull }, adjust });

  it('holds green to the middle of red and blue, give or take the sky grain', () => {
    const green = prepare(image(), recipe(true, true)).planes[1][5];
    expect(green).toBeGreaterThanOrEqual(0.05);
    expect(green).toBeLessThan(0.0525);
  });

  it('does nothing without Remove green cast', () => {
    expect(prepare(image(), recipe(false, true)).planes[1][5]).toBeCloseTo(0.07, 6);
  });
});

describe('protect bright core', () => {
  const W = 768;
  const image = () => picture(W, W, (x, y, _c, i) => {
    const d = Math.hypot(x - W / 2, y - W / 2);
    return 0.02 + 0.004 * noise(i) + 0.3 * Math.exp(-((d / 110) ** 2));
  });
  const recipe = (coreProtect: number) => RecipeSchema.parse({ stretch: { ...stretch, coreProtect }, adjust });

  it('brings the core down and leaves the sky', () => {
    const plain = render(image(), recipe(0), null), held = render(image(), recipe(0.85), null);
    expect(px(held, W / 2, W / 2)[0]).toBeLessThan(px(plain, W / 2, W / 2)[0] - 0.05);
    expect(px(held, 20, 20)[0]).toBeCloseTo(px(plain, 20, 20)[0], 4);
  });

  it('draws a region as it draws the whole', () => {
    const whole = render(image(), recipe(0.85), null);
    const region = render(image(), recipe(0.85), null, { x: 0.25, y: 0.25, width: 0.5, height: 0.5 });
    expect(px(region, W / 4, W / 4)[0]).toBeCloseTo(px(whole, W / 2, W / 2)[0], 2);
  });
});

describe('detail in bright core', () => {
  const W = 512;
  const bell = (x: number, y: number, cx: number, cy: number, size: number) => Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * size * size));
  /** Faint gas, and with `core` a core so bright that the stretch draws it white, with lanes in it. A large star stands apart. */
  const image = (core: number) => picture(W, W, (x, y, c, i) => 0.02 + 0.0006 * noise(i) + 0.012 * bell(x, y, 200, 256, 90)
    + core * [1, 0.6, 0.75][c] * bell(x, y, 200, 256, 28) * (1 + 0.25 * Math.sin(x / 1.5)) + 0.9 * bell(x, y, 430, 100, 3));
  const recipe = (coreDetail: number) => RecipeSchema.parse({ stretch: { ...stretch, coreDetail }, adjust });
  const light = (out: { rgb: Uint16Array; width: number }, x: number, y: number) => px(out, x, y).reduce((sum, v) => sum + v, 0) / 3;
  const same = (a: { rgb: Uint16Array }, b: { rgb: Uint16Array }) => a.rgb.every((v, i) => v === b.rgb[i]);
  const plain = render(image(0.3), recipe(0), null), open = render(image(0.3), recipe(1), null);
  /** As a nebula has it: with more, the lanes in its core go flat. */
  const half = render(image(0.3), recipe(0.7), null);

  it('shows the lanes and the color of a core that was white', () => {
    const lanes = (out: typeof plain) => Array.from({ length: 24 }, (_, k) => light(out, 188 + k, 256 + 6)).reduce((r, v) => [Math.min(r[0], v), Math.max(r[1], v)], [1, 0]);
    const [was, is] = [lanes(plain), lanes(half)];
    expect(was[0]).toBeGreaterThan(0.92);
    expect(is[1]).toBeLessThan(was[1] - 0.02);
    expect(is[1] - is[0]).toBeGreaterThan(1.5 * (was[1] - was[0]));
    const color = (out: typeof plain) => { const p = px(out, 200, 256); return Math.max(...p) - Math.min(...p); };
    expect(color(half)).toBeGreaterThan(1.5 * color(plain));
  });

  it('leaves the sky, the faint gas and a large star as they were', () => {
    for (const [x, y] of [[20, 20], [200, 400], [430, 100], [434, 100], [438, 103]]) expect(px(open, x, y)).toEqual(px(plain, x, y));
  });

  it('opens the small core of a galaxy at full strength', () => {
    // The core is no wider than the large star. It sits on the glow of its galaxy.
    const galaxy = picture(W, W, (x, y, _c, i) => 0.02 + 0.012 * noise(i) + 0.025 * bell(x, y, 200, 256, 30) + 0.6 * bell(x, y, 200, 256, 4.5) + 0.9 * bell(x, y, 430, 100, 3));
    const [none, all] = [0, 1].map(v => render(galaxy, recipe(v), null));
    expect(light(all, 203, 256)).toBeLessThan(light(none, 203, 256) - 0.02);
    expect(light(all, 200, 256)).toBeGreaterThan(light(all, 203, 256));
    expect(px(all, 430, 100)).toEqual(px(none, 430, 100));
    expect(px(all, 436, 100)).toEqual(px(none, 436, 100));
  });

  it('gives back a picture with no bright core as it was', () => {
    expect(same(render(image(0), recipe(1), null), render(image(0), recipe(0), null))).toBe(true);
  });

  it('keeps the core the brightest, with no ring round it', () => {
    const smooth = picture(W, W, (x, y, _c, i) => 0.02 + 0.0002 * noise(i) + 0.012 * bell(x, y, 256, 256, 90) + 0.3 * bell(x, y, 256, 256, 28));
    const out = render(smooth, recipe(1), null);
    const at = (r: number) => (light(out, 256 + r, 256) + light(out, 256 - r, 256) + light(out, 256, 256 + r) + light(out, 256, 256 - r)) / 4;
    for (let r = 4; r <= 160; r += 4) expect(at(r) - at(r - 4)).toBeLessThan(0.004);
  });

  it('draws a region and a preview as it draws the whole', () => {
    const region = render(image(0.3), recipe(1), null, { x: 0.25, y: 0.25, width: 0.5, height: 0.5 });
    expect(px(region, 200 - W / 4, 256 - W / 4)).toEqual(px(open, 200, 256));
  });
});

describe('protect bright core with the curve', () => {
  const W = 768;
  // A core on a wide, fairly bright disk, as M31 has: the soft mask draws a dark ring between the two.
  const image = () => picture(W, W, (x, y, _c, i) => {
    const d = Math.hypot(x - W / 2, y - W / 2);
    return 0.02 + 0.0004 * noise(i) + 0.05 * Math.exp(-((d / 200) ** 2)) + 0.3 * Math.exp(-((d / 40) ** 2));
  });
  const recipe = (coreProtect: number, coreCurve: boolean) => RecipeSchema.parse({ stretch: { ...stretch, background: 0.13, lift: 0.6, shoulder: 0.45, coreProtect, coreCurve }, adjust });
  /** The largest rise in brightness from one ring of pixels to the next, going out from the center. */
  const rise = (r: Recipe) => {
    const out = render(image(), r, null), rings = Array.from({ length: 36 }, (_, n) => {
      let sum = 0;
      for (let i = 0; i < 10; i++) sum += px(out, W / 2 + n * 10 + i, W / 2)[0] / 10;
      return sum;
    });
    return Math.max(...rings.slice(1).map((v, n) => v - rings[n]));
  };

  it('never leaves the core darker than what is round it, as the mask does', () => {
    expect(rise(recipe(1, false))).toBeGreaterThan(0.02);
    expect(rise(recipe(1, true))).toBeLessThan(0.002);
  });

  it('brings the core down and leaves everything under the highlights', () => {
    const plain = render(image(), recipe(0, true), null), held = render(image(), recipe(0.85, true), null);
    expect(px(held, W / 2, W / 2)[0]).toBeLessThan(px(plain, W / 2, W / 2)[0] - 0.03);
    expect(px(held, 20, 20)).toEqual(px(plain, 20, 20));
  });

  it('draws a region and a preview as it draws the whole', () => {
    const r = recipe(0.85, true), whole = render(image(), r, null);
    const region = render(image(), r, null, { x: 0.25, y: 0.25, width: 0.5, height: 0.5 });
    expect(px(region, W / 4 + 30, W / 4)).toEqual(px(whole, W / 2 + 30, W / 2));
    expect(px(render(image(), r, W / 4), W / 8, W / 8)[0]).toBeCloseTo(px(whole, W / 2, W / 2)[0], 1);
  });
});

describe('star color', () => {
  const W = 200;
  // A small pink star on the left, and a wide pink cloud on the right.
  const image = () => picture(W, W, (x, y, c) => {
    const star = Math.hypot(x - 40, y - 100) <= 3, cloud = x >= 110 && x < 180 && y >= 65 && y < 135;
    return star || cloud ? [0.8, 0.5, 0.7][c] : 0.05;
  });
  const recipe = (starColor: number) => RecipeSchema.parse({ stretch: null, adjust: { ...adjust, starColor } });

  it('gives a pink star its green back and leaves a pink cloud', () => {
    const out = render(image(), recipe(1), null);
    expect(px(out, 40, 100)[1]).toBeGreaterThan(0.7);
    expect(px(out, 145, 100)[1]).toBeCloseTo(0.5, 3);
  });

  it('is off at zero', () => {
    expect(px(render(image(), recipe(0), null), 40, 100)[1]).toBeCloseTo(0.5, 3);
  });
});

describe('darken the sky', () => {
  const W = 400;
  const image = () => picture(W, W, (x, y, _c, i) => (x >= 150 && x < 250 && y >= 150 && y < 250 ? 0.5 : 0.02 + 0.004 * noise(i)));
  const recipe = (skyCut: number) => RecipeSchema.parse({ stretch, adjust: { ...adjust, skyCut } });

  it('moves the sky toward black and keeps the object bright', () => {
    const plain = render(image(), recipe(0), null), cut = render(image(), recipe(1), null);
    expect(px(cut, 20, 20)[0]).toBeLessThan(px(plain, 20, 20)[0] - 0.02);
    expect(px(cut, 200, 200)[0]).toBeGreaterThan(px(plain, 200, 200)[0] - 0.05);
  });

  it('keeps faint cloud that lies over the whole frame', () => {
    // Broad, weak mottling a little over the grain, as a nebula larger than the field has.
    const cloudy = picture(W, W, (x, y, _c, i) => 0.03 + 0.0012 * Math.sin(x / 45) * Math.cos(y / 60) + 0.004 * noise(i));
    const plain = render(cloudy, recipe(0), null), cut = render(cloudy, recipe(1), null);
    const mean = (out: { rgb: Uint16Array }) => out.rgb.reduce((sum, v) => sum + v, 0) / out.rgb.length / 65535;
    expect(mean(cut)).toBeGreaterThan(0.5 * mean(plain));
  });

  it('puts the black point in the same place at preview size as at full size', () => {
    const full = render(image(), recipe(1), null), small = render(image(), recipe(1), 100);
    expect(px(small, 50, 50)[0]).toBeCloseTo(px(full, 200, 200)[0], 3);
  });
});

describe('darken the sky without cutting it', () => {
  const W = 400;
  const image = () => picture(W, W, (x, y, _c, i) => (x >= 150 && x < 250 && y >= 150 && y < 250 ? 0.5 : 0.02 + 0.004 * noise(i)));
  const recipe = (skyDark: number, skyCut = 0) => RecipeSchema.parse({ stretch, adjust: { ...adjust, skyDark, skyCut } });
  const sky = (out: { rgb: Uint16Array; width: number }) => Array.from({ length: 100 * out.width }, (_, i) => out.rgb[i * 3] / 257);
  const black = (values: number[]) => values.filter(v => v < 0.5).length / values.length;
  const middle = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1];

  it('puts the sky at a dark gray and keeps it off black, where Darken the sky cut half of it away', () => {
    const levels = sky(render(image(), recipe(1), null));
    expect(middle(levels)).toBeGreaterThan(5);
    expect(middle(levels)).toBeLessThan(11);
    expect(black(sky(render(image(), recipe(0, 0.9), null)))).toBeGreaterThan(0.5);
    expect(black(levels)).toBeLessThan(0.35);
  });

  it('goes by its amount, and leaves the object', () => {
    const [none, half, all] = [0, 0.5, 1].map(v => render(image(), recipe(v), null));
    expect(middle(sky(half))).toBeGreaterThan(middle(sky(all)) + 3);
    expect(middle(sky(half))).toBeLessThan(middle(sky(none)) - 3);
    expect(px(all, 200, 200)[0]).toBeGreaterThan(px(none, 200, 200)[0] - 0.05);
  });

  it('never brightens a sky that is already darker', () => {
    const dark = picture(W, W, () => 0.01), r = (skyDark: number) => RecipeSchema.parse({ adjust: { ...adjust, skyDark } });
    expect(render(dark, r(1), null).rgb).toEqual(render(dark, r(0), null).rgb);
  });

  it('puts the black point in the same place at preview size as at full size', () => {
    const full = render(image(), recipe(1), null), small = render(image(), recipe(1), 100);
    expect(px(small, 50, 50)[0]).toBeCloseTo(px(full, 200, 200)[0], 3);
  });
});

describe('noise in the empty sky', () => {
  const W = 256;
  // Colored noise over everything, and an object with a color of its own on the right.
  const image = () => picture(W, W, (x, y, c, i) => 0.03 + 0.004 * noise(i * 3 + c * 7919) + (Math.hypot(x - 180, y - 128) < 50 ? [0.05, 0.02, 0.03][c] : 0));
  const run = (strength: number, sky = 0) => prepare(image(), RecipeSchema.parse({ denoise: { method: 'native', strength, sky }, stretch, adjust })).planes;
  const spread = (values: number[]) => { const m = values.reduce((a, b) => a + b, 0) / values.length; return Math.sqrt(values.reduce((a, v) => a + (v - m) ** 2, 0) / values.length); };
  const over = (planes: Float32Array[], x0: number, pick: (r: number, g: number, b: number) => number) => {
    const out: number[] = [];
    for (let y = 100; y < 156; y++) for (let x = x0; x < x0 + 50; x++) { const i = y * W + x; out.push(pick(planes[0][i], planes[1][i], planes[2][i])); }
    return spread(out);
  };
  const color = (r: number, _g: number, b: number) => r - b, light = (r: number, g: number, b: number) => r + g + b;

  it('loses all of its color, while an object keeps what the strength leaves', () => {
    const before = image().planes, after = run(0.6);
    expect(over(after, 20, color)).toBeLessThan(0.15 * over(before, 20, color));
    expect(over(after, 155, color)).toBeGreaterThan(0.3 * over(before, 155, color));
  });

  it('loses more of its grain when the recipe asks, and the object does not', () => {
    const plain = run(0.6), clean = run(0.6, 0.95);
    expect(over(clean, 20, light)).toBeLessThan(0.5 * over(plain, 20, light));
    expect(over(clean, 155, light)).toBeCloseTo(over(plain, 155, light), 6);
  });

  it('is left alone at no strength', () => {
    expect(run(0, 0.95)).toEqual(image().planes);
  });
});

describe('the Vivid recipe', () => {
  const auto = (): Recipe => RecipeSchema.parse({
    background: { method: 'native', smoothing: 0 }, color: { neutralSky: true, starBalance: true, greenCast: true },
    denoise: { method: 'native', strength: 0.7 }, stretch: { ...STRETCH_PROFILES.brightNebula, linked: true }, adjust: { ...adjust, localContrast: 0.3 },
  });

  it('tunes an emission nebula warm, with its core held', () => {
    const r = vividRecipe(auto(), 'brightNebula', 'HII');
    expect(r.color?.greenFull).toBe(true);
    expect(r.stretch?.coreProtect).toBeGreaterThan(0);
    expect(r.adjust.saturation).toBe(1.1);
  });

  it('gives a faint nebula the nebula tune too: the catalog calls NGC 281 faint, and the tune was set on it', () => {
    expect(vividRecipe(auto(), 'faintNebula', 'HII')).toEqual(vividRecipe(auto(), 'brightNebula', 'HII'));
  });

  it.each(['PN', 'SNR', 'RfN'])('keeps the teal of a %s', typeCode => {
    expect(vividRecipe(auto(), 'brightNebula', typeCode).color?.greenFull).toBe(false);
  });

  it('lowers the sky without cutting it, and gives pink stars their green, for every object', () => {
    for (const id of Object.keys(STRETCH_PROFILES) as (keyof typeof STRETCH_PROFILES)[]) {
      expect(vividRecipe(auto(), id, null).adjust).toMatchObject({ skyCut: 0, skyDark: 0.5, starColor: 1, gasColor: 1 });
    }
  });

  it('tunes a galaxy with no core blend', () => {
    const r = vividRecipe(auto(), 'galaxy', 'G');
    expect(r.stretch).toMatchObject({ background: 0.12, lift: 0.25 });
    expect(r.stretch?.coreProtect).toBe(0);
    expect(r.color?.greenFull).toBe(false);
    expect(r.adjust.starColor).toBe(1);
    expect(r.adjust.gasColor).toBe(1);
  });

  it('uses the built-in denoise it was tuned on', () => {
    const graxpert = { ...auto(), denoise: { method: 'graxpert' as const, strength: 0.5 } };
    expect(vividRecipe(graxpert, 'galaxy', 'G').denoise).toEqual({ method: 'native', strength: 0.85, sky: 0.95 });
  });

  it('is Auto for a picture that is already stretched, and gives a gray one no color fix', () => {
    const stretched = RecipeSchema.parse({ adjust });
    expect(vividRecipe(stretched, 'galaxy', 'G')).toEqual(stretched);
    expect(vividRecipe({ ...auto(), color: null }, 'galaxy', 'G').color).toBeNull();
  });

  it('parses as a recipe for every profile', () => {
    for (const id of Object.keys(STRETCH_PROFILES) as (keyof typeof STRETCH_PROFILES)[]) {
      expect(() => RecipeSchema.parse(vividRecipe(auto(), id, null))).not.toThrow();
    }
  });
});

describe('the prepared picture the worker keeps', () => {
  const base = { stretch, adjust };

  it.each([
    ['Sharpen', { sharpen: { objects: 0.5, stars: 0 } }],
    ['Reduce stars', { stars: { reduce: 0.5 } }],
    ['Remove all green', { color: { neutralSky: false, starBalance: false, greenCast: true, greenFull: true } }],
  ])('is not reused after %s changes', (_name, change) => {
    expect(preparedKey(RecipeSchema.parse({ ...base, ...change }))).not.toBe(preparedKey(RecipeSchema.parse(base)));
  });

  it('is reused while only the stretch and Adjust move', () => {
    const moved = { stretch: { ...stretch, lift: 0.5, coreProtect: 0.5, coreCurve: true }, adjust: { ...adjust, skyCut: 1, skyDark: 1, starColor: 1 } };
    expect(preparedKey(RecipeSchema.parse(moved))).toBe(preparedKey(RecipeSchema.parse(base)));
  });
});
