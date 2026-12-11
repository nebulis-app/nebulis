import { describe, it, expect } from 'vitest';
import { calendarYearOf, presetOf, presetRange } from '../../src/lib/season';

describe('season presets', () => {
  const today = new Date(2026, 11, 4, 21, 0);

  it('maps each preset to its nights', () => {
    expect(presetRange('thisYear', today)).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(presetRange('lastYear', today)).toEqual({ from: '2025-01-01', to: '2025-12-31' });
    expect(presetRange('last12', today)).toEqual({ from: '2025-12-05', to: '2026-12-04' });
  });

  it('recognises a preset from its range, and anything else as custom', () => {
    expect(presetOf('2026-01-01', '2026-12-31', today)).toBe('thisYear');
    expect(presetOf('2025-12-05', '2026-12-04', today)).toBe('last12');
    expect(presetOf('2025-09-01', '2026-04-30', today)).toBe('custom');
  });

  it('titles a range by its year only when it is exactly one calendar year', () => {
    expect(calendarYearOf('2026-01-01', '2026-12-31')).toBe(2026);
    expect(calendarYearOf('2025-12-05', '2026-12-04')).toBeNull();
    expect(calendarYearOf('2026-01-01', '2026-06-30')).toBeNull();
  });
});
