import { describe, expect, it } from 'vitest';
import { startConcerns, type StartCheckInput } from '../../src/lib/startChecks';

const NOW = Date.parse('2026-11-20T03:00:00Z');
const min = (m: number) => NOW + m * 60_000;
const calm: StartCheckInput = {
  readAtMs: NOW, charging: false, batteryMinutesLeft: 600, targetName: 'M31',
  window: { altNow: 60, peakAt: min(60), peakAlt: 80, dropsAt: null, risesAt: null }, minAlt: 30, nightEndMs: min(300),
  cloudNextHours: 10, dewRisk: 'none', heaterOn: false, eqMode: true, polarDeg: 0.4,
};
const codes = (over: Partial<StartCheckInput>) => startConcerns({ ...calm, ...over }).map(c => c.code);

describe('startConcerns', () => {
  it('has nothing to say on a good night', () => {
    expect(startConcerns(calm)).toEqual([]);
  });

  it('says the battery will not last when it falls 20 minutes or more short of the run, and not for less', () => {
    expect(codes({ batteryMinutesLeft: 200 })).toEqual(['batteryShort']); // the night ends in 300
    expect(startConcerns({ ...calm, batteryMinutesLeft: 200 })[0]?.data).toMatchObject({ minutes: 200, shortMinutes: 100 });
    expect(codes({ batteryMinutesLeft: 290 })).toEqual([]);
  });
  it('measures the battery against the target setting when that comes first', () => {
    const window = { altNow: 60, peakAt: min(10), peakAlt: 80, dropsAt: min(120), risesAt: null };
    expect(codes({ window, batteryMinutesLeft: 150 })).toEqual([]);
    expect(codes({ window, batteryMinutesLeft: 60 })).toEqual(['batteryShort']);
  });
  it('says nothing about the battery while it charges, or when the rate is not known', () => {
    expect(codes({ charging: true, batteryMinutesLeft: 10 })).toEqual([]);
    expect(codes({ batteryMinutesLeft: null })).toEqual([]);
  });

  it('says when the target is below the limit now, and when it sets within half an hour', () => {
    expect(codes({ window: { altNow: 18, peakAt: min(200), peakAlt: 70, dropsAt: null, risesAt: min(90) } })).toEqual(['targetLow']);
    expect(startConcerns({ ...calm, window: { altNow: 18, peakAt: 0, peakAlt: 70, dropsAt: null, risesAt: null } })[0]?.data).toMatchObject({ name: 'M31', alt: 18, minAlt: 30 });
    expect(codes({ window: { altNow: 40, peakAt: 0, peakAlt: 70, dropsAt: min(20), risesAt: null }, batteryMinutesLeft: 600 })).toEqual(['targetSetting']);
    expect(codes({ window: { altNow: 40, peakAt: 0, peakAlt: 70, dropsAt: min(31), risesAt: null }, batteryMinutesLeft: 600 })).toEqual([]);
  });
  it('does not judge a target it cannot place (the Moon, a planet, a bare position)', () => {
    expect(codes({ targetName: null, window: { altNow: 5, peakAt: 0, peakAlt: 5, dropsAt: null, risesAt: null } })).toEqual([]);
    expect(codes({ window: null })).toEqual([]);
  });

  it('says cloud is forecast at 70% or more', () => {
    expect(codes({ cloudNextHours: 69 })).toEqual([]);
    expect(codes({ cloudNextHours: 70 })).toEqual(['cloudy']);
    expect(codes({ cloudNextHours: null })).toEqual([]);
  });

  it('says dew is likely only when the heater is off', () => {
    expect(codes({ dewRisk: 'likely', heaterOn: false })).toEqual(['dewLikely']);
    expect(codes({ dewRisk: 'likely', heaterOn: true })).toEqual([]);
    expect(codes({ dewRisk: 'possible', heaterOn: false })).toEqual([]);
    expect(codes({ dewRisk: 'likely', heaterOn: null })).toEqual([]);
  });

  it('says the polar alignment is off past a degree, on a wedge only', () => {
    expect(codes({ polarDeg: 1.01 })).toEqual(['polarOff']);
    expect(codes({ polarDeg: 1 })).toEqual([]);
    expect(codes({ polarDeg: 3, eqMode: false })).toEqual([]);
    expect(codes({ polarDeg: null })).toEqual([]);
  });

  it('lists every concern, in a steady order', () => {
    expect(codes({ batteryMinutesLeft: 100, cloudNextHours: 90, dewRisk: 'likely', polarDeg: 2 })).toEqual(['batteryShort', 'cloudy', 'dewLikely', 'polarOff']);
  });
});
