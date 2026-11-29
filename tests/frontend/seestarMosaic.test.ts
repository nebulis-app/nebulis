import { describe, expect, it } from 'vitest';
import { formatMosaicScale, mosaicScaleOf, scaledFieldDeg, snapMosaicScale } from '../../src/lib/seestarMosaic';

describe('Seestar native mosaic scale', () => {
  it('snaps to 0.1 steps inside 1.0 to 2.0', () => {
    expect(snapMosaicScale(1.14)).toBe(1.1);
    expect(snapMosaicScale(1.96)).toBe(2);
    expect(snapMosaicScale(3)).toBe(2);
    expect(snapMosaicScale(0.4)).toBe(1);
    expect(snapMosaicScale(Number.NaN)).toBe(1);
  });

  it('counts only a value above 1.0 as a mosaic', () => {
    expect(mosaicScaleOf(1)).toBeNull();
    expect(mosaicScaleOf(1.04)).toBeNull();
    expect(mosaicScaleOf(1.5)).toBe(1.5);
    expect(mosaicScaleOf(3)).toBe(2);
    expect(mosaicScaleOf('2')).toBeNull();
  });

  it('writes whole numbers without a decimal', () => {
    expect(formatMosaicScale(2)).toBe('2×');
    expect(formatMosaicScale(1.4)).toBe('1.4×');
  });

  it('scales the field in both directions and keeps its other values', () => {
    const fov = { widthDeg: 2.45, heightDeg: 1.38, arcsecPerPixel: 2.4 };
    const scaled = scaledFieldDeg(fov, 1.6);
    expect(scaled.widthDeg).toBeCloseTo(3.92, 5);
    expect(scaled.heightDeg).toBeCloseTo(2.208, 5);
    expect(scaled.arcsecPerPixel).toBe(2.4);
  });
});
