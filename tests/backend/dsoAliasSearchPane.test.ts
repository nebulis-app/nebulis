import { describe, it, expect, vi } from 'vitest';
import { getPlannerCatalog, searchFiltered, plannerSearchFields } from '../../server/lib/dsoCatalog';
import { normalizeDesignation } from '../../server/lib/catalogAliases';
import { isExactMatch } from '../../src/lib/dsoSearch';
import { rankTargets, resultsWithoutTarget, serverResultKeys, targetMatches } from '../../src/lib/plannerSearch';
import { TEST_OBJECTS, entryFor, canonical, casesFor, expectNone } from '../helpers/aliasSearchCases';

// Each case searches the full catalog: well under a second alone, but past Vitest's 5 s default when other
// suites share the machine. Give it room so a busy run does not fail on time alone.
vi.setConfig({ testTimeout: 30_000 });

// One of each shape of name: Messier with a nickname, Messier without an NGC number, Caldwell, both kinds of Sharpless, NGC and IC.
// The search itself is tried with every object in dsoAliasSearch.test.ts; this is about what the pane does with the results.
const PANE_OBJECTS = ['M31', 'M40', 'C9', 'SH2-155', 'SH2-240', 'NGC7000', 'NGC2392', 'IC434'];

/**
 * The whole left pane of the Planner, for every spelling, in
 * the two situations a person can be in: the object is up tonight (it is in
 * the list the page was given) or it is not (only the server's catalog search
 * knows it). Either way it must be listed exactly once, and nothing that is
 * not the same name may sit above it.
 */
describe('planner pane finds every object, up tonight or not', () => {
  const FILLER = getPlannerCatalog().filter((_, i) => i % 14 === 0);
  const asTarget = (id: string) => plannerSearchFields(entryFor(id));

  function pane(query: string, targets: ReturnType<typeof asTarget>[]) {
    // What the page holds once the debounced server request has come back.
    const results = searchFiltered(query, { limit: 40 }).entries;
    const serverKeys = serverResultKeys(results);
    const shown = rankTargets(targets.filter((t) => targetMatches(t, query, serverKeys)), query);
    const notObservable = resultsWithoutTarget(results, targets);
    return { shown, notObservable };
  }

  // An object can be "up tonight" only under an id the Planner lists. Sh2-155
  // is listed as OpenNGC's "C9" (same Cave Nebula), so it is reached through
  // the server search alone and is covered by the "not up tonight" case.
  const inTonightList = new Set(getPlannerCatalog().map((e) => e.id));

  it('the objects that can only be reached through the server search are the known ones', () => {
    // Pinned so a catalog change that moves an object in or out is noticed here
    // instead of silently dropping it from the "up tonight" cases below.
    expect(TEST_OBJECTS.filter((id) => !inTonightList.has(id)).sort()).toEqual(['SH2-155']);
  });

  for (const id of PANE_OBJECTS) {
    // Objects outside the Planner list (pinned to exactly SH2-155 by the test
    // above) cannot be "up tonight" by construction, so no case is registered
    // for them rather than a permanently skipped one.
    if (inTonightList.has(id)) it(`${id} when it is up tonight`, () => {
      const byId = new Map([...FILLER.map((e) => plannerSearchFields(e)), ...TEST_OBJECTS.filter((x) => inTonightList.has(x)).map(asTarget)].map((t) => [t.id, t]));
      const targets = [...byId.values()];
      const failures: string[] = [];
      for (const { query, kind } of casesFor(id)) {
        const { shown, notObservable } = pane(query, targets);
        const at = shown.findIndex((t) => canonical(t.id) === canonical(id));
        if (at === -1) { failures.push(`"${query}" (${kind}): not listed`); continue; }
        if (shown.filter((t) => canonical(t.id) === canonical(id)).length > 1) failures.push(`"${query}" (${kind}): listed more than once`);
        if (notObservable.some((r) => canonical(r.id) === canonical(id))) failures.push(`"${query}" (${kind}): listed again under "not observable tonight"`);
        if (kind !== 'partial' && shown.slice(0, at).some((t) => !isExactMatch(t, query))) failures.push(`"${query}" (${kind}): ${shown.slice(0, at).filter((t) => !isExactMatch(t, query)).map((t) => t.id).join(', ')} ranked ahead of it`);
      }
      expectNone(failures, id);
    });

    it(`${id} when it is not up tonight`, () => {
      const targets = [...new Map([...FILLER, ...TEST_OBJECTS.filter((x) => inTonightList.has(x)).map((x) => entryFor(x))]
        .filter((e) => canonical(e.id) !== canonical(id))
        .map((e) => [e.id, plannerSearchFields(e)] as const)).values()];
      const failures: string[] = [];
      for (const { query, kind } of casesFor(id)) {
        const { notObservable } = pane(query, targets);
        const at = notObservable.findIndex((r) => canonical(r.id) === canonical(id));
        if (at === -1) { failures.push(`"${query}" (${kind}): not listed`); continue; }
        if (notObservable.filter((r) => canonical(r.id) === canonical(id)).length > 1) failures.push(`"${query}" (${kind}): listed more than once`);
        if (kind === 'designation') {
          // Within the "not observable" group nothing but the same designation
          // may sit above it. (The pane lists up-tonight matches above that
          // group, so "M1" is shown after M10x there; the group is labeled.)
          const key = normalizeDesignation(query).toUpperCase().replace(/\s+/g, '');
          const ahead = notObservable.slice(0, at).map((r) => r.id)
            .filter((x) => normalizeDesignation(x).toUpperCase().replace(/\s+/g, '') !== key);
          if (ahead.length) failures.push(`"${query}" (${kind}): ${ahead.join(', ')} ranked ahead of it in the not-observable group`);
        }
      }
      expectNone(failures, id);
    });
  }
});
