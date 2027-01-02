// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { SkyForecast } from '../../src/components/home/TonightWidgets';
import type { HomeData } from '../../src/components/home/useHomeData';
import type { ObservingSite } from '../../src/lib/api/sites';

beforeAll(async () => { await i18n.changeLanguage('en'); });

const HOUR = 3_600_000;
const start = Date.parse('2026-12-31T00:00:00Z');
// Clear all night but for the last hour, read an hour after the dark window closed.
const hours = Array.from({ length: 12 }, (_, i) => ({
  time: new Date(start + i * HOUR).toISOString(), cloudCover: i < 11 ? 5 : 90,
  temperature: 0, dewPoint: -8, humidity: 60, windSpeed: 5, visibility: 20000, precipitationProbability: 0,
}));
const data = {
  forecast: { tonight: { moonIllumination: 10, sunset: new Date(start - HOUR).toISOString() }, nightRatings: [], hourly: hours },
  hours, darkWindow: { start, end: start + 11 * HOUR }, now: start + 12 * HOUR,
  blocks: [], failed: {}, nextNightOnBoard: true,
} as unknown as HomeData;

describe('Sky forecast after the clear part of the night', () => {
  const html = () => renderToStaticMarkup(
    <ThemeProvider><QueryClientProvider client={new QueryClient()}><MemoryRouter><SkyForecast data={data} site={{ timezone: 'UTC' } as ObservingSite} /></MemoryRouter></QueryClientProvider></ThemeProvider>,
  );

  it('says the best window has passed', () => {
    expect(html()).toContain('Passed');
    expect(html()).not.toContain('No clear stretch');
  });

  it('names the score band once, under the dial, without repeating the number', () => {
    const text = html().replace(/<[^>]+>/g, '|');
    const band = text.match(/\|(Ideal|Great|Good|Fair|Poor|Bad)\|/g);
    expect(band).toHaveLength(1);
    expect(text).not.toMatch(/\d+ (Ideal|Great|Good|Fair|Poor|Bad)/);
  });
});
