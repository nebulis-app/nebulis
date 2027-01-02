import { describe, it, expect } from 'vitest';
import {
  buildNightGrid, goodRates, heightFactor, minMoonDistance, moonFactor, skyClassOf, usableClockHours, type NightGrid,
} from '../../../server/lib/best/goodHours';

const moon = { bortle: 4, altDeg: 60, moonAltDeg: 40, separationDeg: 60, illumination: 86 };

describe('height', () => {
  it('counts an hour overhead as one and less lower down', () => {
    expect(heightFactor(90)).toBeCloseTo(1, 3);
    expect(heightFactor(30)).toBeCloseTo(0.33, 2);
    expect(heightFactor(45)).toBeCloseTo(0.574, 2);
    expect(heightFactor(-5)).toBe(0);
  });
});

describe('the Moon', () => {
  it('keeps objects farther away the brighter it is', () => {
    expect(minMoonDistance(0)).toBe(15);
    expect(minMoonDistance(50)).toBe(25);
    expect(minMoonDistance(100)).toBe(35);
  });

  it('costs dust most, glow through a filter less, and clusters least', () => {
    const d = moonFactor({ ...moon, cls: 'dust', narrowband: false });
    expect(d).toBeLessThan(0.9);
    expect(moonFactor({ ...moon, cls: 'glow', narrowband: true })).toBeCloseTo(Math.sqrt(d), 3);
    expect(moonFactor({ ...moon, cls: 'cluster', narrowband: false })).toBeCloseTo(d ** 0.25, 3);
    expect(moonFactor({ ...moon, cls: 'glow', narrowband: false })).toBeCloseTo(d, 6);
  });

  it('costs nothing below the horizon, and more under a dark sky than in a city', () => {
    expect(moonFactor({ ...moon, moonAltDeg: -1, cls: 'dust', narrowband: false })).toBe(1);
    expect(moonFactor({ ...moon, bortle: 2, cls: 'dust', narrowband: false }))
      .toBeLessThan(moonFactor({ ...moon, bortle: 8, cls: 'dust', narrowband: false }));
  });
});

describe('kinds of object', () => {
  it.each([
    ['Spiral Galaxy', 'dust'], ['Dark Nebula', 'dust'], ['Emission Nebula', 'glow'], ['Cluster + Nebula', 'glow'],
    ['Open Cluster', 'cluster'], ['Globular Cluster', 'cluster'],
  ] as const)('%s is %s', (type, cls) => expect(skyClassOf(type)).toBe(cls));

  it('a reflection nebula is dust: the Moon washes it out like a galaxy', () => expect(skyClassOf('Reflection Nebula')).toBe('dust'));
});

describe('a night', () => {
  // Greenwich, a December night with no Moon to speak of (new Moon 2026-12-09).
  const grid = buildNightGrid({ lat: 51.5, lon: 0, bortle: 4 }, new Date('2026-12-09T18:00:00Z'), new Date('2026-12-10T06:10:00Z'));
  const m31 = { ra: 0.712, dec: 41.27, type: 'Spiral Galaxy' };

  it('has a sample for each whole quarter of an hour', () => expect(grid.samples).toHaveLength(48));

  it('gives nothing below the lowest altitude or behind the horizon', () => {
    const open = goodRates(grid, m31, { narrowband: false, minAlt: 20 }).rates;
    expect(open[0]).toBeGreaterThan(0.8);
    expect(open[47]).toBe(0);
    expect(goodRates(grid, m31, { narrowband: false, minAlt: 20, horizonProfile: new Array(36).fill(89) }).rates.some(r => r > 0)).toBe(false);
    expect(goodRates(grid, m31, { narrowband: false, minAlt: 20, skyMap: new Array(288).fill(false) }).rates.slice(20).some(r => r > 0)).toBe(false);
  });

  it('gives nothing while the object is too close to the Moon', () => {
    const full: NightGrid = { ...grid, samples: grid.samples.slice(0, 1).map(s => ({ ...s, moonAlt: 60, moonAz: 180, illumination: 100 })) };
    const t = full.samples[0]!.t;
    // An object sitting on the Moon: its position is taken from the same sky.
    const lst = ((18.697374558 + 24.06570982441908 * (t / 86_400_000 + 2440587.5 - 2451545)) % 24 + 24) % 24;
    expect(goodRates(full, { ra: lst, dec: 51.5 - 30, type: 'Open Cluster' }, { narrowband: false, minAlt: 20 }).rates[0]).toBe(0);
  });

  it('counts clock hours only while the object is near its best', () => {
    expect(usableClockHours(Float64Array.from([...new Array(8).fill(1), 0.7, 0.7, 0.3, 0.3]), 15)).toBe(2.5);
  });
});
