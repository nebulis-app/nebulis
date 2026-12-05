import { describe, it, expect } from 'vitest';
import type { TFunction } from 'i18next';
import en from '../../src/locales/en/library.json';
import { describeNearest, needRig, needSettings } from '../../src/lib/calibrationDiff';
import type { CalibrationNeed } from '../../src/lib/api/library';

/** The English strings, filled in the way i18next does: enough to read the sentences the page shows. */
const t = ((key: string, vars: Record<string, string | number> = {}) => {
  const path = key.split('.');
  let node: unknown = en;
  for (const p of path) node = (node as Record<string, unknown>)[p];
  return String(node).replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars[k]));
}) as unknown as TFunction;

const need = (over: Partial<CalibrationNeed>): CalibrationNeed => ({
  kind: 'dark', camera: 'ZWO ASI2600MM Pro', telescope: null, focalLengthMm: null, binning: 1, exposureSec: 300, gain: 100,
  offset: 50, sensorTempC: -10, filter: null, cameraAngleDeg: null, nights: [], frames: 0, ...over,
});

describe('calibration wording', () => {
  it('says what keeps the closest set out, with real minus signs on temperatures', () => {
    expect(describeNearest({ bundle: 'Darks_300s', differs: [{ field: 'gain', light: 100, set: 120 }, { field: 'temperature', light: -10.2, set: -20 }] }, t))
      .toBe('Closest in the library: Darks_300s (gain 120 instead of 100, −20 °C instead of −10.2 °C)');
    expect(describeNearest({ bundle: 'Flats_Ha', differs: [{ field: 'focalLength', light: 600, set: null }] }, t))
      .toBe('Closest in the library: Flats_Ha (? mm instead of 600 mm)');
  });

  it('lists a set\'s settings in the order a capture app asks for them, and its rig', () => {
    expect(needSettings(need({}), t)).toEqual(['300 s', 'gain 100', 'offset 50', '−10 °C']);
    const flat = need({ kind: 'flat', filter: 'Ha', cameraAngleDeg: 90, exposureSec: null, gain: null, offset: null, sensorTempC: null, binning: 2, telescope: 'Askar 103', focalLengthMm: 700 });
    expect(needSettings(flat, t)).toEqual(['filter Ha', '90°', 'bin 2']);
    expect(needRig(flat)).toBe('ZWO ASI2600MM Pro · Askar 103 · 700 mm');
    expect(needRig(need({ telescope: 'Askar 103' }))).toBe('ZWO ASI2600MM Pro');
  });
});
