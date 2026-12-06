import { describe, it, expect } from 'vitest';
import { summarizeNeeds, type NeedInput } from '../../server/lib/library/calibrationNeeds';
import type { PlanGroup, PlanCalibration } from '../../server/lib/library/stackingExport';
import type { MatchIssue } from '../../server/lib/stackingMatch';

function group(over: Partial<PlanGroup> & { issues?: MatchIssue[] } = {}): PlanGroup {
  return {
    id: 'g', night: '2026-12-01', filter: 'Ha', exposureSec: 300, gain: 100, binning: 1, sensorTempC: -10,
    camera: 'ZWO ASI2600MM Pro', telescope: 'Askar 103', offset: 50, cameraAngleDeg: null, precalibrated: false,
    frames: 20, kept: 20, bytes: 0, dark: null, flat: null, flatDark: null, bias: null, issues: [],
    ...over,
  };
}
const input = (g: PlanGroup, objectId = 'M31', objectName: string | null = 'Andromeda Galaxy'): NeedInput => ({ objectId, objectName, group: g });
const noDark: MatchIssue = { code: 'no_dark', severity: 'error', nearest: { bundle: 'Darks_300s_gain120', differs: [{ field: 'gain', light: 100, set: 120 }] } };
const noFlat: MatchIssue = { code: 'no_flat', severity: 'error', params: { filter: 'Ha' } };

describe('what the calibration library is missing', () => {
  it('folds the nights one dark set would serve into one line, at the middle of their temperatures', () => {
    const { needs } = summarizeNeeds([
      input(group({ night: '2026-12-01', sensorTempC: -10.2, issues: [noDark] })),
      input(group({ night: '2026-12-02', sensorTempC: -9.8, frames: 30, issues: [noDark] }), 'NGC891', null),
      // Another gain is another set.
      input(group({ night: '2026-12-02', gain: 0, issues: [{ code: 'no_dark', severity: 'error' }] })),
    ]);
    expect(needs).toHaveLength(2);
    expect(needs[0]).toMatchObject({
      kind: 'dark', exposureSec: 300, gain: 100, offset: 50, binning: 1, sensorTempC: -10, frames: 50,
      nearest: { bundle: 'Darks_300s_gain120' },
      nights: [
        { objectId: 'NGC891', night: '2026-12-02', frames: 30 },
        { objectId: 'M31', night: '2026-12-01', frames: 20 },
      ],
    });
    expect(needs[1]).toMatchObject({ kind: 'dark', gain: 0, frames: 20 });
  });

  it('keeps flats apart by filter and camera angle, and counts a night once per set', () => {
    const { needs } = summarizeNeeds([
      input(group({ filter: 'Ha', cameraAngleDeg: 90, issues: [noFlat] })),
      input(group({ id: 'g2', filter: 'Ha', cameraAngleDeg: 90, exposureSec: 600, frames: 5, issues: [noFlat] })),
      input(group({ filter: 'OIII', cameraAngleDeg: 90, issues: [{ ...noFlat, params: { filter: 'OIII' } }] })),
      input(group({ filter: 'Ha', cameraAngleDeg: 180, issues: [noFlat] })),
    ]);
    expect(needs.map(n => [n.kind, n.filter, n.cameraAngleDeg, n.frames, n.nights.length])).toEqual([
      ['flat', 'Ha', 90, 25, 1], ['flat', 'OIII', 90, 20, 1], ['flat', 'Ha', 180, 20, 1],
    ]);
    expect(needs[0]).toMatchObject({ telescope: 'Askar 103', exposureSec: null });
  });

  it('asks for flat darks or bias at the flats\' settings, and lists darks first', () => {
    const flat = { exposureSec: 2.5, gain: 100, binning: 1 } as PlanCalibration;
    const { needs } = summarizeNeeds([
      input(group({ flat, issues: [{ code: 'no_flat_calibration', severity: 'error' }] })),
      input(group({ issues: [noDark] })),
    ]);
    expect(needs.map(n => n.kind)).toEqual(['dark', 'flatCalibration']);
    expect(needs[1]).toMatchObject({ exposureSec: 2.5, gain: 100, binning: 1, offset: null, sensorTempC: null });
  });

  it('lists a complete night with something to check apart, and leaves calibrated lights out', () => {
    const { needs, warnings } = summarizeNeeds([
      input(group({ issues: [{ code: 'flat_other_night', severity: 'warning', params: { days: 3, bundle: 'f' } }] })),
      input(group({ id: 'g2', issues: [{ code: 'dark_expired', severity: 'warning' }, { code: 'flat_other_night', severity: 'warning' }] })),
      input(group({ precalibrated: true, issues: [noDark] })),
    ]);
    expect(needs).toEqual([]);
    expect(warnings).toEqual([{ objectId: 'M31', objectName: 'Andromeda Galaxy', night: '2026-12-01', frames: 40, codes: ['flat_other_night', 'dark_expired'] }]);
  });
});
