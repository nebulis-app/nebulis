/**
 * What the picture looks like after each step, as small center cuts for the step list. Made from a reduced copy, so it is
 * quick and only near enough: a tool's background is shown with the built-in one. Runs in a stacking worker.
 */
import { prepare, render, type LinearImage, type Rendered } from './pipeline.js';
import type { Recipe } from './schemas.js';

export const STAGES = ['crop', 'background', 'color', 'denoise', 'stretch', 'adjust'] as const;
export type Stage = typeof STAGES[number];

/** The middle of the picture, four wide by three high. */
const CUT = { x: 0.3, width: 0.4 };

export function stages(small: LinearImage, recipe: Recipe): Record<Stage, Rendered> {
  const plain = { background: 0.12, blackSigma: 1.5, linked: false };
  const neutral = { brightness: 0, contrast: 0, saturation: 1 };
  let so: Recipe = { crop: recipe.crop, background: null, color: null, denoise: null, stretch: recipe.stretch && plain, adjust: neutral };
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
    denoise: shot({ denoise: recipe.denoise && { ...recipe.denoise, method: 'native' } }),
    stretch: shot({ stretch: recipe.stretch }),
    adjust: shot({ adjust: recipe.adjust }),
  };
}
