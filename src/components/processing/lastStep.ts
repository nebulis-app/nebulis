/**
 * The step each picture was left on, so Process opens there again. One setting holds them all, newest last, and it follows
 * the user as the picture's own settings do.
 */
import type { ImageEdit } from '../../lib/api/imageEdits';
import { setUiSetting } from '../../lib/uiSettings';
import { plainAdjust, same } from './compare';

const STEPS = ['crop', 'background', 'color', 'sharpen', 'denoise', 'stars', 'stretch', 'adjust', 'export'] as const;
export type Step = typeof STEPS[number];

const LAST_STEPS_KEY = 'nebulis-edit-last-steps';
/** Pictures remembered: well inside what the server takes for one setting. */
const MOST = 100;

function readAll(): [string, string][] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(LAST_STEPS_KEY) ?? '[]');
    return Array.isArray(stored) ? stored.filter((e): e is [string, string] => Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'string') : [];
  } catch { return []; }
}

export function rememberStep(imageId: string, step: Step): void {
  setUiSetting(LAST_STEPS_KEY, JSON.stringify([...readAll().filter(([id]) => id !== imageId), [imageId, step]].slice(-MOST)));
}

/** Whether the picture has this step: one that is not linear has only some of them. */
function has(edit: Pick<ImageEdit, 'linear' | 'color'>, step: Step): boolean {
  if (step === 'crop' || step === 'adjust' || step === 'export') return true;
  if (step === 'stars') return edit.linear || edit.color;
  return edit.linear && (step !== 'color' || edit.color);
}

/** Where a picture opens: the step it was left on, else the last one that is done, else Crop for a picture not worked on yet. */
export function openingStep(edit: Pick<ImageEdit, 'imageId' | 'linear' | 'color' | 'recipe'>): Step {
  const left = readAll().find(([id]) => id === edit.imageId)?.[1];
  const step = STEPS.find(s => s === left);
  if (step && has(edit, step)) return step;

  const { background, color, sharpen, denoise, stars, adjust } = edit.recipe;
  // A new picture may open with a crop, a stretch and some Adjust numbers of its own, so those alone are not work.
  if (!(background || color || sharpen || denoise || stars)) return 'crop';
  if (!same(adjust, { ...plainAdjust, starColor: adjust.starColor })) return 'adjust';
  return stars ? 'stars' : denoise ? 'denoise' : sharpen ? 'sharpen' : color ? 'color' : 'background';
}
