import { describe, it, expect } from 'vitest';
import { getCuratedDescription, getSiblingDescription } from '../../server/lib/curatedDescriptions.js';

describe('getSiblingDescription', () => {
  it('can lend NGC4567\'s paragraph to NGC4568, which shares the Butterfly Galaxies name', () => {
    const text = getSiblingDescription('NGC4568');
    expect(text?.extract.startsWith('NGC 4568 is a section of the Butterfly Galaxies.')).toBe(true);
    expect(text?.extract).toContain('NGC 4567 is the northern member');
  });

  it('has a paragraph of its own for NGC6995, the southern part of the Eastern Veil', () => {
    expect(getCuratedDescription('NGC6995')?.extract).toContain('Eastern Veil Nebula');
    expect(getSiblingDescription('NGC6995')).toBeNull();
  });

  it('does not lend a description to an object that has its own', () => {
    expect(getSiblingDescription('NGC6992')).toBeNull();
  });

  it('does not borrow across catalog numbers, only across common names', () => {
    // These share a designation alias with a curated neighbor, not a name.
    expect(getSiblingDescription('NGC2520')).toBeNull();
    expect(getSiblingDescription('NGC3189')).toBeNull();
  });

  it('returns null for an object with no namesake and for an unknown id', () => {
    expect(getSiblingDescription('NOT-A-REAL-ID')).toBeNull();
  });
});
