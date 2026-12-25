/**
 * What Auto process does, in the order it does it: the picture it starts from, then one step at a time, so the page can
 * show the picture improving. Either look ends at the server's recipe for it, with the owner's choice of program.
 */
import type { ImageEdit, Recipe } from '../../lib/api/imageEdits';

export type AutoMethod = 'graxpert' | 'native';
export type AutoLook = 'natural' | 'vivid';
export interface AutoStage { id: 'crop' | 'background' | 'color' | 'denoise' | 'sharpen' | 'stretch'; apply: (recipe: Recipe) => Recipe }

/** The denoise strengths of Natural's two ways, and of GraXpert in either look. Vivid's built-in strength is the server's. */
const GRAXPERT_STRENGTH = 0.5, NATIVE_STRENGTH = 0.6;

/** What every picture opens with (the server's `openingRecipe`), whatever the look's own saturation is. */
const OPENING_SATURATION = 1;

export function autoPlan(edit: Pick<ImageEdit, 'autoRecipe' | 'vividRecipe'>, look: AutoLook, uses: AutoMethod, now: Recipe['adjust'], catalog: [number, 1, number] | null): { start: Recipe; stages: AutoStage[] } {
  const auto = look === 'vivid' ? edit.vividRecipe : edit.autoRecipe;
  // Saturation is the owner's to set, except where it is still what the picture opened with or Vivid's from an earlier run.
  const untouched = now.saturation === OPENING_SATURATION || now.saturation === edit.vividRecipe.adjust.saturation;
  const saturation = look === 'vivid' || untouched ? auto.adjust.saturation : now.saturation;
  const { localContrast, veil, skyCut, skyDark, starColor, gasColor } = auto.adjust;
  const strength = uses === 'graxpert' ? GRAXPERT_STRENGTH : look === 'vivid' ? auto.denoise?.strength ?? NATIVE_STRENGTH : NATIVE_STRENGTH;

  const stages: AutoStage[] = [];
  const { crop, background, color, denoise, sharpen, stretch, stars } = auto;
  if (crop) stages.push({ id: 'crop', apply: r => ({ ...r, crop }) });
  if (background) stages.push({ id: 'background', apply: r => ({ ...r, background: { ...background, method: uses } }) });
  if (color) stages.push({ id: 'color', apply: r => ({ ...r, color: { ...color, catalog } }) });
  if (denoise) stages.push({ id: 'denoise', apply: r => ({ ...r, denoise: { ...denoise, method: uses, strength } }) });
  // Sharpen after the denoise: it is the slow one, and every change to a step before it would run it again.
  if (sharpen) stages.push({ id: 'sharpen', apply: r => ({ ...r, sharpen }) });
  if (stretch) stages.push({ id: 'stretch', apply: r => ({ ...r, stretch, stars }) });

  const start: Recipe = {
    ...auto, adjust: { ...now, saturation, localContrast, veil, skyCut, skyDark, starColor, gasColor },
    crop: null, background: null, color: null, denoise: null, sharpen: null, stars: null, stretch: stretch && { ...stretch, linked: false },
  };
  return { start, stages };
}
