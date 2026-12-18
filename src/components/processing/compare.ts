import type { ImageEdit, Recipe } from '../../lib/api/imageEdits';

/** The steps that can be left out on their own to see what they do. */
export type ComparableStep = 'background' | 'color' | 'denoise' | 'stretch' | 'adjust';

const NEUTRAL: Recipe['adjust'] = { brightness: 0, contrast: 0, saturation: 1 };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The picture as it was before any step, cropped the same way so the two line up. */
export function untouched(edit: ImageEdit, crop: Recipe['crop']): Recipe {
  return {
    crop, background: null, color: null, denoise: null,
    stretch: edit.linear ? { background: 0.12, blackSigma: 1.5, linked: false } : null,
    adjust: NEUTRAL,
  };
}

/**
 * The recipe with one step left out and everything else as set, or null when that step changes nothing. A linear picture
 * with no stretch is black, so the stretch is compared with Auto's instead.
 */
export function withoutStep(recipe: Recipe, step: ComparableStep, auto: Recipe): Recipe | null {
  switch (step) {
    case 'background': return recipe.background && { ...recipe, background: null };
    case 'color': return recipe.color && { ...recipe, color: null, stretch: recipe.stretch && { ...recipe.stretch, linked: false } };
    case 'denoise': return recipe.denoise && { ...recipe, denoise: null };
    case 'stretch': return recipe.stretch && !same(recipe.stretch, auto.stretch) ? { ...recipe, stretch: auto.stretch } : null;
    case 'adjust': return same(recipe.adjust, NEUTRAL) ? null : { ...recipe, adjust: NEUTRAL };
  }
}

/** A picture to see in place of the processed one, or beside it, and what to call it. */
export interface Before { recipe: Recipe; label: string; alt: string }

/** Which of the two is being held: the original, or the picture without the current step. */
export type Holding = 'original' | 'step' | null;
