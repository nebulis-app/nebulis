// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { TonightPanel } from '../../src/components/objectDetail/TonightPanel';
import type { ObservingSite } from '../../src/lib/api/sites';
import { runAs24HourBrowser } from './helpers/clock';

runAs24HourBrowser();

/**
 * The object page is where someone decides whether to shoot a target tonight, so it has to say whether the Moon will be
 * in the way: how bright, how close it comes, and between which hours.
 */
beforeAll(async () => { await i18n.changeLanguage('en'); });
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const prairieView: ObservingSite = {
  id: 's', name: 'Backyard', latitude: 36.1, longitude: -97.9, timezone: 'America/Chicago', minAlt: 20, horizonProfile: [],
  visibleSkyMap: [], bortleClass: 4, isDefault: true, sortOrder: 0, createdAt: '2026-01-01T00:00:00Z',
};

function words(raHours: number, decDegrees: number, objectType: string): string {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(['sites'], [prairieView]);
  const html = renderToStaticMarkup(
    <ThemeProvider><QueryClientProvider client={client}><MemoryRouter>
      <TonightPanel raHours={raHours} decDegrees={decDegrees} objectType={objectType} site={prairieView} variant="hero" />
    </MemoryRouter></QueryClientProvider></ThemeProvider>,
  );
  return html.replace(/<title>.*?<\/title>/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
}

describe('TonightPanel: the Moon', () => {
  it('warns when a bright Moon is next to the target, with how close and when', () => {
    // 25 November 2026, the day after full: the Moon is in Gemini, beside the Jellyfish Nebula.
    vi.setSystemTime(new Date('2026-11-25T20:00:00Z'));
    const text = words(6.28, 22.5, 'Supernova Remnant');
    expect(text).toMatch(/Moon \d{2,3}% · too close for narrowband/);
    expect(text).toMatch(/Closest \d{1,2}° · \d{2}:\d{2} to \d{2}:\d{2}/);
  });

  it('says a target far from the Moon is clear of it', () => {
    // The same night, looking the other way: M57 is setting in the west while the Moon is in the east.
    vi.setSystemTime(new Date('2026-11-25T20:00:00Z'));
    const text = words(18.89, 33.03, 'Planetary Nebula');
    expect(text).toMatch(/Moon \d{2,3}% · up, but clear of the target/);
    expect(text).toMatch(/Closest \d{2,3}°/);
  });

  it('says so when the Moon is not up while it is dark', () => {
    // 8 December 2026, new Moon: it rises and sets with the Sun.
    vi.setSystemTime(new Date('2026-12-08T20:00:00Z'));
    expect(words(6.28, 22.5, 'Supernova Remnant')).toMatch(/Moon \d{1,2}% · not up while it is dark/);
  });
});
