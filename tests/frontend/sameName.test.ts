import { describe, expect, it } from 'vitest';
import { isSameName } from '../../src/lib/sameName';

describe('isSameName', () => {
  it('ignores spaces, punctuation and capitals, so a tidied title does not show its folder spelling beside it', () => {
    expect(isSameName('C2025R3PANSTARRS', 'C/2025 R3 (PANSTARRS)')).toBe(true);
    expect(isSameName('m31', 'M 31')).toBe(true);
  });
  it('tells real names apart', () => {
    expect(isSameName('M31', 'Andromeda Galaxy')).toBe(false);
    expect(isSameName('M31', 'M311')).toBe(false);
  });
});
