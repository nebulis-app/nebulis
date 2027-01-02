// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { openingStep, rememberStep } from '../../src/components/processing/lastStep';
import { plainAdjust } from '../../src/components/processing/compare';
import type { Recipe } from '../../src/lib/api/imageEdits';

const fresh: Recipe = { crop: null, background: null, color: null, sharpen: null, denoise: null, stars: null, stretch: null, adjust: { ...plainAdjust, skyCut: 0.2 } };
const picture = (recipe: Partial<Recipe> = {}, linear = true) => ({ imageId: 'a', linear, color: true, recipe: { ...fresh, ...recipe } });
const denoise = { method: 'native' as const, strength: 0.6, sky: 0 };

describe('the step a picture opens on', () => {
  beforeEach(() => localStorage.clear());

  it('is Crop for a picture nobody has worked on', () => expect(openingStep(picture())).toBe('crop'));

  it('is the step it was left on, each picture its own', () => {
    rememberStep('a', 'color');
    rememberStep('b', 'stretch');
    rememberStep('a', 'sharpen');
    expect(openingStep(picture({ denoise }))).toBe('sharpen');
  });

  it('is the last finished step for a picture processed before steps were remembered', () => {
    expect(openingStep(picture({ denoise }))).toBe('adjust');
    expect(openingStep(picture({ denoise, adjust: plainAdjust }))).toBe('denoise');
  });

  it('ignores a step the picture does not have, and a broken setting', () => {
    rememberStep('a', 'stretch');
    expect(openingStep(picture({}, false))).toBe('crop');
    localStorage.setItem('nebulis-edit-last-steps', '{nope');
    expect(openingStep(picture())).toBe('crop');
  });
});
