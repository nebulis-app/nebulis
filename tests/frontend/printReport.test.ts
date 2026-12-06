import { describe, it, expect } from 'vitest';
import type { IntegrationBreakdown, StackingPlanGroup } from '../../src/lib/api/library';
import { calibrationState, nightIntegration, nightQuality, sessionClock, worstCalibration } from '../../src/lib/printReport';
import { formatClock } from '../../src/lib/formatLocale';

const frame = (review: 'keep' | 'reject' | null, grade: 'good' | 'fair' | 'bad' | null) =>
  ({ path: Math.random().toString(), review, verdict: grade ? { grade, flags: [] } : null });

describe('a night\'s frames on paper', () => {
  it('keeps what the person kept, else what was not graded bad; frames not listed yet count as kept', () => {
    const q = nightQuality({
      total: 7, measured: 5,
      frames: [frame('keep', 'bad'), frame('reject', 'good'), frame(null, 'bad'), frame(null, 'good'), frame(null, null)],
    });
    expect(q).toEqual({ total: 7, measured: 5, kept: 5, rejected: 2, bad: 2 });
  });
});

describe('a night\'s integration per filter', () => {
  it('reads that night only, leaving out filters without frames that night', () => {
    const b = { filters: [
      { filter: 'Ha', nights: [{ date: '2026-12-01', frames: 30, exposureSec: 9000 }, { date: '2026-11-30', frames: 10, exposureSec: 3000 }] },
      { filter: 'OIII', nights: [{ date: '2026-11-30', frames: 5, exposureSec: 1500 }] },
    ] } as unknown as IntegrationBreakdown;
    expect(nightIntegration(b, '2026-12-01')).toEqual([{ filter: 'Ha', frames: 30, exposureSec: 9000 }]);
  });
});

describe('calibration on paper', () => {
  const g = (o: Partial<StackingPlanGroup>) => ({ dark: null, flat: null, flatDark: null, bias: null, precalibrated: false, issues: [], ...o }) as StackingPlanGroup;
  const set = { name: 'x', fileCount: 20 } as StackingPlanGroup['dark'];
  it('says found, to check, missing or not needed, and a night takes its worst group', () => {
    const ok = g({ dark: set, flat: set, bias: set });
    const turned = g({ dark: set, flat: set, bias: set, issues: [{ code: 'flat_other_angle', severity: 'warning' }] });
    const none = g({ dark: set, issues: [{ code: 'no_flat', severity: 'error' }] });
    expect(calibrationState(turned, 'flat')).toBe('warn');
    expect(calibrationState(none, 'flat')).toBe('missing');
    expect(calibrationState(none, 'bias')).toBe('none');
    expect(worstCalibration([ok, turned], 'flat')).toBe('warn');
    expect(worstCalibration([ok, none], 'flat')).toBe('missing');
    expect(calibrationState(g({ precalibrated: true }), 'dark')).toBe('none');
  });
});

describe('sessionClock', () => {
  it('reads the telescope\'s own stamp as written, an ISO time, and nothing it cannot read', () => {
    expect(sessionClock('20261201-190446')).toBe(formatClock(new Date(2000, 0, 1, 19, 4)));
    expect(sessionClock('2026-12-01T19:04:46')).toBe(formatClock(new Date(2026, 11, 1, 19, 4, 46)));
    expect(sessionClock('not a time')).toBeNull();
    expect(sessionClock(null)).toBeNull();
  });
});

