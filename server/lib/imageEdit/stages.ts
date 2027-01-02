/**
 * What the picture looks like after each step, as small center cuts for the step list. Made from a reduced copy, so it is
 * quick and only near enough: a tool's background is shown with the built-in one. Runs in a stacking worker.
 */
import { prepare, render, type LinearImage, type Rendered } from './pipeline.js';
import type { Recipe } from './schemas.js';
import { STRETCH_PROFILES } from './stretchProfile.js';

export const STAGES = ['crop', 'background', 'color', 'sharpen', 'denoise', 'stars', 'stretch', 'adjust'] as const;
export type Stage = typeof STAGES[number];

/** The middle of the picture, four wide by three high. */
const CUT = { x: 0.3, width: 0.4 };

export function stages(small: LinearImage, recipe: Recipe): Record<Stage, Rendered> {
  const plain = { ...STRETCH_PROFILES.standard, linked: false, coreProtect: 0, coreDetail: 0 };
  const neutral = { brightness: 0, contrast: 0, saturation: 1, localContrast: 0, veil: 0, skyCut: 0, skyDark: 0, starColor: 0, gasColor: 0 };
  let so: Recipe = { crop: recipe.crop, background: null, color: null, stars: null, sharpen: null, denoise: null, stretch: recipe.stretch && plain, adjust: neutral };
  const shot = (next: Partial<Recipe>): Rendered => {
    so = { ...so, ...next };
    const picture = prepare(small, so);
    const height = Math.min(1, (CUT.width * picture.width * 0.75) / picture.height);
    return render(picture, so, 240, { x: CUT.x, width: CUT.width, y: (1 - height) / 2, height });
  };
  return {
    crop: shot({}),
    background: shot({ background: recipe.background && { ...recipe.background, method: 'native' } }),
    color: shot({ color: recipe.color, stretch: so.stretch && { ...so.stretch, linked: !!recipe.color } }),
    sharpen: shot({ sharpen: recipe.sharpen }),
    denoise: shot({ denoise: recipe.denoise && { ...recipe.denoise, method: 'native' } }),
    // The built-in reduction stands in for StarNet's here too.
    stars: shot({ stars: recipe.stars && { ...recipe.stars, method: 'native', putBack: null }, adjust: { ...neutral, starColor: recipe.adjust.starColor } }),
    stretch: shot({ stretch: recipe.stretch }),
    adjust: shot({ adjust: recipe.adjust }),
  };
}
