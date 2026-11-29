import { describe, it, expect } from 'vitest';
import { creditStacks } from '../../server/lib/library/stackCredit';

// The same cases as the iPhone's `StackIntegrationTests`, which this rule is ported from, plus the smaller re-stack.
const stack = (night: string, fileName: string, frames: number, exposureSec = 30) =>
  ({ night, fileName, frames, exposureSec, telescopeId: 'S50' });

const perNight = (stacks: ReturnType<typeof stack>[]) => {
  const out: Record<string, number> = {};
  for (const [s, frames] of creditStacks(stacks, x => x)) out[s.night] = (out[s.night] ?? 0) + frames;
  return out;
};

describe('creditStacks', () => {
  it('credits a re-stack only with the frames the earlier stacks did not have', () => {
    expect(perNight([
      stack('09-17', 'Stacked_839_M 31_30.0s_IRCUT_20260918-051959.fit', 839),
      stack('09-18', 'Stacked_627_M 31_30.0s_IRCUT_20260919-032628.fit', 627),
      stack('09-19', 'DSO_Stacked_1466_M 31_30.0s_20260919_075756.fit', 1466),
      stack('09-20', 'DSO_Stacked_1497_M 31_30.0s_20260920_075339.fit', 1497),
      stack('09-24', 'Stacked_331_M 31_30.0s_IRCUT_20260925-011959.fit', 331),
    ])).toEqual({ '09-17': 839, '09-18': 627, '09-20': 31, '09-24': 331 });
  });

  it('adds nothing for re-stacks filed under the first night they cover', () => {
    expect(perNight([
      stack('10-06', 'Stacked_220_mosaic_NGC 1499_30.0s_LP_20261007-055001.fit', 220),
      stack('10-07', 'Stacked_194_mosaic_NGC 1499_30.0s_LP_20261008-055001.fit', 194),
      stack('10-08', 'Stacked_211_mosaic_NGC 1499_30.0s_LP_20261009-055001.fit', 211),
      stack('10-06', 'DSO_Stacked_414_NGC 1499_mosaic_30.0s_20261008_074835.fit', 414),
      stack('10-06', 'DSO_Stacked_625_NGC 1499_mosaic_30.0s_20261009_092528.fit', 625),
    ])).toEqual({ '10-06': 220, '10-07': 194, '10-08': 211 });
  });

  it('counts every run of a night, and different exposures apart', () => {
    expect(perNight([
      stack('09-19', 'Stacked_181_M 31_60.0s_IRCUT_20260920-012000.fit', 181, 60),
      stack('09-19', 'Stacked_400_M 31_30.0s_IRCUT_20260920-030000.fit', 400),
    ])).toEqual({ '09-19': 581 });
  });

  it('ignores a smaller re-stack of a night that has its ordinary stack, whenever it is dated', () => {
    expect(perNight([
      stack('2026-09-16', 'Stacked_1139_mosaic_M 31_10.0s_IRCUT_20260917-045002.fit', 1139, 10),
      stack('2026-09-17', 'DSO_Stacked_949_M 31_mosaic_10.0s_20260917_072219.fit', 949, 10),
    ])).toEqual({ '2026-09-16': 1139 });
  });

  it('counts a smaller re-stack that is the only record of what it holds', () => {
    expect(perNight([
      stack('2026-09-16', 'Stacked_100_X_10.0s_IRCUT_20260916-220000.fit', 100, 10),
      stack('2026-09-30', 'DSO_Stacked_40_X_10.0s_20260930_210000.fit', 40, 10),
    ])).toEqual({ '2026-09-16': 100, '2026-09-30': 40 });
  });
});
