/**
 * What Auto process does, in the order it does it: the picture it starts from, then one step at a time, so the page can
 * show the picture improving. Either look ends at the server's recipe for it, with the owner's choice of program.
 */
import type { ImageEdit, Recipe } from '../../lib/api/imageEdits';

export type AutoMethod = 'graxpert' | 'native';
export type AutoLook = 'natural' | 'vivid';
export type AutoStepId = 'crop' | 'background' | 'color' | 'sharpen' | 'denoise' | 'stars' | 'stretch' | 'adjust';
/** One change to the picture, and the steps of the list it finishes, in the list's order. */
export interface AutoStage { ids: AutoStepId[]; apply: (recipe: Recipe) => Recipe }

/** The denoise strengths of Natural's two ways, and of GraXpert in either look. Vivid's built-in strength is the server's. */
const GRAXPERT_STRENGTH = 0.5, NATIVE_STRENGTH = 0.6;

/** What every picture opens with (the server's `openingRecipe`), whatever the look's own saturation is. */
const OPENING_SATURATION = 1;

/**
 * The look and method a recipe was made with, read from its own numbers, so it holds after a reload, an undo or a few sliders
 * moved by hand: the look whose settings it shares more of. Null where the recipe does not tell.
 */
export function madeWith(recipe: Recipe, { autoRecipe, vividRecipe }: Pick<ImageEdit, 'autoRecipe' | 'vividRecipe'>): { look: AutoLook | null; method: AutoMethod | null } {
  const numbers = (r: Recipe): Record<string, unknown> => ({ ...r.stretch, ...r.adjust, objects: r.sharpen?.objects, stars: r.sharpen?.stars });
  const [own, natural, vivid] = [recipe, autoRecipe, vividRecipe].map(numbers);
  const telling = Object.keys(own).filter(key => natural[key] !== vivid[key]);
  const shared = (look: Record<string, unknown>) => telling.filter(key => own[key] === look[key]).length;
  const lead = shared(vivid) - shared(natural);
  return { look: lead > 0 ? 'vivid' : lead < 0 ? 'natural' : null, method: recipe.background?.method ?? recipe.denoise?.method ?? null };
}

export function autoPlan(edit: Pick<ImageEdit, 'autoRecipe' | 'vividRecipe'>, look: AutoLook, uses: AutoMethod, now: Recipe['adjust'], catalog: [number, 1, number] | null): { start: Recipe; stages: AutoStage[] } {
  const auto = look === 'vivid' ? edit.vividRecipe : edit.autoRecipe;
  // Saturation is the owner's to set, except where it is still what the picture opened with or Vivid's from an earlier run.
  const untouched = now.saturation === OPENING_SATURATION || now.saturation === edit.vividRecipe.adjust.saturation;
  const saturation = look === 'vivid' || untouched ? auto.adjust.saturation : now.saturation;
  const { localContrast, veil, skyCut, skyDark, starColor, gasColor } = auto.adjust;
  const strength = uses === 'graxpert' ? GRAXPERT_STRENGTH : look === 'vivid' ? auto.denoise?.strength ?? NATIVE_STRENGTH : NATIVE_STRENGTH;

  const stages: AutoStage[] = [];
  const { crop, background, color, denoise, sharpen, stretch, stars } = auto;
  if (crop) stages.push({ ids: ['crop'], apply: r => ({ ...r, crop }) });
  if (background) stages.push({ ids: ['background'], apply: r => ({ ...r, background: { ...background, method: uses } }) });
  if (color) stages.push({ ids: ['color'], apply: r => ({ ...r, color: { ...color, catalog } }) });
  // Sharpen and denoise go in together: adding one after the other would do the slow work twice.
  if (sharpen || denoise) stages.push({
    ids: [...(sharpen ? ['sharpen' as const] : []), ...(denoise ? ['denoise' as const] : [])],
    apply: r => ({ ...r, ...(sharpen && { sharpen }), ...(denoise && { denoise: { ...denoise, method: uses, strength } }) }),
  });
  // The stars and Adjust show once the stretch does, so they are ticked with it.
  if (stretch) stages.push({
    ids: [...(stars || starColor > 0 ? ['stars' as const] : []), 'stretch', 'adjust'],
    apply: r => ({ ...r, stretch, stars }),
  });

  const start: Recipe = {
    ...auto, adjust: { ...now, saturation, localContrast, veil, skyCut, skyDark, starColor, gasColor },
    crop: null, background: null, color: null, denoise: null, sharpen: null, stars: null, stretch: stretch && { ...stretch, linked: false },
  };
  return { start, stages };
}
