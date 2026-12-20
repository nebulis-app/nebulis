// @vitest-environment jsdom
import { describe, it, expect, beforeAll } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { SkyBackgroundTrend } from '../../src/components/forecast/SkyBackgroundTrend';
import type { SkyTrend, SkyTrendNight, SkyTrendSetup } from '../../src/lib/api/planner';

/** The Forecast page's sky over the nights (jjmartres/nebulis#103), rendered from a seeded cache (no network). */
beforeAll(async () => {
  await i18n.changeLanguage('en');
});

function render(trend: SkyTrend): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(['sky-background', 'site-1'], trend);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <SkyBackgroundTrend siteId="site-1" isDark />
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

const n = (night: string, mag: number, moonless = true): SkyTrendNight => ({
  night, value: 0.016 * 10 ** (0.4 * mag), frames: 100, moonlessFrames: moonless ? 90 : 0, moonless,
  moonUp: moonless ? 0 : 1, moonIllumination: moonless ? 0.05 : 0.99, targetAltitude: 62, magnitudesBrighter: mag,
});

const setup = (over: Partial<SkyTrendSetup> = {}): SkyTrendSetup => ({
  key: 'zwo|605|h|bin2|e/s/arcsec2|', camera: 'ZWO ASI585MC Air', focal: 605, filter: 'H', gain: null, binning: 2, unit: 'e/s/arcsec2',
  nights: [n('2026-09-05', 0), n('2026-09-14', 0.07), n('2026-09-26', 2.32, false), n('2026-10-12', 0.1)],
  darkest: { night: '2026-09-05', value: 0.016 }, trend: null, ...over,
});

describe('SkyBackgroundTrend', () => {
  it('draws the nights like the night ribbon, with what they say on top', () => {
    const html = render({ setups: [setup()], frames: 400, nights: 4 });
    expect(html).toContain('Your sky over the nights');
    expect(html).toContain('H · ZWO ASI585MC Air · 605 mm');
    // One focusable night per dot on the rail, each telling its sky.
    expect((html.match(/role="img"/g) ?? []).length).toBe(4);
    expect(html).toContain('Your darkest moonless night');
    expect(html).toContain('8.5× as bright as your darkest moonless night (+2.32 mag)');
    // The sentence on top, the line everything is measured from, and the full Moon of late September.
    expect(html).toContain('Your moonless nights are steady: 0.1 mag between the best and the worst. The full Moon makes your sky about 8× as bright.');
    expect(html).toContain('Your darkest sky');
    expect(html).toContain('Full Moon');
    expect(html).toContain('3 moonless nights so far, over 37 days. A trend needs them spread over about a year');
  });

  it('says how the moonless sky drifts once there is a trend', () => {
    const html = render({ setups: [setup({ trend: { magnitudesPerYear: 0.12, nights: 40, days: 400 } })], frames: 400, nights: 4 });
    expect(html).toContain('Your moonless sky grows 0.12 mag brighter a year, over 40 nights and 13 months.');
  });

  it('offers one setup at a time when there are several', () => {
    const html = render({ setups: [setup(), setup({ key: 'other', filter: null, nights: [n('2026-10-12', 0)] })], frames: 500, nights: 4 });
    expect(html).toMatch(/<select\b/);
    expect(html).toContain('H · ZWO ASI585MC Air · 605 mm (4 nights)');
    expect(html).toContain('No filter · ZWO ASI585MC Air · 605 mm (1 night)');
  });

  it('says when the moonless nights vary, and leaves the Moon out when no night had it full', () => {
    const html = render({ setups: [setup({ nights: [n('2026-09-05', 0), n('2026-09-14', 0.8), n('2026-10-12', 0.3)] })], frames: 300, nights: 3 });
    expect(html).toContain('Your moonless nights vary by 0.8 mag: haze, damp air or the season.');
    expect(html).not.toContain('full Moon makes');
  });

  it('explains where the values come from when there are none yet', () => {
    expect(render({ setups: [], frames: 0, nights: 0 })).toContain('No frame has a sky value yet');
  });
});
