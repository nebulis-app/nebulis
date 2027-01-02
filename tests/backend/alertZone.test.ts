import { describe, it, expect } from 'vitest';
import { knownTimeZone } from '../../server/lib/siteTimeZone';

describe('the zone an alert may write a clock time in', () => {
  it('is the site\'s own, from its coordinates or as saved', () => {
    expect(knownTimeZone({ latitude: 41.6, longitude: -93.6, timezone: '' })).toBe('America/Chicago');
    expect(knownTimeZone({ latitude: null, longitude: null, timezone: 'Europe/Paris' })).toBe('Europe/Paris');
  });

  it('is missing, never the server\'s, when the site has neither', () => {
    expect(knownTimeZone({ latitude: null, longitude: null, timezone: '' })).toBeUndefined();
    expect(knownTimeZone({ latitude: null, longitude: null, timezone: 'Not/AZone' })).toBeUndefined();
  });
});
