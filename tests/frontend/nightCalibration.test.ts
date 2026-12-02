import { describe, it, expect } from 'vitest';
import type { StackingCalibration, StackingIssue, StackingPlanGroup } from '../../src/lib/api/library';
import { calibrationHref, groupStatus, nightStatus } from '../../src/lib/nightCalibration';

const cal = (name: string, type: StackingCalibration['type'] = 'dark'): StackingCalibration =>
  ({ name, type, scope: 'scope-1', folderName: 'Plan/Dark', key: `x|x|${name}`, fileCount: 20, source: 'matched' } as StackingCalibration);

function group(o: Partial<Pick<StackingPlanGroup, 'dark' | 'flat' | 'flatDark' | 'bias' | 'precalibrated'>> & { issues?: StackingIssue[] } = {}): StackingPlanGroup {
  return {
    dark: null, flat: null, flatDark: null, bias: null, precalibrated: false, issues: [], ...o,
  } as StackingPlanGroup;
}

describe('a group of lights', () => {
  it('has its darks, flats and bias', () => {
    const g = group({ dark: cal('D'), flat: cal('F'), bias: cal('B') });
    expect([groupStatus(g, 'dark'), groupStatus(g, 'flat'), groupStatus(g, 'bias')]).toEqual(['ok', 'ok', 'ok']);
  });

  it('counts flat darks in place of bias', () => {
    expect(groupStatus(group({ flat: cal('F'), flatDark: cal('FD') }), 'bias')).toBe('ok');
  });

  it('needs nothing to calibrate flats it does not have', () => {
    const g = group({ dark: cal('D'), issues: [{ code: 'no_flat', severity: 'error' }] });
    expect(groupStatus(g, 'flat')).toBe('missing');
    expect(groupStatus(g, 'bias')).toBe('none');
  });

  it('flags flats shot at another angle, and flats with nothing to calibrate them', () => {
    const g = group({
      dark: cal('D'), flat: cal('F'),
      issues: [{ code: 'flat_other_angle', severity: 'warning' }, { code: 'no_flat_calibration', severity: 'error' }],
    });
    expect(groupStatus(g, 'flat')).toBe('warn');
    expect(groupStatus(g, 'bias')).toBe('missing');
  });

  it('needs nothing once already calibrated', () => {
    const g = group({ precalibrated: true });
    expect([groupStatus(g, 'dark'), groupStatus(g, 'flat'), groupStatus(g, 'bias')]).toEqual(['none', 'none', 'none']);
  });
});

describe('a night', () => {
  it('takes its worst group: two angles, flats for one only', () => {
    const flip = group({ dark: cal('D'), flat: cal('F'), bias: cal('B') });
    const turned = group({ dark: cal('D'), issues: [{ code: 'no_flat', severity: 'error' }] });
    expect(nightStatus([flip, turned], 'flat')).toBe('missing');
    expect(nightStatus([flip, turned], 'dark')).toBe('ok');
    expect(nightStatus([flip, turned], 'bias')).toBe('ok');
  });
});

describe('where a chip leads', () => {
  it('opens the set the night uses on the Calibrations page', () => {
    const href = calibrationHref([group({ dark: cal('60s') })], 'dark');
    const url = new URL(href, 'http://x');
    expect(url.pathname).toBe('/calibrations');
    expect(url.searchParams.get('bundle')).toBe('scope-1:Plan/Dark:x|x|60s');
    expect(url.searchParams.get('type')).toBe('dark');
  });

  it('opens the flat darks when they calibrate the flats, and the section of the type when there is no set', () => {
    const withFlatDark = group({ flat: cal('F', 'flat'), flatDark: cal('FD', 'flatDark') });
    expect(new URL(calibrationHref([withFlatDark], 'bias'), 'http://x').searchParams.get('type')).toBe('flatDark');
    const none = new URL(calibrationHref([group({ issues: [{ code: 'no_flat', severity: 'error' }] })], 'flat'), 'http://x');
    expect(none.searchParams.get('type')).toBe('flat');
    expect(none.searchParams.has('bundle')).toBe(false);
  });
});
