import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { normalizeSearch, matchesSearch, matchesObject, isExactMatch } from '../../src/lib/dsoSearch';

/**
 * Property and example tests for the search-canonicalization helpers.
 *
 * normalizeSearch shapes both queries and indexed fields onto a single
 * comparable string. Two regressions we have to lock down:
 *
 *   1. Idempotence. Applying the function twice must equal applying it once.
 *      If it weren't idempotent, two callers normalizing at different points
 *      in the pipeline would disagree, and matchesSearch would silently miss
 *      results.
 *
 *   2. Leading-zero collapse only after an alpha prefix. "NGC0224" must
 *      become "ngc224", but a bare "0" or a digit-only run must not be
 *      eaten away.
 */

describe('normalizeSearch', () => {
  it('is idempotent for any string input', () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        const once = normalizeSearch(s);
        const twice = normalizeSearch(once);
        expect(twice).toBe(once);
      }),
      { numRuns: 500 }
    );
  });

  it('collapses leading zeros after an alpha prefix', () => {
    expect(normalizeSearch('NGC00224')).toBe('ngc224');
    expect(normalizeSearch('NGC0224')).toBe('ngc224');
    expect(normalizeSearch('M007')).toBe('m7');
    expect(normalizeSearch('IC0010')).toBe('ic10');
    expect(normalizeSearch('UGC0001')).toBe('ugc1');
  });

  it('collapses leading zeros even when whitespace separates prefix and digits', () => {
    expect(normalizeSearch('NGC 0224')).toBe('ngc224');
    expect(normalizeSearch('M  007')).toBe('m7');
  });

  it('does not eat the digit "0" when it is not after an alpha prefix', () => {
    // Bare digits must pass through. The regex requires [a-z]0+(\d), so a
    // standalone "0" or a digit-only string never matches.
    expect(normalizeSearch('0')).toBe('0');
    expect(normalizeSearch('00')).toBe('00');
    expect(normalizeSearch('007')).toBe('007');
    expect(normalizeSearch('100')).toBe('100');
    expect(normalizeSearch('1024')).toBe('1024');
  });

  it('does not collapse zeros that appear between digits (not after a letter)', () => {
    // "10024" has a zero run in the middle but no preceding letter — keep it.
    expect(normalizeSearch('10024')).toBe('10024');
    // After collapsing the alpha-prefix run, internal zeros must remain.
    expect(normalizeSearch('NGC1024')).toBe('ngc1024');
    expect(normalizeSearch('NGC01024')).toBe('ngc1024');
  });

  it('lowercases and strips internal whitespace', () => {
    expect(normalizeSearch('Andromeda Galaxy')).toBe('andromedagalaxy');
    expect(normalizeSearch('M 42')).toBe('m42');
    expect(normalizeSearch('  m   42  ')).toBe('m42');
  });

  it('returns empty string for whitespace-only input', () => {
    expect(normalizeSearch('   ')).toBe('');
    expect(normalizeSearch('')).toBe('');
  });

  it('preserves digits-only queries unchanged after lowercase/strip', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[1-9][0-9]{0,4}$/), (digits) => {
        expect(normalizeSearch(digits)).toBe(digits);
      }),
      { numRuns: 100 }
    );
  });
});

describe('matchesSearch', () => {
  const entry = {
    id: 'NGC0224',
    ngcName: 'NGC 224',
    name: 'Andromeda Galaxy',
    constellation: 'Andromeda',
    commonNames: ['M31', 'Great Andromeda Nebula'],
    messier: 31,
  };

  it('matches the catalog id with and without leading zeros', () => {
    expect(matchesSearch(entry, 'NGC224')).toBe(true);
    expect(matchesSearch(entry, 'NGC0224')).toBe(true);
    expect(matchesSearch(entry, 'ngc 224')).toBe(true);
  });

  it('matches by Messier number alone', () => {
    expect(matchesSearch(entry, '31')).toBe(true);
    expect(matchesSearch(entry, 'M31')).toBe(true);
  });

  it('returns true for an empty query', () => {
    expect(matchesSearch(entry, '')).toBe(true);
    expect(matchesSearch(entry, '   ')).toBe(true);
  });

  it('returns false for a clearly unrelated query', () => {
    expect(matchesSearch(entry, 'orion')).toBe(false);
  });
});

