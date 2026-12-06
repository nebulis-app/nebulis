import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import en from '../../src/locales/en/forecast.json';
import { orbitAgeLabel } from '../../src/components/forecast/orbitAge';

// A stand-in for i18next's t that reads the real English strings and picks the plural form.
const t = ((key: string, opts: { count: number }) => {
  const [section, name] = key.split('.');
  const table = (en as Record<string, Record<string, string>>)[section];
  return table[`${name}_${opts.count === 1 ? 'one' : 'other'}`].replace('{{count}}', String(opts.count));
}) as unknown as TFunction<'forecast'>;

describe('orbitAgeLabel', () => {
  it('reads in hours under two days', () => {
    expect(orbitAgeLabel(t, 5.4)).toBe('5 h');
    expect(orbitAgeLabel(t, 47.4)).toBe('47 h');
  });

  it('reads in days from two days on, the same unit as the stale warning', () => {
    expect(orbitAgeLabel(t, 48)).toBe('2 days');
    expect(orbitAgeLabel(t, 2349)).toBe('98 days');
  });
});
