import { describe, expect, it } from 'vitest';
import { inkOnFill } from '../../src/lib/utils';

describe('inkOnFill', () => {
  it('uses dark ink on the bright theme accents', () => {
    expect(inkOnFill('#fbbf24')).toBe('#0a0e17');
    expect(inkOnFill('#a78bfa')).toBe('#0a0e17');
    expect(inkOnFill('#f87171')).toBe('#0a0e17');
  });

  it('uses light ink on the burnt amber the light theme uses', () => {
    expect(inkOnFill('#b45309')).toBe('#ffffff');
  });

  it('accepts a hex without a leading hash, and falls back safely', () => {
    expect(inkOnFill('fbbf24')).toBe('#0a0e17');
    expect(inkOnFill('not-a-color')).toBe('#0a0e17');
  });
});
