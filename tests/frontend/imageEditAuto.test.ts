import { describe, expect, it } from 'vitest';
import { autoPlan, madeWith } from '../../src/components/processing/autoPlan';
import type { Recipe } from '../../src/lib/api/imageEdits';

const autoRecipe: Recipe = {
  crop: null, background: { method: 'graxpert', smoothing: 0 },
  color: { neutralSky: true, starBalance: true, greenCast: true, greenFull: false, catalog: null },
  stars: null, sharpen: { objects: 0.5, stars: 0.5 }, denoise: { method: 'graxpert', strength: 0.5, sky: 0 },
  stretch: { background: 0.12, blackSigma: 1.5, linked: true, lift: 0, shoulder: 0, coreProtect: 0, coreCurve: true, coreDetail: 0 },
  adjust: { brightness: 0, contrast: 0, saturation: 1, localContrast: 0.3, veil: 0, skyCut: 0, skyDark: 0, starColor: 0, gasColor: 0 },
};
const vividRecipe: Recipe = {
  ...autoRecipe,
  stars: { reduce: 0.35, method: 'native', putBack: null }, sharpen: { objects: 0.8, stars: 0.2 },
  denoise: { method: 'native', strength: 0.75, sky: 0 },
  stretch: { ...autoRecipe.stretch!, coreProtect: 0.85, coreCurve: true, coreDetail: 0 },
  adjust: { ...autoRecipe.adjust, saturation: 1.6, skyCut: 0, skyDark: 1, starColor: 1, gasColor: 1 },
};
const edit = { autoRecipe, vividRecipe };
const finished = (look: 'natural' | 'vivid', uses: 'graxpert' | 'native', now = autoRecipe.adjust) => {
  const plan = autoPlan(edit, look, uses, now, null);
  return plan.stages.reduce((recipe, stage) => stage.apply(recipe), plan.start);
};

describe('Auto process', () => {
  it('tells from the settings which look and method made them, even with a few changed by hand', () => {
    for (const look of ['natural', 'vivid'] as const) for (const method of ['graxpert', 'native'] as const) {
      const made = finished(look, method);
      expect(madeWith(made, edit)).toEqual({ look, method });
      expect(madeWith({ ...made, adjust: { ...made.adjust, saturation: 1.2, brightness: 0.3 } }, edit)).toEqual({ look, method });
    }
    expect(madeWith(autoRecipe, { autoRecipe, vividRecipe: autoRecipe }).look).toBeNull();
  });

  it('ends at the Vivid recipe for the Vivid look', () => {
    expect(finished('vivid', 'native')).toEqual({ ...vividRecipe, background: { method: 'native', smoothing: 0 } });
  });

  it('runs GraXpert at its own strength when it was chosen', () => {
    expect(finished('vivid', 'graxpert').denoise).toEqual({ method: 'graxpert', strength: 0.5, sky: 0 });
  });

  it('gives the built-in denoise the natural strength', () => {
    expect(finished('natural', 'native').denoise).toEqual({ method: 'native', strength: 0.6, sky: 0 });
  });

  it('takes Vivid back off when Natural follows it', () => {
    const after = finished('natural', 'graxpert', vividRecipe.adjust);
    expect(after).toEqual(autoRecipe);
  });

  it('keeps the brightness, contrast and saturation the owner set', () => {
    const after = finished('natural', 'graxpert', { ...autoRecipe.adjust, brightness: 0.2, saturation: 1.2 });
    expect([after.adjust.brightness, after.adjust.saturation]).toEqual([0.2, 1.2]);
  });

  it('gives a galaxy its own saturation although every picture opens at 100%', () => {
    const galaxy = { ...edit, autoRecipe: { ...autoRecipe, adjust: { ...autoRecipe.adjust, saturation: 0.75 } } };
    const after = (saturation: number) => autoPlan(galaxy, 'natural', 'native', { ...autoRecipe.adjust, saturation }, null).start.adjust.saturation;
    expect([after(1), after(0.75), after(1.6), after(0.9)]).toEqual([0.75, 0.75, 0.75, 0.9]);
  });

  it('lists the steps in the order of the step list, and does the sharpen and denoise as one', () => {
    const { stages } = autoPlan(edit, 'vivid', 'native', autoRecipe.adjust, null);
    expect(stages.map(s => s.ids)).toEqual([['background'], ['color'], ['sharpen', 'denoise'], ['stars', 'stretch', 'adjust']]);
  });
});