describe('designation aliases', () => {
  const eskimo = {
    id: 'NGC2392', ngcName: 'NGC2392', name: 'Eskimo Nebula', constellation: 'Gemini',
    commonNames: ['Eskimo Nebula'], aliases: ['C39'],
  };
  const ngc3900 = { id: 'NGC3900', ngcName: 'NGC3900', name: 'NGC 3900', constellation: 'Leo', commonNames: [] };

  it('finds an object by its Caldwell number', () => {
    expect(matchesSearch(eskimo, 'C39')).toBe(true);
    expect(matchesSearch(eskimo, 'c 39')).toBe(true);
    expect(matchesSearch({ ...eskimo, aliases: undefined }, 'C39')).toBe(false);
  });

  it('ranks the exact designation, not objects that merely contain the text', () => {
    expect(isExactMatch(eskimo, 'C39')).toBe(true);
    expect(isExactMatch(eskimo, 'C 39')).toBe(true);
    expect(isExactMatch(ngc3900, 'C39')).toBe(false);
    // "c39" is only inside "ngc3900" by coincidence, so a catalog number no longer matches it.
    expect(matchesSearch(ngc3900, 'C39')).toBe(false);
    expect(matchesSearch(ngc3900, 'ngc39')).toBe(true); // a name that STARTS with the number does
  });
});

describe('matchesObject: an object in the library', () => {
  const andromeda = { name: 'Andromeda Galaxy', catalogId: 'NGC224', constellation: 'Andromeda', aliases: ['M31'], nicknames: ['Andromeda Nebula'] };
  const bode = { name: "Bode's Galaxy", catalogId: 'M81', constellation: 'Ursa Major', aliases: ['NGC3031'], nicknames: [] };

  it.each(['NGC 224', 'ngc224', 'NGC 0224', 'M 31', 'Messier 31', 'andromeda neb', 'galaxy', '224', '', '  '])('finds Andromeda by "%s"', q => {
    expect(matchesObject(andromeda, q)).toBe(true);
  });

  it('finds by constellation, by a name without its apostrophe, and by a whole catalog', () => {
    expect(matchesObject(bode, 'ursa')).toBe(true);
    expect(matchesObject(bode, 'bodes')).toBe(true);
    expect(matchesObject(bode, 'Messier')).toBe(true);
    expect(matchesObject({ ...bode, catalogId: 'IC410', aliases: [] }, 'Messier')).toBe(false);
  });

  it('finds a number anywhere in a name the owner gave, and copes with missing fields', () => {
    expect(matchesObject({ name: 'Andromeda M31 wide', catalogId: null }, 'm31')).toBe(true);
    expect(matchesObject({ name: 'Backyard test', aliases: null, nicknames: null }, 'NGC 224')).toBe(false);
  });

  it('finds a tidied title by the folder spelling it came from', () => {
    const comet = { id: 'C2025R3PANSTARRS', name: 'C/2025 R3 (PANSTARRS)', catalogId: 'C2025R3PANSTARRS' };
    for (const q of ['C2025R3', 'c2025r3pan', 'C/2025 R3', 'panstarrs']) expect(matchesObject(comet, q)).toBe(true);
    const sky = { id: 'Skymosaic_mosaic', name: 'Skymosaic', catalogId: null };
    expect(matchesObject(sky, 'Skymosaic_mosaic')).toBe(true);
    expect(matchesObject(sky, 'C2025')).toBe(false);
  });

  it('does not find another object', () => {
    expect(matchesObject(bode, 'NGC 224')).toBe(false);
    expect(matchesObject(bode, 'andromeda')).toBe(false);
  });
});
