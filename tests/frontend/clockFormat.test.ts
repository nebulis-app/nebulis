import { describe, it, expect, afterEach, vi } from 'vitest';
import { formatClock } from '../../src/lib/formatLocale';
import { formatHm, formatHourLabel } from '../../src/lib/timeFormat';

// 18:06 UTC. The clock follows the browser's own convention, whatever language the app is shown in.
const evening = new Date('2026-11-26T18:06:00Z');
const browser = (language: string) => vi.stubGlobal('navigator', { language });
const plain = (s: string) => s.replace(/ | /g, ' ');

afterEach(() => vi.unstubAllGlobals());

describe('clock times', () => {
  it('uses AM and PM in a browser that does', () => {
    browser('en-US');
    expect(plain(formatClock(evening, 'UTC'))).toBe('6:06 PM');
    expect(plain(formatHm(evening, 'UTC'))).toBe('6:06 PM');
    expect(plain(formatHourLabel(evening, 'UTC'))).toBe('6 PM');
  });

  it('uses 24 hours in a browser that does', () => {
    browser('en-GB');
    expect(formatClock(evening, 'UTC')).toBe('18:06');
    expect(formatHm(evening, 'UTC')).toBe('18:06');
    expect(formatHourLabel(evening, 'UTC')).toBe('18');
  });

  it('writes midnight as 00:00, never 24:00', () => {
    browser('en-GB');
    expect(formatClock(new Date('2026-11-27T00:00:00Z'), 'UTC')).toBe('00:00');
  });
});
