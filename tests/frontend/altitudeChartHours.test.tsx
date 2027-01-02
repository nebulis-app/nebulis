// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import i18n from '../../src/i18n';
import { AltitudeChart } from '../../src/components/AltitudeChart';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { hourOfDay } from '../../src/lib/timeFormat';

/** The hour labels were picked by turning the label back into a number, which fails on "6 PM": a 12 hour clock had none. */
const clock = vi.hoisted(() => ({ cycle: 'h12' }));
vi.mock('../../src/lib/formatLocale', async orig => ({ ...(await orig<object>()), browserHourCycle: () => clock.cycle }));

beforeAll(async () => { await i18n.changeLanguage('en'); });
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-30T20:00:00Z')); });
afterEach(() => { vi.useRealTimers(); });

const labels = () => [...new DOMParser().parseFromString(renderToStaticMarkup(
  <ThemeProvider><AltitudeChart ra={22.78} dec={58.1} lat={36.1} lon={-97.9} timeZone="America/Chicago" moonIllumination={46} isDark bare /></ThemeProvider>,
), 'text/html').querySelectorAll('svg text')].map(n => n.textContent!.replace(/\s/g, ' '));

describe('AltitudeChart time axis', () => {
  it.each(['h12', 'h23'])('has hour labels on a %s clock', cycle => {
    clock.cycle = cycle;
    const hours = labels().filter(l => !l.includes('°') && l !== 'Moon');
    expect(hours.length).toBeGreaterThanOrEqual(4);
  });

  it('names the Moon strip', () => { expect(labels()).toContain('Moon'); });

  it('reads the hour in the site zone', () => {
    expect(hourOfDay(new Date('2026-12-31T00:00:00Z'), 'America/Chicago')).toBe(18);
    expect(hourOfDay(new Date('2026-12-31T06:00:00Z'), 'America/Chicago')).toBe(0);
  });
});
