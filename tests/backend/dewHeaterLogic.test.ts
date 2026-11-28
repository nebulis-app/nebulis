import { describe, expect, it } from 'vitest';
import type { ForecastHour } from '../../server/lib/forecastCache.js';
import { decideHeater, powerForMargin, surfaceMarginC, weatherAtTime, type DewThresholds, type DewWeather } from '../../server/lib/seestar/dewHeaterLogic.js';

const T0 = Date.parse('2026-11-19T03:00:00Z');
const HOUR = 3_600_000;
const MIN = 60_000;
const thresholds: DewThresholds = { onMarginC: 3, offMarginC: 5, lookAheadMin: 45, minOnMin: 30 };

/** One forecast hour per entry, starting at T0. Cloud 0 and wind 0, so the margin is air - 3 - dew point. */
function hours(rows: Array<Partial<ForecastHour> & { temperature: number; dewPoint: number }>): ForecastHour[] {
  return rows.map((r, i) => ({
    time: new Date(T0 + i * HOUR).toISOString(), cloudCover: 0, cloudCoverLow: 0, cloudCoverMid: 0, cloudCoverHigh: 0, seeing: null, transparency: null,
    humidity: 70, wind: 0, visibility: null, precipProb: 0, jetStream: null, cape: null, ...r,
  }));
}
const w = (over: Partial<DewWeather>): DewWeather => ({ temperatureC: 10, dewPointC: 5, humidityPercent: 70, cloudPercent: 0, windKmh: 0, ...over });

describe('surfaceMarginC', () => {
  it('takes 3 degrees off a clear calm night', () => expect(surfaceMarginC(w({}))).toBeCloseTo(2, 5));
  it('takes less off in a 20 km/h wind', () => expect(surfaceMarginC(w({ windKmh: 20 }))).toBeCloseTo(4.01, 2));
  it('takes nothing off under full cloud', () => expect(surfaceMarginC(w({ cloudPercent: 100 }))).toBeCloseTo(5, 5));
});

describe('weatherAtTime', () => {
  const h = hours([{ temperature: 10, dewPoint: 4 }, { temperature: 8, dewPoint: 6, humidity: 90 }]);
  it('averages the two hours around the half hour', () => {
    const got = weatherAtTime(h, T0 + 30 * MIN);
    expect(got?.temperatureC).toBeCloseTo(9, 5);
    expect(got?.dewPointC).toBeCloseTo(5, 5);
    expect(got?.humidityPercent).toBeCloseTo(80, 5);
  });
  it('is null before the first hour and after the last', () => {
    expect(weatherAtTime(h, T0 - MIN)).toBeNull();
    expect(weatherAtTime(h, T0 + HOUR + MIN)).toBeNull();
  });
});

describe('powerForMargin', () => {
  it('steps 100, 75, 50', () => {
    expect(powerForMargin(0)).toBe(100);
    expect(powerForMargin(-2)).toBe(100);
    expect(powerForMargin(1.5)).toBe(75);
    expect(powerForMargin(1.6)).toBe(50);
  });
});

describe('decideHeater', () => {
  const flat = (temperature: number, dewPoint: number, extra: Partial<ForecastHour> = {}) =>
    hours([0, 1, 2, 3].map(() => ({ temperature, dewPoint, ...extra })));
  const base = { now: T0 + 30 * MIN, heaterOn: false, onSince: null, thresholds };

  it('turns on at a margin of 1 with 75 percent power', () => {
    expect(decideHeater({ ...base, hours: flat(9, 5) })).toMatchObject({ action: 'on', power: 75, reason: 'margin' });
  });
  it('turns on at a margin of 2 with 50 percent power', () => {
    expect(decideHeater({ ...base, hours: flat(10, 5) })).toMatchObject({ action: 'on', power: 50, reason: 'margin' });
  });
  it('turns on at 92 percent humidity even with a wide margin', () => {
    expect(decideHeater({ ...base, hours: flat(12, 5, { humidity: 92 }) })).toMatchObject({ action: 'on', reason: 'humidity' });
  });
  it('turns on when the margin is forecast to close within the look-ahead', () => {
    const h = hours([{ temperature: 12, dewPoint: 3 }, { temperature: 12, dewPoint: 8 }, { temperature: 12, dewPoint: 8 }]);
    // now 03:10: dew point 3.8, margin 5.2 (fine). At +45 min (03:55) the dew point is 7.6, margin 1.4.
    expect(decideHeater({ ...base, now: T0 + 10 * MIN, hours: h })).toMatchObject({ action: 'on', reason: 'lookAhead' });
  });
  it('holds when it is dry everywhere and the heater is off', () => {
    expect(decideHeater({ ...base, hours: flat(16, 5) })?.action).toBe('hold');
  });
  it('holds an on heater for the minimum time', () => {
    expect(decideHeater({ ...base, heaterOn: true, onSince: base.now - 10 * MIN, hours: flat(16, 5) })).toMatchObject({ action: 'hold', reason: 'minOn' });
  });
  it('turns an on heater off once dry and past the minimum time', () => {
    expect(decideHeater({ ...base, heaterOn: true, onSince: base.now - 31 * MIN, hours: flat(16, 5) })).toMatchObject({ action: 'off', reason: 'dry' });
  });
  it('holds an on heater between the on and off margins', () => {
    // margin 4: above 3 (no longer needed to switch on) but below 5 (not dry enough to switch off)
    expect(decideHeater({ ...base, heaterOn: true, onSince: base.now - 60 * MIN, hours: flat(12, 5) })?.action).toBe('hold');
  });
  it('keeps an on heater when humidity is still 86', () => {
    expect(decideHeater({ ...base, heaterOn: true, onSince: base.now - 60 * MIN, hours: flat(16, 5, { humidity: 86 }) })?.action).toBe('hold');
  });
  it('is null when the forecast does not cover now', () => {
    expect(decideHeater({ ...base, now: T0 + 10 * HOUR, hours: flat(10, 5) })).toBeNull();
  });
});
