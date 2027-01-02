// @vitest-environment jsdom
/** Far north in summer it never gets dark. Home still has a night to talk about. */
import { beforeAll, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { NightTimeline } from '../../src/components/home/TonightWidgets';
import type { HomeData } from '../../src/components/home/useHomeData';
import type { ForecastHour } from '../../src/lib/api/planner';
import type { ObservingSite } from '../../src/lib/api/sites';
import { noDarknessHours, scoreNight } from '../../src/lib/plannerNight';
import type { TFunc } from '../../src/lib/forecastScore';

const hours = Array.from({ length: 9 }, (_, i): ForecastHour => ({
  time: new Date(Date.parse('2026-06-21T19:00:00Z') + i * 3_600_000).toISOString(), cloudCover: 0, cloudCoverLow: 0, cloudCoverMid: 0,
  cloudCoverHigh: 0, seeing: 2, transparency: null, humidity: 40, temperature: 12, dewPoint: 0, wind: 2, visibility: null, precipProb: 0, jetStream: 10, cape: 0,
}));
const t: TFunc = key => key;

beforeAll(async () => { await i18n.changeLanguage('en'); await i18n.loadNamespaces(['home', 'forecast', 'common']); });

describe('a night with no darkness', () => {
  it('draws sunset and sunrise only, with no invalid date', () => {
    const data = {
      forecast: { tonight: { sunset: '2026-06-21T20:40:00Z', sunrise: '2026-06-22T01:50:00Z', astronomicalTwilightEnd: '', astronomicalTwilightStart: '', moonIllumination: 0 } },
      hours, darkWindow: null, now: Date.parse('2026-06-21T18:00:00Z'),
    } as unknown as HomeData;
    const html = renderToStaticMarkup(
      <ThemeProvider><MemoryRouter><NightTimeline data={data} site={{ timezone: 'Europe/Oslo' } as ObservingSite} /></MemoryRouter></ThemeProvider>,
    );
    expect(html).not.toContain('Invalid Date');
    expect(html.match(/data-timeline-label/g)).toHaveLength(2);
  });
  it('does not promise dark skies', () => {
    const night = scoreNight(hours, 0, 'Europe/Oslo', null, t)!;
    expect(night.verdict!.kind).toBe('noDarkness');
    expect(night.tip).toBe('');
  });
});

describe('the Planner strip on such a night', () => {
  it('has hours to score at Oslo in June, and none past the forecast', () => {
    expect(noDarknessHours(hours, new Date('2026-06-21T10:00:00Z'), 59.91, 10.75).length).toBeGreaterThan(5);
    expect(noDarknessHours(hours, new Date('2026-06-28T10:00:00Z'), 59.91, 10.75)).toEqual([]);
  });
});
