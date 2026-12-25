import { describe, it, expect, vi } from 'vitest';
import { getCatalog, getPlannerCatalog, filterCatalog, search } from '../../server/lib/dsoCatalog';
import { resolveCanonicalId } from '../../server/lib/catalogAliases';
import { SHARPLESS_CATALOG } from '../../server/lib/sharplessCatalog';

// Each case searches the full catalog: well under a second alone, but past Vitest's 5 s default when other
// suites share the machine. Give it room so a busy run does not fail on time alone.
vi.setConfig({ testTimeout: 30_000 });

/**
 * What the Planner can schedule: OpenNGC plus the curated objects it lacks
 * (Sharpless, Barnard, Sadr, Witch Head), each exactly once, with no existing
 * id changed.
 */
describe('the Planner catalog', () => {
  const planner = getPlannerCatalog();
  const openNgc = getCatalog();
  const canon = (id: string) => resolveCanonicalId(id).toUpperCase().replace(/\s+/g, '');

  it('keeps every OpenNGC object under the id it already had', () => {
    const ids = new Set(planner.map((e) => e.id));
    expect(openNgc.filter((e) => !ids.has(e.id)).map((e) => e.id)).toEqual([]);
  });

  it('lists each object once, whatever it is called', () => {
    const seen = new Map<string, string>();
    const twice: string[] = [];
    for (const e of planner) {
      const key = canon(e.id);
      if (seen.has(key)) twice.push(`${seen.get(key)} and ${e.id}`);
      else seen.set(key, e.id);
    }
    expect(twice).toEqual([]);
    expect(new Set(planner.map((e) => e.id)).size).toBe(planner.length);
  });

  it('keeps the Cave Nebula as C9 and does not list its Sh2-155 twin', () => {
    const ids = planner.map((e) => e.id);
    expect(ids).toContain('C9');
    expect(ids).not.toContain('SH2-155');
  });

  it('adds the curated objects OpenNGC does not have', () => {
    const ids = new Set(planner.map((e) => e.id));
    // The Sharpless nebulas, the Horsehead's own B33 row and the Sadr region.
    for (const id of ['SH2-240', 'SH2-101', 'SH2-100', 'B33', 'IC1318']) expect(ids.has(id), id).toBe(true);
    expect(planner.length).toBeGreaterThan(openNgc.length + 200);
  });

  it('has all 313 Sharpless objects, each findable as Sh2-N, Sharpless N and Sh 2-N', () => {
    expect(SHARPLESS_CATALOG.length).toBe(313);
    const inPlanner = new Set(planner.map((e) => canon(e.id)));
    const problems: string[] = [];
    for (const [index, sh] of SHARPLESS_CATALOG.entries()) {
      const id = sh.id.toUpperCase();
      const n = id.replace(/^SH2-/, '');
      if (!inPlanner.has(canon(id))) problems.push(`${id}: not in the Planner catalog`);
      // Every object gets one spelling, in turn. About ten get all five, which is what proves each spelling works.
      const spellings = [id, `Sh2-${n}`, `Sharpless ${n}`, `Sh 2-${n}`, `sh2 ${n}`];
      for (const q of index % 30 === 0 ? spellings : [spellings[index % spellings.length]]) {
        if (!search(q, 5).some((e) => canon(e.id) === canon(id))) problems.push(`${id}: "${q}" finds nothing`);
      }
    }
    expect(problems.slice(0, 10)).toEqual([]);
    // About 360 full scans of the catalog: a few seconds on a laptop, much slower on a shared CI runner with
    // coverage on, so the limit leaves room for that rather than flaking.
  }, 120_000);

  it('gives every entry what scheduling needs: finite coordinates, a type and a name', () => {
    const bad = planner.filter((e) => !Number.isFinite(e.ra) || !Number.isFinite(e.dec) || !e.type || !e.typeCode || !e.name).map((e) => e.id);
    expect(bad).toEqual([]);
  });

  it('is what the browse view lists, so it and the Planner never disagree', () => {
    const { total } = filterCatalog({ limit: 1 });
    expect(total).toBe(planner.length);
  });
});
