import { describe, it, expect } from 'vitest';
import { parseRaHours, parseDecDegrees, formatRaHms, formatDecDms } from '../../src/lib/seestarCoords';

describe('parseRaHours', () => {
  it('reads the catalog notation', () => {
    expect(parseRaHours('05h 35m 16.5s')).toBeCloseTo(5 + 35 / 60 + 16.5 / 3600, 9);
  });
  it('reads colon, space and decimal forms', () => {
    expect(parseRaHours('5:35:16.5')).toBeCloseTo(5.587917, 5);
    expect(parseRaHours('5 35')).toBeCloseTo(5.583333, 5);
    expect(parseRaHours('5.5')).toBe(5.5);
  });
  it('rejects out-of-range and junk input', () => {
    expect(parseRaHours('24')).toBeNull();
    expect(parseRaHours('5h 61m')).toBeNull();
    expect(parseRaHours('')).toBeNull();
    expect(parseRaHours('abc')).toBeNull();
    expect(parseRaHours('1 2 3 4')).toBeNull();
  });
});

describe('parseDecDegrees', () => {
  it('reads the catalog notation including the sign on a zero-degree value', () => {
    expect(parseDecDegrees('-05° 23′ 23″')).toBeCloseTo(-(5 + 23 / 60 + 23 / 3600), 9);
    expect(parseDecDegrees('-00° 30′ 00″')).toBeCloseTo(-0.5, 9);
    expect(parseDecDegrees('+41° 16′ 09″')).toBeCloseTo(41.269167, 5);
  });
  it('reads decimals and a unicode minus', () => {
    expect(parseDecDegrees('-90')).toBe(-90);
    expect(parseDecDegrees('−12.5')).toBe(-12.5);
    expect(parseDecDegrees('22.25')).toBe(22.25);
  });
  it('rejects out-of-range and junk input', () => {
    expect(parseDecDegrees('91')).toBeNull();
    expect(parseDecDegrees('-90 0 1')).toBeNull();
    expect(parseDecDegrees('10 75')).toBeNull();
    expect(parseDecDegrees('north')).toBeNull();
  });
});

describe('formatters', () => {
  it('round-trips with the parsers', () => {
    expect(formatRaHms(5.587917)).toBe('05h 35m 16.5s');
    expect(formatRaHms(24)).toBe('00h 00m 00.0s');
    expect(formatDecDms(-5.389722)).toBe('-05° 23′ 23″');
    expect(formatDecDms(41.269167)).toBe('+41° 16′ 09″');
    expect(formatDecDms(-90)).toBe('-90° 00′ 00″');
  });
});
