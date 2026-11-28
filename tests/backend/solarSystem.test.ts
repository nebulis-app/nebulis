import { describe, expect, it } from 'vitest';
import { findSolarBodies, isPlanetId, isSolarBodyId, PLANET_IDS, SOLAR_BODY_IDS, solarBodyPosition } from '../../server/lib/solarSystem';

/** Where the telescope's owner observes from in the capture below, and the moment the Seestar app sent its start for Jupiter. */
const SITE = { latitude: 35.904756758080481, longitude: -86.831721497669136 };
const CAPTURED_AT = new Date('2026-11-07T12:23:40Z');

describe('where the planets are', () => {
  it('puts Jupiter where the Seestar app sent it, to within a few arcseconds', () => {
    // From a packet capture of the Seestar app starting Jupiter: target_ra_dec [9.8391982896881593, 13.836119604629683], coordinates of the date.
    const p = solarBodyPosition('jupiter', CAPTURED_AT, SITE);
    expect(Math.abs(p.raDate - 9.8391982896881593) * 15).toBeLessThan(0.002);
    expect(Math.abs(p.decDate - 13.836119604629683)).toBeLessThan(0.002);
  });

  it('gives J2000 for the Go to boxes and of the date for the telescope, and they differ by the precession since 2000', () => {
    const p = solarBodyPosition('jupiter', CAPTURED_AT, SITE);
    // About 27 years of precession: roughly 0.025 h in right ascension and 0.13 degrees in declination at this spot in the sky.
    expect(p.raDate - p.raJ2000).toBeGreaterThan(0.015);
    expect(p.raDate - p.raJ2000).toBeLessThan(0.035);
    expect(Math.abs(p.decDate - p.decJ2000)).toBeGreaterThan(0.08);
    expect(Math.abs(p.decDate - p.decJ2000)).toBeLessThan(0.2);
  });

  it('works without a site, from the middle of the Earth, and says nothing about altitude', () => {
    const p = solarBodyPosition('jupiter', CAPTURED_AT, null);
    const here = solarBodyPosition('jupiter', CAPTURED_AT, SITE);
    expect(p.altitudeDeg).toBeNull();
    expect(p.azimuthDeg).toBeNull();
    // A planet is far enough away that the observer's spot barely matters.
    expect(Math.abs(p.raDate - here.raDate) * 15).toBeLessThan(0.01);
    expect(Math.abs(p.decDate - here.decDate)).toBeLessThan(0.01);
  });

  it('puts the Moon a visible amount off when seen from the Earth\'s surface rather than its middle', () => {
    const surface = solarBodyPosition('moon', CAPTURED_AT, SITE);
    const middle = solarBodyPosition('moon', CAPTURED_AT, null);
    expect(Math.abs(surface.decDate - middle.decDate) + Math.abs(surface.raDate - middle.raDate) * 15).toBeGreaterThan(0.1);
  });

  it('reports altitude for a site: Jupiter is high at dawn there and the Sun is just coming up', () => {
    expect(solarBodyPosition('jupiter', CAPTURED_AT, SITE).altitudeDeg).toBeGreaterThan(60);
    expect(solarBodyPosition('sun', CAPTURED_AT, SITE).altitudeDeg).toBeLessThan(5);
  });

  it('gives every body a name, a kind and a brightness, and every position stays inside the sky', () => {
    for (const id of SOLAR_BODY_IDS) {
      const p = solarBodyPosition(id, CAPTURED_AT, SITE);
      expect(p.name.length, id).toBeGreaterThan(2);
      expect(p.kind, id).toBe(id === 'moon' || id === 'sun' ? id : 'planet');
      expect(p.magnitude, id).not.toBeNull();
      expect(p.raDate, id).toBeGreaterThanOrEqual(0);
      expect(p.raDate, id).toBeLessThan(24);
      expect(Math.abs(p.decDate), id).toBeLessThanOrEqual(90);
    }
    expect(solarBodyPosition('sun', CAPTURED_AT, SITE).magnitude).toBeLessThan(-26);
    expect(solarBodyPosition('uranus', CAPTURED_AT, SITE).magnitude).toBeGreaterThan(5);
  });
});

describe('what a person types', () => {
  it.each([
    ['uranus', ['uranus']],
    ['Uranus', ['uranus']],
    ['go to uranus', ['uranus']],
    ['Go To Uranus', ['uranus']],
    ['slew to the moon', ['moon']],
    ['image jupiter', ['jupiter']],
    ['jup', ['jupiter']],
    ['luna', ['moon']],
    ['sol', ['sun']],
    ['sa', ['saturn']],
    ['ne', ['neptune']],
    ['mo', ['moon']],
  ])('%s finds %j', (query, expected) => {
    expect(findSolarBodies(query)).toEqual(expected);
  });

  it.each(['', ' ', 'm', 's', 'M42', 'NGC 7000', 'orion', 'pluto', 'andromeda', 'the', 'go to'])('"%s" is not a solar system search', query => {
    expect(findSolarBodies(query)).toEqual([]);
  });

  it('finds nothing a deep-sky object would be called, so catalog results are never hidden', () => {
    // Catalog designations start with a letter and a digit; a two-letter prefix of a body never collides with one.
    for (const id of SOLAR_BODY_IDS) expect(/\d/.test(id)).toBe(false);
  });

  it('knows which ids are bodies and which are planets', () => {
    expect(PLANET_IDS).toHaveLength(7);
    expect(isSolarBodyId('moon')).toBe(true);
    expect(isSolarBodyId('pluto')).toBe(false);
    expect(isPlanetId('jupiter')).toBe(true);
    expect(isPlanetId('moon')).toBe(false);
    expect(isPlanetId('sun')).toBe(false);
    expect(isPlanetId(undefined)).toBe(false);
  });
});
