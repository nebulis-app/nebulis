// @vitest-environment jsdom
/** Loading, a failed request and a forecast with nothing in it are three different things on Home. */
import { beforeAll, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextClearNightWidget } from '../../src/components/home/TonightWidgets';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { HomeWidgetBody } from '../../src/components/home/WidgetBodies';
import type { HomeData } from '../../src/components/home/useHomeData';
import type { ObservingSite } from '../../src/lib/api/sites';

const site = { id: 's', latitude: 40, longitude: -100, timezone: 'UTC' } as ObservingSite;
const text = (type: 'weather' | 'moon', state: Partial<HomeData>) => renderToStaticMarkup(
  <ThemeProvider><MemoryRouter>
    <HomeWidgetBody
      data={{ forecast: undefined, forecastLoading: false, forecastError: null, hours: [], darkWindow: null, now: 0, failed: {}, ...state } as HomeData}
      site={site} widget={{ type, size: { w: 3, h: 3 } } as never}
    />
  </MemoryRouter></ThemeProvider>,
).replace(/<[^>]+>/g, ' ');

beforeAll(async () => { await i18n.changeLanguage('en'); await i18n.loadNamespaces(['home', 'forecast', 'common']); });

describe.each(['weather', 'moon'] as const)('the %s widget without a forecast', (type) => {
  it('says a failed request failed, with a way to try again', () => {
    const failed = text(type, { forecastError: new Error('down') });
    expect(failed).toContain('The forecast could not be loaded.');
    expect(failed).toContain('Retry');
  });
  it('does not claim the site has no data while loading', () => {
    expect(text(type, { forecastLoading: true })).not.toMatch(/No (forecast|Moon data)/);
  });
  it('says so only when the forecast loaded without it', () => {
    expect(text(type, {})).toMatch(/No (forecast|Moon data) for this site/);
  });
});

describe('next clear night with no later night rated', () => {
  it('does not count to nought', () => {
    const data = { forecast: { tonight: { sunset: '2026-12-31T17:00:00Z', moonIllumination: 0 }, nightRatings: [], location: { lat: 40, lon: -100 } },
      forecastLoading: false, hours: [{ time: '2026-12-31T20:00:00Z', cloudCover: 100, humidity: 50, temperature: 5, dewPoint: 0, wind: 1, precipProb: 0 }],
      darkWindow: null, now: Date.parse('2026-12-31T12:00:00Z'), failed: {} } as unknown as HomeData;
    const html = renderToStaticMarkup(
      <ThemeProvider><QueryClientProvider client={new QueryClient()}><MemoryRouter>
        <NextClearNightWidget data={data} site={{ timezone: 'UTC' } as ObservingSite} size={{ w: 3, h: 2 }} />
      </MemoryRouter></QueryClientProvider></ThemeProvider>,
    );
    expect(html).toContain('No good night in the forecast');
  });
});
