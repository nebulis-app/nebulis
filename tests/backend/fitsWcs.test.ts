import { describe, it, expect } from 'vitest';
import {
  parseRaToDegs,
  parseDecToDegs,
  headerNumber,
  readCdMatrix,
} from '../../server/lib/fitsWcs';

/**
 * The FITS header is the only contract Nebulis shares with capture software it
 * has never seen, so these tests are written per-writer-convention rather than
 * per-function: each case is a spelling some real program emits.
 */

describe('parseRaToDegs', () => {
  // 18h 18m 48s = 274.7 deg. Every one of these spellings appears in the wild.
  it('reads space-separated sexagesimal hours (OBJCTRA: MaxIm DL, TheSkyX, APT, SGP)', () => {
    expect(parseRaToDegs('18 18 48.00')).toBeCloseTo(274.7, 4);
  });

  it('reads colon-separated sexagesimal hours', () => {
    expect(parseRaToDegs('18:18:48.00')).toBeCloseTo(274.7, 4);
  });

  it('reads h/m/s letters', () => {
    expect(parseRaToDegs('18h18m48.0s')).toBeCloseTo(274.7, 4);
    expect(parseRaToDegs('18h 18m 48.0s')).toBeCloseTo(274.7, 4);
  });

  it('reads a bare decimal as degrees, not as hours', () => {
    // The regression this guards: treating '274.700' as 274h would give 4120°.
    expect(parseRaToDegs('274.700')).toBeCloseTo(274.7, 4);
    expect(parseRaToDegs('0')).toBe(0);
  });

  it('tolerates a missing seconds field', () => {
    expect(parseRaToDegs('18 18')).toBeCloseTo(274.5, 4);
  });

  it('normalizes into [0, 360)', () => {
    expect(parseRaToDegs('23 59 59')).toBeGreaterThanOrEqual(0);
    expect(parseRaToDegs('23 59 59')).toBeLessThan(360);
  });

  it('answers 0 for unparseable text rather than NaN', () => {
    // NaN would poison every angular-distance comparison into `false`, so a bad
    // header would silently pass filters instead of failing them.
    expect(parseRaToDegs('not a coordinate')).toBe(0);
  });

  describe('decimal RA from an hours keyword (OBJCTRA)', () => {
    // OBJCTRA is sexagesimal HOURS by the FITS standard, so a bare decimal there
    // is hours too. Reading '18.5' as 18.5 degrees instead of 277.5 is the same
    // 259-degree class of error the sexagesimal fix above exists to prevent; the
    // caller has to say which keyword the value came from.
    it('reads a decimal OBJCTRA as hours', () => {
      expect(parseRaToDegs('18.5', { decimalIsHours: true })).toBeCloseTo(277.5, 6);
      expect(parseRaToDegs('0.5', { decimalIsHours: true })).toBeCloseTo(7.5, 6);
      // 00h42m44s (M31) written as decimal hours.
      expect(parseRaToDegs('0.7122', { decimalIsHours: true })).toBeCloseTo(10.683, 3);
    });

    it('still reads a decimal CRVAL1 (or default) as degrees', () => {
      expect(parseRaToDegs('274.700')).toBeCloseTo(274.7, 4);
      expect(parseRaToDegs('18.5')).toBeCloseTo(18.5, 6);
    });

    it('falls back to degrees when an hours keyword clearly holds degrees', () => {
      // A writer that put degrees into OBJCTRA still reads correctly: 274.7
      // cannot be hours.
      expect(parseRaToDegs('274.700', { decimalIsHours: true })).toBeCloseTo(274.7, 4);
    });

    it('keeps sexagesimal OBJCTRA at 15 degrees per hour', () => {
      expect(parseRaToDegs('18 18 48.00', { decimalIsHours: true })).toBeCloseTo(274.7, 4);
    });
  });
});

