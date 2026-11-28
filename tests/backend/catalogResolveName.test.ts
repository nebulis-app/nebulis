import { describe, it, expect } from 'vitest';
import { resolveCatalogId } from '../../server/lib/catalogLookup.js';

describe('resolveCatalogId', () => {
  it('keeps a real id', () => expect(resolveCatalogId('HCG92')).toBe('HCG92'));
  it('maps a common name to its id', () => expect(resolveCatalogId("Stephan's Quintet")).toBe('HCG92'));
  it('returns an unknown value as given', () => expect(resolveCatalogId('Nope Nebula 9')).toBe('Nope Nebula 9'));
});
