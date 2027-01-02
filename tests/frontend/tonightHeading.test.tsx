// @vitest-environment jsdom
/** The line over the headline: which night it is, and whether it is under way. */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { TonightHero } from '../../src/components/forecast/TonightHero';
import type { ForecastData } from '../../src/lib/api/planner';

const tonight = {
  sunset: '2026-06-21T20:40:00Z', sunrise: '2026-06-22T01:50:00Z', moonIllumination: 20, moonPhase: 'Waxing Crescent',
  moonRise: null, moonSet: null, darkHours: 0, nauticalDarkHours: 0, astronomicalTwilightEnd: '', astronomicalTwilightStart: '',
  nauticalTwilightEnd: '', nauticalTwilightStart: '',
} as ForecastData['tonight'];

function text(now: string, isTonight?: boolean) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(now));
  return renderToStaticMarkup(
    <ThemeProvider><MemoryRouter>
      <TonightHero hours={[]} tonight={tonight} timeZone="Europe/Oslo" darkWindow={null} tempUnit="celsius" selectedTime={null} onSelect={() => {}} isTonight={isTonight} />
    </MemoryRouter></ThemeProvider>,
  ).replace(/<[^>]+>/g, ' ');
}

beforeAll(async () => { await i18n.changeLanguage('en'); await i18n.loadNamespaces(['forecast', 'common']); });
afterEach(() => { vi.useRealTimers(); });

describe('in progress', () => {
  it('covers the whole night, before and after midnight', () => {
    expect(text('2026-06-21T21:00:00Z')).toContain('in progress');
    expect(text('2026-06-22T00:30:00Z')).toContain('in progress');
  });
  it('is not said before sunset or after sunrise', () => {
    expect(text('2026-06-21T19:00:00Z')).not.toContain('in progress');
    expect(text('2026-06-22T03:00:00Z')).not.toContain('in progress');
  });
});

describe('another night', () => {
  it('is named by its dates and not called Tonight', () => {
    const other = text('2026-06-20T12:00:00Z', false);
    expect(other).not.toContain('Tonight');
    expect(other).toContain('Sun, Jun 21 → Mon, Jun 22');
    expect(text('2026-06-21T12:00:00Z')).toContain('Tonight · Sun, Jun 21');
  });
});
