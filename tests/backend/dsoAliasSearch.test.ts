import { describe, it, expect, vi } from 'vitest';
import { getById, getPlannerCatalog, search, plannerSearchFields } from '../../server/lib/dsoCatalog';
import { normalizeDesignation } from '../../server/lib/catalogAliases';
import { matchesSearch, isExactMatch, searchKey } from '../../src/lib/dsoSearch';
import { rankTargets } from '../../src/lib/plannerSearch';
import { TEST_OBJECTS, entryFor, canonical, casesFor, expectNone } from '../helpers/aliasSearchCases';

// Each case searches the full catalog: well under a second alone, but past Vitest's 5 s default when other
// suites share the machine. Give it room so a busy run does not fail on time alone.
vi.setConfig({ testTimeout: 30_000 });

describe('test objects exist', () => {
  it('every object in the list is in the catalog', () => {
    expect(TEST_OBJECTS.filter((id) => !getPlannerCatalog().some((e) => e.id === id) && !getById(id))).toEqual([]);
  });
});

describe('server search finds every object by every name', () => {
  for (const id of TEST_OBJECTS) {
    it(id, () => {
      const failures: string[] = [];
      for (const { query, kind } of casesFor(id)) {
        const results = search(query, 30).map((r) => canonical(r.id));
        const rank = results.indexOf(canonical(id));
        // Anything typed in full must find the object. A full designation or
        // name must also put it first among the results, or within the first
        // three where two objects genuinely share a name.
        const limit = kind === 'name' ? 2 : 29;
        if (rank === -1) failures.push(`"${query}" (${kind}): not found`);
        else if (kind === 'designation') {
          // Only an entry that is itself that exact designation (Barnard 33 has
          // its own "B33" row beside IC434) may rank ahead of the object.
          const key = normalizeDesignation(query).toUpperCase().replace(/\s+/g, '');
          const ahead = results.slice(0, rank).filter((r) => normalizeDesignation(r).toUpperCase().replace(/\s+/g, '') !== key);
          if (ahead.length) failures.push(`"${query}" (${kind}): ${ahead.join(', ')} ranked ahead of it`);
        } else if (rank > limit) failures.push(`"${query}" (${kind}): found at #${rank + 1}, expected within #${limit + 1} [${results.slice(0, 4).join(', ')}]`);
      }
      expectNone(failures, id);
    });
  }
});

describe('planner list matcher finds every object by every name', () => {
  for (const id of TEST_OBJECTS) {
    it(id, () => {
      const fields = plannerSearchFields(entryFor(id));
      const failures: string[] = [];
      for (const { query, kind } of casesFor(id)) {
        if (!matchesSearch(fields, query)) failures.push(`"${query}" (${kind}): not matched`);
        else if (kind !== 'partial' && !isExactMatch(fields, query)) failures.push(`"${query}" (${kind}): matched but not ranked as an exact match`);
      }
      expectNone(failures, id);
    });
  }
});

describe('browser and server agree on how a designation is spelled', () => {
  const spellings = [
    'Messier 31', 'messier31', 'M 31', 'm31', 'Caldwell 39', 'caldwell39', 'C 39', 'Sharpless 155', 'sharpless155', 'Sh2-155',
    'sh 2 155', 'SH2-155', 'NGC 0224', 'ngc224', 'NGC00224', 'IC 0342', 'ic342', 'Mel 022', 'Melotte 22', 'Barnard 33', 'B 33',
  ];
  it('gives two spellings of one designation the same key exactly when the server does', () => {
    const server = (s: string) => normalizeDesignation(s).toUpperCase().replace(/\s+/g, '');
    for (const a of spellings) {
      for (const b of spellings) {
        const sameOnServer = server(a) === server(b);
        const sameInBrowser = searchKey(a) === searchKey(b);
        // The browser may be looser (it also folds Melotte zero-padding), never stricter.
        if (sameOnServer) expect(sameInBrowser, `"${a}" vs "${b}"`).toBe(true);
      }
    }
  });
});


/**
 * A catalog's name on its own lists that whole catalog, instantly, in catalog
 * order. "Caldwell" showed nothing until a number was typed after it.
 */
describe('a catalog name lists the catalog', () => {
  const CATALOGS: Array<{ words: string[]; prefix: RegExp; label: string; min: number }> = [
    { words: ['Messier', 'messier', 'Messier ', 'mess', 'MESS'], prefix: /^M\d+$/, label: 'Messier', min: 100 },
    { words: ['Caldwell', 'caldwell', 'Caldwell ', 'cald', 'CALD'], prefix: /^C\d+$/, label: 'Caldwell', min: 90 },
    { words: ['Sharpless', 'sharpless', 'sharp', 'SHAR'], prefix: /^SH2-\d+$/, label: 'Sharpless', min: 300 },
  ];
  const everyObject = [...new Map([...getPlannerCatalog().map((e) => [e.id, plannerSearchFields(e)] as const)]).values()];
  const designationsOf = (f: ReturnType<typeof plannerSearchFields>) => [f.id, ...f.aliases].map((d) => normalizeDesignation(d).toUpperCase());

  for (const { words, prefix, label, min } of CATALOGS) {
    for (const word of words) {
      it(`"${word}" matches every ${label} object, first in catalog order`, () => {
        const members = everyObject.filter((f) => designationsOf(f).some((d) => prefix.test(d)));
        expect(members.length, `${label} objects in the catalog`).toBeGreaterThanOrEqual(min);
        // Instant, in-browser: every member matches with no server round trip.
        const missed = members.filter((f) => !matchesSearch(f, word)).map((f) => f.id);
        expect(missed, `${label} objects the browser did not match for "${word}"`).toEqual([]);
        // And nothing outside the catalog is dragged in.
        const stray = everyObject.filter((f) => !designationsOf(f).some((d) => prefix.test(d)) && matchesSearch(f, word)).map((f) => f.id);
        expect(stray.slice(0, 8), `non-${label} objects matched for "${word}"`).toEqual([]);
        // In catalog order: the first rows are 1, 2, 3...
        const ordered = rankTargets(members, word);
        const numberOf = (f: typeof members[number]) => Math.min(...designationsOf(f).filter((d) => prefix.test(d)).map((d) => Number(d.replace(/\D+/, ''))));
        const nums = ordered.map(numberOf);
        expect(nums, `${label} order for "${word}"`).toEqual([...nums].sort((a, b) => a - b));
      });
    }

    it(`the server lists ${label} objects for "${words[0]}", lowest numbers first`, () => {
      const results = search(words[0]!, 500);
      const got = results.filter((e) => designationsOf(plannerSearchFields(e)).some((d) => prefix.test(d)));
      expect(got.length).toBeGreaterThanOrEqual(Math.min(min, 40));
      // The members come first, before anything else.
      expect(results.slice(0, Math.min(got.length, 30)).every((e) => designationsOf(plannerSearchFields(e)).some((d) => prefix.test(d)))).toBe(true);
    });
  }

  it('does not turn ordinary words into catalog requests', () => {
    // "mel" and "bar" are the start of plenty of names; only four letters or more trigger a catalog.
    const f = plannerSearchFields(getById('M31')!);
    expect(matchesSearch(f, 'cal')).toBe(false);
    expect(matchesSearch(f, 'sharp')).toBe(false);
  });
});
