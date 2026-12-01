import { describe, expect, it } from 'vitest';
import { getById, getPlannerCatalog, searchFiltered } from '../../server/lib/dsoCatalog';
import { resolveCatalogMeta } from '../../server/lib/library/objects';
import { normalizeObjectId } from '../../server/lib/telescopeFiles';
import { NOTABLE_OBJECTS } from '../../server/lib/annotate/notableObjects';
import { showpieceScore } from '../../server/lib/explore/showpiece';
import { MIN_RAIL_SHOWPIECE } from '../../server/lib/explore/rank';

describe('TON 618 in the deep-sky catalog', () => {
  it.each(['TON 618', 'ton618', 'Ton 6'])('is found by a search for "%s"', query => {
    expect(searchFiltered(query).entries[0]).toMatchObject({ id: 'TON618', name: 'TON 618' });
  });

  it('can be planned, at the same place the notable mark uses', () => {
    const entry = getPlannerCatalog().find(e => e.id === 'TON618');
    const mark = NOTABLE_OBJECTS.find(o => o.id === 'ton618')!;
    expect(entry).toMatchObject({ type: 'Quasar', typeCode: 'QSO', constellation: 'Canes Venatici', magnitude: 15.87 });
    expect(entry!.ra * 15).toBeCloseTo(mark.raDeg, 3);
    expect(entry!.dec).toBeCloseTo(mark.decDeg, 4);
    expect(getById('TON 618')?.id).toBe('TON618');
  });

  it('gives an added object its name, type and description', () => {
    const meta = resolveCatalogMeta(normalizeObjectId('TON 618'));
    expect(meta).toMatchObject({ objectName: 'TON 618', objectType: 'Quasar', constellation: 'Canes Venatici', magnitude: 15.87 });
    expect(meta.description).toContain('quasar');
  });

  it('is not promoted as a rewarding target', () => {
    expect(showpieceScore(getById('TON618')!)).toBeLessThan(MIN_RAIL_SHOWPIECE);
  });
});
