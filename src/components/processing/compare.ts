import type { ImageEdit, Recipe } from '../../lib/api/imageEdits';

/** The steps that can be left out on their own to see what they do. */
export type ComparableStep = 'background' | 'color' | 'sharpen' | 'denoise' | 'stars' | 'stretch' | 'adjust';

/** Every Adjust slider where it changes nothing. */
export const plainAdjust: Recipe['adjust'] = { brightness: 0, contrast: 0, saturation: 1, localContrast: 0, veil: 0, skyCut: 0, skyDark: 0, starColor: 0, gasColor: 0 };
/** A value as text, its fields in one order whoever wrote them: the server sends a recipe back in its schema's order, and the page builds one in another. */
export const textOf = (value: unknown): string => JSON.stringify(value, (_, v: unknown) =>
  (v !== null && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
export const same = (a: unknown, b: unknown) => a === b || textOf(a) === textOf(b);

/** The picture as it was before any step, cropped the same way so the two line up. */
export function untouched(edit: ImageEdit, crop: Recipe['crop']): Recipe {
  return {
    crop, background: null, color: null, stars: null, sharpen: null, denoise: null,
    stretch: edit.linear ? { background: 0.12, blackSigma: 1.5, linked: false, lift: 0, shoulder: 0, coreProtect: 0, coreCurve: true, coreDetail: 0 } : null,
    adjust: plainAdjust,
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
    case 'sharpen': return recipe.sharpen && { ...recipe, sharpen: null };
    case 'denoise': return recipe.denoise && { ...recipe, denoise: null };
    case 'stretch': return recipe.stretch && !same(recipe.stretch, auto.stretch) ? { ...recipe, stretch: auto.stretch } : null;
    case 'stars': return recipe.stars || recipe.adjust.starColor !== 0
      ? { ...recipe, stars: null, adjust: { ...recipe.adjust, starColor: 0 } } : null;
    case 'adjust': {
      // Fix star colors is the Stars step's, so it stays.
      const plain = { ...plainAdjust, starColor: recipe.adjust.starColor };
      return same(recipe.adjust, plain) ? null : { ...recipe, adjust: plain };
    }
  }
}

/** What a recipe asks of GraXpert and StarNet, with everything their results depend on. Null when it uses neither. */
export function toolWork({ crop, background, color, denoise, stars }: Recipe): string | null {
  const graxBackground = background?.method === 'graxpert';
  const graxDenoise = denoise?.method === 'graxpert' && denoise.strength > 0;
  const starnet = stars?.method === 'starnet' && (stars.reduce > 0 || stars.putBack !== null);
  if (!graxBackground && !graxDenoise && !starnet) return null;
  return textOf([crop, background, graxDenoise, starnet && color]);
}

/** A picture to see in place of the processed one, or beside it, and what to call it. */
export interface Before { recipe: Recipe; label: string; alt: string }

/** Which of the two is being held: the original, or the picture without the current step. */
export type Holding = 'original' | 'step' | null;
