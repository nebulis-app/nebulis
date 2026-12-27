import { describe, expect, it } from 'vitest';
import { toolWork } from '../../src/components/processing/compare';
import type { Recipe } from '../../src/lib/api/imageEdits';

const plain: Recipe = {
  crop: null, background: null, color: null, stars: null, sharpen: null, denoise: null,
  stretch: { background: 0.12, blackSigma: 1.5, linked: false, lift: 0, shoulder: 0, coreProtect: 0, coreCurve: true, coreDetail: 0 },
  adjust: { brightness: 0, contrast: 0, saturation: 1, localContrast: 0, veil: 0, skyCut: 0, skyDark: 0, starColor: 0, gasColor: 0 },
};
const crop = { left: 0.1, top: 0, right: 0, bottom: 0 };
const graxpert: Recipe = { ...plain, background: { method: 'graxpert', smoothing: 0 } };

describe('what a recipe asks of GraXpert and StarNet', () => {
  it('is nothing for the built-in steps, whatever else changes', () => {
    expect(toolWork(plain)).toBeNull();
    expect(toolWork({ ...plain, crop, background: { method: 'native', smoothing: 0 }, denoise: { method: 'native', strength: 1, sky: 0 } })).toBeNull();
    expect(toolWork({ ...plain, denoise: { method: 'graxpert', strength: 0, sky: 0 } })).toBeNull();
  });

  it('stays the same while only the look changes, so moving a slider starts nothing', () => {
    expect(toolWork({ ...graxpert, adjust: { ...plain.adjust, brightness: 0.4 }, sharpen: { objects: 1, stars: 0 } })).toBe(toolWork(graxpert));
    const denoised = (strength: number): Recipe => ({ ...plain, denoise: { method: 'graxpert', strength } });
    expect(toolWork(denoised(0.9))).toBe(toolWork(denoised(0.5)));
  });

  it('changes with what the result depends on', () => {
    expect(toolWork({ ...graxpert, crop })).not.toBe(toolWork(graxpert));
    expect(toolWork({ ...graxpert, denoise: { method: 'graxpert', strength: 0.5, sky: 0 } })).not.toBe(toolWork(graxpert));
  });
});
