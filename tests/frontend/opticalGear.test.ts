import { describe, expect, it } from 'vitest';
import type { GearItem } from '../../src/lib/api/gear';
import { configGear, filterNamesToLink, frameBand, gearBands, suggestCameraMatch, suggestFilterGear } from '../../src/lib/opticalGear';

const filter = (id: string, name: string, brand = ''): GearItem => ({
  id, kind: 'filter', name, brand, model: '', specs: {}, telescopeId: null, notes: '', archivedAt: null, createdAt: '', updatedAt: '',
});

describe('optical configuration gear', () => {
  const ha = filter('ha', 'Ha 3nm', 'Antlia');
  const oiii = filter('o3', 'O-III 3nm', 'Antlia');
  const sii = filter('s2', 'SII 3nm', 'Antlia');
  const lpro = filter('lp', 'L-Pro', 'Optolong');
  const all = [ha, oiii, sii, lpro];

  it('reads the band of a frame filter name', () => {
    expect(frameBand('H')).toBe('ha');
    expect(frameBand('OIII')).toBe('oiii');
    expect(frameBand('S')).toBe('sii');
    expect(frameBand('L-eXtreme')).toBeNull();
  });

  it('reads the bands a filter name says, not from a stray letter', () => {
    expect([...gearBands(ha)]).toEqual(['ha']);
    expect([...gearBands(filter('x', 'H-alpha 7nm', 'Baader'))]).toEqual(['ha']);
    expect(gearBands(lpro).size).toBe(0);
  });

  it('suggests the filter a frame name is, by name first and else by band', () => {
    expect(suggestFilterGear('H', all)?.id).toBe('ha');
    expect(suggestFilterGear('OIII', all)?.id).toBe('o3');
    expect(suggestFilterGear('SII', all)?.id).toBe('s2');
    expect(suggestFilterGear('L-Pro', all)?.id).toBe('lp');
    expect(suggestFilterGear('L', all)).toBeNull();
    // Two Ha filters: no guess.
    expect(suggestFilterGear('H', [...all, filter('ha2', 'Ha 7nm', 'Baader')])).toBeNull();
  });

  it('suggests the camera the frames name at the configuration focal length', () => {
    const seen = [
      { name: 'ZWO ASI2600MM Pro', focalMm: 609, nights: 30 },
      { name: 'ZWO ASI585MC Pro', focalMm: 250, nights: 4 },
    ];
    expect(suggestCameraMatch(seen, 600)).toBe('ZWO ASI2600MM Pro');
    expect(suggestCameraMatch(seen, 250)).toBe('ZWO ASI585MC Pro');
    expect(suggestCameraMatch(seen, 1000)).toBeNull();
    expect(suggestCameraMatch([seen[0]!], null)).toBe('ZWO ASI2600MM Pro');
  });

  it('offers the frame filter names, then linked ones the frames no longer show', () => {
    expect(filterNamesToLink([{ name: 'H', frames: 10 }, { name: '', frames: 3 }], [{ gearId: 'x', match: 'OIII' }, { gearId: 'y', match: 'h' }]))
      .toEqual(['H', 'OIII']);
  });

  it('resolves a configuration gear, dropping links to gear that is gone', () => {
    const resolved = configGear({
      id: 'c', profileId: 'p', name: 'Native', focalLengthMm: 600, sensorWidthMm: 23.5, sensorHeightMm: 15.7, pixelSizeUm: 3.76,
      createdAt: '', scopeGearId: 'gone', reducerGearId: null, cameraGearId: null, cameraMatch: null,
      filters: [{ gearId: 'ha', match: 'H' }, { gearId: 'gone', match: 'OIII' }],
    }, all);
    expect(resolved.scope).toBeNull();
    expect(resolved.filters).toEqual([{ match: 'H', item: ha }]);
  });
});
