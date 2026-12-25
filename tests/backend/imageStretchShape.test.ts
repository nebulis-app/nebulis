import { describe, expect, it } from 'vitest';
import { render, shapeLevel, type LinearImage } from '../../server/lib/imageEdit/pipeline.js';
import { RecipeSchema } from '../../server/lib/imageEdit/schemas.js';
import { profileFor, STRETCH_PROFILES } from '../../server/lib/imageEdit/stretchProfile.js';

const SKY = 0.12;

describe('shapeLevel', () => {
  it('does nothing with no lift and no shoulder', () => {
    for (let v = 0; v <= 1; v += 0.05) expect(shapeLevel(v, SKY, 0, 0)).toBeCloseTo(v, 12);
  });

  it('leaves the sky and everything under it alone, and white white', () => {
    for (const [lift, shoulder] of [[1, 0], [0, 1], [1, 1]]) {
      for (let v = 0; v <= SKY; v += 0.01) expect(shapeLevel(v, SKY, lift, shoulder)).toBeCloseTo(v, 12);
      expect(shapeLevel(1, SKY, lift, shoulder)).toBeCloseTo(1, 12);
    }
  });

  it('lifts the faint part and brings the bright part down', () => {
    expect(shapeLevel(0.2, SKY, 0.6, 0)).toBeGreaterThan(0.2);
    expect(shapeLevel(0.7, SKY, 0, 0.6)).toBeLessThan(0.7);
    // The top of the range is spread out, so the last of the detail in a bright core has room.
    expect(shapeLevel(1, SKY, 0, 0.6) - shapeLevel(0.95, SKY, 0, 0.6)).toBeGreaterThan(0.05);
  });

  it('never reverses the order of two brightnesses, at the strongest setting', () => {
    let last = -1;
    for (let v = 0; v <= 1; v += 0.002) {
      const now = shapeLevel(v, SKY, 1, 1);
      expect(now).toBeGreaterThanOrEqual(last);
      last = now;
    }
  });
});

describe('render with a shaped stretch', () => {
  const image = (value: (i: number) => number): LinearImage => ({ width: 40, height: 40, planes: [0, 1, 2].map(() => Float32Array.from({ length: 1600 }, (_, i) => value(i))) });
  const recipe = (lift: number, shoulder: number) => RecipeSchema.parse({ stretch: { background: SKY, blackSigma: 1.5, linked: true, lift, shoulder }, adjust: { brightness: 0, contrast: 0, saturation: 1 } });
  // Mostly sky, a faint patch and a bright one.
  const picture = image(i => (i < 1200 ? 0.02 + (i % 7) * 1e-4 : i < 1400 ? 0.0213 : 0.2));

  it('is the plain stretch at zero', () => {
    const plain = render(picture, RecipeSchema.parse({ stretch: { background: SKY, blackSigma: 1.5, linked: true }, adjust: { brightness: 0, contrast: 0, saturation: 1 } }), null);
    expect(render(picture, recipe(0, 0), null).rgb).toEqual(plain.rgb);
  });

  it('brightens the faint patch and leaves the sky', () => {
    const flat = render(picture, recipe(0, 0), null), lifted = render(picture, recipe(0.8, 0), null);
    expect(lifted.rgb[3 * 1300]).toBeGreaterThan(flat.rgb[3 * 1300]);
    expect(lifted.rgb[3 * 100]).toBe(flat.rgb[3 * 100]);
  });

  it('keeps a color its hue when it is lifted', () => {
    const tinted: LinearImage = { width: 40, height: 40, planes: [0.05, 0.03, 0.02].map(v => Float32Array.from({ length: 1600 }, (_, i) => (i < 800 ? 0.01 : v))) };
    const out = render(tinted, recipe(0.8, 0.5), null);
    const at = 3 * 1200;
    expect(out.rgb[at]).toBeGreaterThan(out.rgb[at + 1]);
    expect(out.rgb[at + 1]).toBeGreaterThan(out.rgb[at + 2]);
  });
});

describe('the stretch profile of an object', () => {
  it('follows the catalog type and brightness', () => {
    expect(profileFor({ typeCode: 'G', magnitude: 3.4 })).toBe('galaxy');
    expect(profileFor({ typeCode: 'GPair', magnitude: null })).toBe('galaxy');
    expect(profileFor({ typeCode: 'Neb', magnitude: 4 })).toBe('brightNebula');
    expect(profileFor({ typeCode: 'PN', magnitude: null })).toBe('brightNebula');
    expect(profileFor({ typeCode: 'HII', magnitude: null })).toBe('faintNebula');
    expect(profileFor({ typeCode: 'DrkN', magnitude: null })).toBe('faintNebula');
    expect(profileFor({ typeCode: 'OCl', magnitude: 1.6 })).toBe('cluster');
    expect(profileFor({ typeCode: 'GCl', magnitude: 5.9 })).toBe('cluster');
    expect(profileFor({ typeCode: 'Other', magnitude: null })).toBe('standard');
    expect(profileFor(null)).toBe('standard');
  });

  it('shapes nothing for an object the catalog does not know, and only holds a burned core', () => {
    expect(STRETCH_PROFILES.standard).toEqual({ background: 0.12, blackSigma: 1.5, lift: 0, shoulder: 0, coreProtect: 0.5, coreCurve: true, coreDetail: 0.6 });
  });

  it('stays inside what the recipe accepts', () => {
    for (const p of Object.values(STRETCH_PROFILES)) {
      expect(RecipeSchema.safeParse({ stretch: { ...p, linked: false }, adjust: { brightness: 0, contrast: 0, saturation: 1 } }).success).toBe(true);
    }
  });
});

describe('a recipe saved before the shape existed', () => {
  it('opens with no lift and no shoulder', () => {
    const old = RecipeSchema.parse({ stretch: { background: 0.12, blackSigma: 1.5, linked: false }, adjust: { brightness: 0, contrast: 0, saturation: 1 } });
    expect(old.stretch).toMatchObject({ lift: 0, shoulder: 0 });
  });
});