describe('parseDecToDegs', () => {
  it('reads space-separated sexagesimal degrees and keeps the arcminutes', () => {
    // The old parser returned -13 here: an 0.82 deg error, wider than most FOVs.
    expect(parseDecToDegs('-13 49 00.0')).toBeCloseTo(-13.81667, 4);
  });

  it('applies the sign to all three components, not just the degrees', () => {
    expect(parseDecToDegs('-13 49 30')).toBeCloseTo(-13.825, 4);
    expect(parseDecToDegs('+22 00 52.0')).toBeCloseTo(22.01444, 4);
  });

  it('reads colon-separated and symbol-separated forms', () => {
    expect(parseDecToDegs('-13:49:00')).toBeCloseTo(-13.81667, 4);
    expect(parseDecToDegs('22° 00′ 52.0″')).toBeCloseTo(22.01444, 4);
  });

  it('reads a bare decimal as degrees', () => {
    expect(parseDecToDegs('-13.8167')).toBeCloseTo(-13.8167, 4);
  });
});

describe('headerNumber', () => {
  it('reads a numeric card', () => {
    expect(headerNumber({ EXPTIME: 10 }, 'EXPTIME')).toBe(10);
  });

  it('reads a QUOTED numeric card', () => {
    // parseFitsHeader returns a string for any quoted card. A strict
    // `typeof === 'number'` test reported EXPTIME as a missing header and
    // skipped identification entirely.
    expect(headerNumber({ EXPTIME: '10.0' }, 'EXPTIME')).toBe(10);
  });

  it('falls through key aliases in order', () => {
    expect(headerNumber({ EXPOSURE: 30 }, 'EXPTIME', 'EXPOSURE', 'EXP')).toBe(30);
  });

  it('is undefined for absent, non-numeric, and non-finite values', () => {
    expect(headerNumber({}, 'EXPTIME')).toBeUndefined();
    expect(headerNumber({ EXPTIME: 'Light' }, 'EXPTIME')).toBeUndefined();
    expect(headerNumber({ EXPTIME: Infinity }, 'EXPTIME')).toBeUndefined();
  });
});

describe('readCdMatrix', () => {
  it('reads a full CD matrix', () => {
    const cd = readCdMatrix({ CD1_1: -0.001, CD1_2: 0, CD2_1: 0, CD2_2: 0.001 });
    expect(cd).toEqual({ cd11: -0.001, cd12: 0, cd21: 0, cd22: 0.001 });
  });

  it('defaults omitted off-diagonal elements to zero', () => {
    // WCS lets a zero CDi_j be omitted. Requiring all four treated the common
    // unrotated solution as "no WCS at all" and silently dropped both the
    // trail-angle filter and the sensor rotation.
    expect(readCdMatrix({ CD1_1: -0.001, CD2_2: 0.001 }))
      .toEqual({ cd11: -0.001, cd12: 0, cd21: 0, cd22: 0.001 });
  });

  it('rejects a degenerate matrix rather than reporting a rotation of zero', () => {
    expect(readCdMatrix({ CD1_1: 0, CD2_2: 0 })).toBeNull();
    expect(readCdMatrix({ CD1_2: 0.001, CD2_1: 0.001, CD1_1: 0.001, CD2_2: 0.001 })).toBeNull();
  });

  it('falls back to the CDELT + CROTA2 convention', () => {
    const cd = readCdMatrix({ CDELT1: -0.001, CDELT2: 0.001, CROTA2: 0 });
    expect(cd).not.toBeNull();
    expect(cd!.cd11).toBeCloseTo(-0.001, 9);
    expect(cd!.cd22).toBeCloseTo(0.001, 9);
    expect(cd!.cd12).toBeCloseTo(0, 9);
    expect(cd!.cd21).toBeCloseTo(0, 9);
  });

  it('applies CROTA2 rotation in the CDELT fallback', () => {
    const cd = readCdMatrix({ CDELT1: 0.001, CDELT2: 0.001, CROTA2: 90 })!;
    expect(cd.cd11).toBeCloseTo(0, 9);
    expect(cd.cd21).toBeCloseTo(0.001, 9);
  });

  it('prefers an explicit CD matrix over CDELT when both are present', () => {
    const cd = readCdMatrix({ CD1_1: -0.002, CD2_2: 0.002, CDELT1: -0.001, CDELT2: 0.001 })!;
    expect(cd.cd11).toBe(-0.002);
  });

  it('is null when the header carries no WCS at all', () => {
    expect(readCdMatrix({ NAXIS1: 1920 })).toBeNull();
  });
});
