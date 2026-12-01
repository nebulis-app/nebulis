import { describe, it, expect } from 'vitest';
import {
  formatUtcOffset,
  isKnownTimeZone,
  nextOffsetChange,
  timeZoneChoices,
  matchTimeZones,
  utcOffsetMinutes,
} from '../../src/lib/timeZones';

const WINTER = new Date('2026-11-30T18:00:00Z');
const SUMMER = new Date('2026-07-01T18:00:00Z');

describe('UTC offsets', () => {
  it('follows daylight saving', () => {
    expect(utcOffsetMinutes('America/Chicago', WINTER)).toBe(-360);
    expect(utcOffsetMinutes('America/Chicago', SUMMER)).toBe(-300);
  });

  it('writes whole, half and quarter hours', () => {
    expect(formatUtcOffset(-360)).toBe('UTC−6');
    expect(formatUtcOffset(0)).toBe('UTC+0');
    expect(formatUtcOffset(330)).toBe('UTC+5:30');
    expect(formatUtcOffset(345)).toBe('UTC+5:45');
    expect(formatUtcOffset(-210)).toBe('UTC−3:30');
  });
});

describe('the next clock change', () => {
  it('is the instant a zone moves to its other offset', () => {
    // US daylight saving starts 2027-03-14 at 02:00 CST, which is 08:00 UTC.
    expect(nextOffsetChange('America/Chicago', WINTER)).toEqual({
      at: new Date('2027-03-14T08:00:00Z'),
      offsetMinutes: -300,
    });
  });

  it('is null for a zone that never changes', () => {
    expect(nextOffsetChange('Asia/Kolkata', WINTER)).toBeNull();
    expect(nextOffsetChange('UTC', WINTER)).toBeNull();
  });
});

describe('which zones are accepted', () => {
  // The browser's own list leaves out UTC and the newer spellings, so being on that list cannot be the test.
  it('accepts UTC and renamed zones, and refuses nonsense', () => {
    for (const zone of ['UTC', 'Asia/Kolkata', 'Asia/Calcutta', 'Europe/Kyiv', 'America/Chicago']) {
      expect(isKnownTimeZone(zone), zone).toBe(true);
    }
    expect(isKnownTimeZone('Mars/Olympus')).toBe(false);
    expect(isKnownTimeZone('')).toBe(false);
  });
});

describe('the list to choose from', () => {
  const names = (list: { zone: string }[]) => list.map(c => c.zone);

  it('puts the browser zone and UTC first, each zone once', () => {
    const all = names(timeZoneChoices({ browserZone: 'America/Chicago', value: '', now: WINTER }));
    expect(all.slice(0, 2)).toEqual(['America/Chicago', 'UTC']);
    expect(new Set(all).size).toBe(all.length);
  });

  it('keeps a saved zone the browser does not list, without its twin', () => {
    const all = names(timeZoneChoices({ browserZone: '', value: 'Asia/Kolkata', now: WINTER }));
    expect(all).toContain('Asia/Kolkata');
    expect(all).not.toContain('Asia/Calcutta');
  });

  const choices = timeZoneChoices({ browserZone: 'Europe/Paris', value: '', now: WINTER });

  it('finds a zone by city, region or both, spaces for underscores', () => {
    expect(names(matchTimeZones(choices, 'chicago'))).toEqual(['America/Chicago']);
    expect(names(matchTimeZones(choices, 'new york'))).toContain('America/New_York');
    expect(names(matchTimeZones(choices, 'america denver'))).toEqual(['America/Denver']);
  });

  it('finds a renamed zone under either spelling', () => {
    expect(names(matchTimeZones(choices, 'kolkata'))).toHaveLength(1);
    expect(names(matchTimeZones(choices, 'calcutta'))).toHaveLength(1);
  });

  it('finds by offset, typed with an ordinary hyphen', () => {
    const minusSix = matchTimeZones(choices, '-6');
    expect(names(minusSix)).toContain('America/Chicago');
    expect(minusSix.every(c => c.offsetMinutes <= -360 && c.offsetMinutes > -420)).toBe(true);
    expect(names(matchTimeZones(choices, 'utc+5:30'))).toContain('Asia/Calcutta');
    // -1 is not -10.
    expect(matchTimeZones(choices, '-1').every(c => c.offsetMinutes === -60)).toBe(true);
  });

  it('returns everything for an empty search', () => {
    expect(matchTimeZones(choices, '  ')).toHaveLength(choices.length);
  });
});
