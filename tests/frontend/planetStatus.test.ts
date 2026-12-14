import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import type { BodyNight, PlanetEntry } from '../../src/lib/api/planner';
import { formatPlanetSize, planetMatches, planetStatusLine } from '../../src/lib/planetStatus';

const t = ((key: string, vars?: Record<string, unknown>) => `${key} ${JSON.stringify(vars ?? {})}`) as unknown as TFunction<'planner'>;

function night(observable: boolean, maxAlt: number, start = '2026-12-14T17:00:00Z'): BodyNight {
  return {
    start, end: '2026-12-15T06:00:00Z', maxAlt, bestTime: '2026-12-14T23:00:00Z', magnitude: -2.6,
    ra: 6.9, dec: 22.5, moonIllumination: 30, moonVerdict: null, observable,
  } as BodyNight;
}

function entry(over: Partial<PlanetEntry>): PlanetEntry {
  return {
    body: { designation: 'Jupiter', id: 'jupiter', label: 'Jupiter', kind: 'planet', libraryObjectId: null },
    status: 'ok', message: null, target: null, nights: [], tonight: [], diameterArcsec: 46.6,
    ...over,
  } as PlanetEntry;
}

describe('planetStatus', () => {
  it('matches the name or id, and everything on an empty query', () => {
    expect(planetMatches(entry({}), 'JUP')).toBe(true);
    expect(planetMatches(entry({}), 'sat')).toBe(false);
    expect(planetMatches(entry({}), '  ')).toBe(true);
  });

  it('gives the size in seconds of arc, or minutes past sixty', () => {
    expect(formatPlanetSize(46.6)).toBe('47″');
    expect(formatPlanetSize(5.14)).toBe('5.1″');
    expect(formatPlanetSize(66)).toBe('1.1′');
  });

  it('says tonight when the planet is a target, else the next good night, else not up', () => {
    const up = entry({ target: { id: 'Jupiter' } as PlanetEntry['target'], nights: [night(true, 63)] });
    expect(planetStatusLine(up, t, 'UTC')).toMatch(/^planets\.tonight .*"alt":63.*"mag":"-2\.6".*"size":"47″"/);
    const later = entry({ nights: [night(false, 20), night(true, 32, '2026-12-16T17:00:00Z')] });
    expect(planetStatusLine(later, t, 'UTC')).toMatch(/^planets\.nextUp .*"alt":32/);
    expect(planetStatusLine(entry({ nights: [night(false, 2)] }), t, 'UTC')).toBe('planets.notUp {}');
  });
});
