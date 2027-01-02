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
 * The object page names a target's peak twice in one card: "Climbs to 87° around 01:01" and, on the chart, "Peak tonight, 01:00".
 * Each was worked out on a sampling grid of its own, and near the zenith, where the path is flat for minutes, the two named
 * different minutes. They now share `peakAltitude`; this pins that the two sentences agree.
 */
beforeAll(async () => { await i18n.changeLanguage('en'); });
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const site = (latitude: number, longitude: number, timezone: string): ObservingSite => ({
  id: 's', name: 'Backyard', latitude, longitude, timezone, minAlt: 20, horizonProfile: [], visibleSkyMap: [], bortleClass: 4,
  isDefault: true, sortOrder: 0, createdAt: '2026-01-01T00:00:00Z',
});

function render(raHours: number, decDegrees: number, s: ObservingSite): string {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(['sites'], [s]);
  return renderToStaticMarkup(
    <ThemeProvider><QueryClientProvider client={client}><MemoryRouter>
      <TonightPanel raHours={raHours} decDegrees={decDegrees} site={s} variant="hero" />
    </MemoryRouter></QueryClientProvider></ThemeProvider>,
  );
}

const text = (html: string) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');

describe('TonightPanel: the sentence and the chart name the same peak', () => {
  // `now` is in the site's daytime: while it is night the chart shows a live reading, not the peak.
  const afternoon = '2026-11-22T20:00:00Z'; // 14:00 in Chicago
  const cases: [string, number, number, ObservingSite, string][] = [
    ['a target that passes almost overhead (IC 410, Prairie View)', 5.378, 33.37, site(36.1, -97.9, 'America/Chicago'), afternoon],
    ['the same target from another zone', 5.378, 33.37, site(36.1, -97.9, 'UTC'), afternoon],
    ['an ordinary altitude (M31)', 0.712, 41.27, site(36.1, -97.9, 'America/Chicago'), afternoon],
    ['a target low in the south (M42 from 45°N)', 5.588, -5.39, site(45, -93, 'America/Chicago'), afternoon],
    ['an overhead pass at another longitude (M13 from Spain)', 16.695, 36.46, site(36.5, 2.0, 'Europe/Madrid'), '2026-11-22T12:00:00Z'],
  ];

  it('says a target that is already sinking when the night starts is highest then, not that it climbs (IC 1396 in December)', () => {
    vi.setSystemTime(new Date('2026-12-27T20:00:00Z'));
    const words = text(render(21.649, 57.49, site(40, -104, 'America/Denver')));
    const sentence = /Best at nightfall: (\d+)° at (\d{2}:\d{2})/.exec(words);
    expect(words).not.toContain('Climbs to');
    expect(sentence![2]).toBe(/Peak tonight, (\d{2}:\d{2})/.exec(words)![1]);
  });

  for (const [name, ra, dec, s, now] of cases) {
    it(`${name}`, () => {
      vi.setSystemTime(new Date(now));
      const words = text(render(ra, dec, s));
      const sentence = /(?:Climbs to|Best at nightfall:) (\d+)° (?:around|at) (\d{2}:\d{2})/.exec(words);
      const caption = /Peak tonight, (\d{2}:\d{2})/.exec(words);
      expect(sentence, 'the sentence is on the card').not.toBeNull();
      expect(caption, 'the chart caption is on the card').not.toBeNull();
      expect(sentence![2]).toBe(caption![1]);
    });
  }
});
