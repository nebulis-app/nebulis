import { describe, expect, it } from 'vitest';
import { hfrText } from '../../src/lib/frameReview/verdict';

const t = (key: string, opts?: Record<string, unknown>) => `${key} ${JSON.stringify(opts ?? {})}`;

describe('hfrText', () => {
  it('gives the HFR in camera pixels: the grid value times the binning', () => {
    expect(hfrText(t, { hfr: 1.2, sensor: { binning: 2 }, rig: { scale: null } })).toBe('observationDetail.frameList.hfr {"px":"2.40"}');
  });

  it('adds arcseconds from the grid scale when it is known', () => {
    expect(hfrText(t, { hfr: 1.5, sensor: { binning: 1 }, rig: { scale: 2 } }))
      .toBe('observationDetail.frameList.hfrArcsec {"px":"1.50","arcsec":"3.00"}');
  });

  it('says nothing for a frame measured before HFR was', () => {
    expect(hfrText(t, { hfr: undefined })).toBeNull();
    expect(hfrText(t, { hfr: null, sensor: { binning: 2 } })).toBeNull();
  });

  it('takes a missing sensor as unbinned', () => {
    expect(hfrText(t, { hfr: 2 })).toBe('observationDetail.frameList.hfr {"px":"2.00"}');
  });
});
