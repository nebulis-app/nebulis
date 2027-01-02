import { describe, expect, it } from 'vitest';
import type { GearItem } from '../../src/lib/api/gear';
import { cameraForNight, filterNamesToLink, filterTypeOf, frameBand, gearBands, nightGearParts, rigGear, suggestCameraMatch, suggestFilterGear } from '../../src/lib/opticalGear';

const item = (id: string, kind: GearItem['kind'], name: string, brand = '', specs: GearItem['specs'] = {}, telescopeId: string | null = null): GearItem => ({
  id, kind, name, brand, model: '', specs, telescopeId, notes: '', archivedAt: null, createdAt: '', updatedAt: '',
});
const filter = (id: string, name: string, brand = '', specs: GearItem['specs'] = {}) => item(id, 'filter', name, brand, specs);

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

  it('reads a dual-band filter by the bands typed for it', () => {
    const d1 = filter('d1', 'D1', 'Askar', { bandsNm: 'Ha 7nm / OIII 7nm' });
    const d2 = filter('d2', 'D2', 'Askar', { bandsNm: 'SII 7nm / OIII 7nm' });
    expect(suggestFilterGear('H', [d1, d2])?.id).toBe('d1');
    expect(suggestFilterGear('SII', [d1, d2])?.id).toBe('d2');
    expect(suggestFilterGear('OIII', [d1, d2])).toBeNull();
  });

  it('says what a filter passes: the owner first, then its name, then the frames', () => {
    const type = (name: string, specs: GearItem['specs'] = {}) => filterTypeOf(filter('f', name, '', specs));
    expect(type('SV220')).toBeNull();
    expect(type('SV220', { type: 'dualBand' })).toBe('dualBand');
    expect(type('L-eXtreme', { type: 'broadband' })).toBe('broadband');
    expect(type('L-eXtreme')).toBe('dualBand');
    expect(type('Ha 3nm')).toBe('narrowband');
    expect(type('Ha/OIII 5nm')).toBe('dualBand');
    expect(type('Mystery 7nm')).toBe('narrowband');
    expect(type('L-Pro')).toBe('lightPollution');
    expect(type('UV/IR cut')).toBe('uvir');
    expect(type('Luminance')).toBe('broadband');
    // A color camera's dual-band filter is often filed as "H": the filter's own name wins.
    expect(type('D1', { frameName: 'H' })).toBe('dualBand');
    expect(type('No idea', { frameName: 'H' })).toBe('narrowband');
  });

  it('offers the frame filter names, then those the rig filters carry that the frames no longer show', () => {
    expect(filterNamesToLink([{ name: 'H', frames: 10 }, { name: '', frames: 3 }], [
      filter('a', 'OIII 3nm', '', { frameName: 'OIII' }), filter('b', 'Ha 3nm', '', { frameName: 'h' }), filter('c', 'L'),
    ])).toEqual(['H', 'OIII']);
  });

  it('builds a night line from the rig, the configuration reducer and the night filters', () => {
    const rig = 'elendil';
    const gear = [
      item('t', 'ota', '91 FRA', 'Askar', {}, rig),
      item('c', 'camera', 'ASI585MC Air Duo', 'ZWO', { frameName: 'ZWO ASI585MC Air' }, rig),
      item('w', 'filterWheel', 'EFW', 'ZWO', {}, rig),
      item('f1', 'filter', 'D1', 'Askar', { frameName: 'H' }, rig),
      item('f2', 'filter', 'D2', 'Askar', { frameName: 'SII' }, rig),
      item('r', 'reducer', '0.8x', 'Askar'),
      item('other', 'ota', 'Somebody else', '', {}, 'another'),
    ];
    expect(rigGear(rig, gear).tube?.id).toBe('t');
    expect(rigGear(rig, gear).filters.map(f => f.id)).toEqual(['f1', 'f2']);
    expect(nightGearParts(rig, { reducerGearId: 'r' }, gear, 'ZWO ASI585MC Air', ['H', 'H', 'SII', 'L']))
      .toEqual(['Askar 91 FRA', 'Askar 0.8x', 'ZWO ASI585MC Air Duo', 'Askar D1, Askar D2, L']);
    expect(nightGearParts(rig, null, gear, 'ZWO ASI533MC Pro', [])).toEqual(['Askar 91 FRA', 'ZWO ASI533MC Pro']);
  });

  it('picks the rig camera a night was shot with', () => {
    const named = item('a', 'camera', 'A', '', { frameName: 'ZWO ASI2600MM Pro' });
    const plain = item('b', 'camera', 'B');
    expect(cameraForNight([named, plain], 'ZWO ASI2600MM Pro')?.id).toBe('a');
    expect(cameraForNight([named, plain], 'Other')).toBeNull();
    expect(cameraForNight([plain], 'Other')?.id).toBe('b');
    expect(cameraForNight([plain], null)?.id).toBe('b');
  });
});
