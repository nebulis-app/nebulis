// @vitest-environment jsdom
/** Home, Forecast and Planner read one forecast, so one night has one score, one best window and one cloud figure. */
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { PlannerPage } from '../../src/pages/PlannerPage';
import { ForecastPage } from '../../src/pages/ForecastPage';
import { Home } from '../../src/pages/Home';
import { nightWindowFor } from '../../src/lib/nightWindow';
import { DEFAULT_WINDOW_PREFS } from '../../src/lib/imagingWindow';
import { moonTimesForNight } from '../../server/lib/moonTimes';
import { plannerMoonIntervals } from '../../server/lib/plannerNight';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const site = vi.hoisted(() => ({ id: 's1', name: 'Home', latitude: 40, longitude: -100, timezone: 'UTC', minAlt: 20 }));
/** Filled in below, once the night's real twilight times are known. */
const data = vi.hoisted(() => ({ forecast: null as unknown, planner: null as unknown }));

vi.mock('../../src/lib/api/sites', async (original) => ({
  ...(await original<typeof import('../../src/lib/api/sites')>()),
  getSites: async () => [site],
  getActiveSite: async () => site,
}));
vi.mock('../../src/lib/api/planner', async (original) => ({
  ...(await original<typeof import('../../src/lib/api/planner')>()),
  getForecastForSite: async () => data.forecast,
  getPlannerTargets: async () => data.planner,
}));
vi.mock('../../src/lib/api/plannedSessions', async (original) => ({
  ...(await original<typeof import('../../src/lib/api/plannedSessions')>()),
  listPlannedSessions: async () => [],
}));
vi.mock('../../src/contexts/AuthContext', () => ({ useAuth: () => ({ isAdmin: true, isViewer: false }) }));

const NOW = new Date('2026-10-09T23:00:00Z');
const night = nightWindowFor(new Date(2026, 9, 9, 12), site.latitude, site.longitude, DEFAULT_WINDOW_PREFS)!;
const HOUR = 3_600_000;
const firstHour = Math.ceil(night.start.getTime() / HOUR) * HOUR;
/** Model noise: cloud that jumps from one hour to the next, the case smoothing is for. */
const CLOUD = [0, 0, 0, 90, 0, 0, 0, 80, 0, 100, 0, 100, 100, 100];

data.forecast = {
  location: { lat: 40, lon: -100 }, timezone: 'UTC', units: { temperature: 'celsius', wind: 'kmh' },
  hourly: CLOUD.map((cloudCover, i) => ({
    time: new Date(firstHour + (i - 2) * HOUR).toISOString(),
    cloudCover, cloudCoverLow: 0, cloudCoverMid: 0, cloudCoverHigh: 0, seeing: 2, transparency: null,
    humidity: 40, temperature: 10, dewPoint: 0, wind: 5, visibility: 20000, precipProb: 0, jetStream: 20, cape: 0,
  })),
  tonight: {
    sunset: new Date(night.start.getTime() - 1.5 * HOUR).toISOString(), sunrise: new Date(night.end.getTime() + 1.5 * HOUR).toISOString(),
    moonIllumination: 0, moonPhase: 'New Moon', moonRise: null, moonSet: null, darkHours: 10, nauticalDarkHours: 11,
    astronomicalTwilightEnd: night.start.toISOString(), astronomicalTwilightStart: night.end.toISOString(),
    nauticalTwilightEnd: night.start.toISOString(), nauticalTwilightStart: night.end.toISOString(),
  },
  nightRatings: [],
  sources: { weather: 'open-meteo', seeing: null },
};
data.planner = {
  targets: [], totalVisible: 0, observerTimezone: 'UTC', moonIllumination: 0, moonPhase: 'New Moon', locationSet: true,
  observerLat: 40, observerLon: -100,
  nightStart: night.start.toISOString(), nightEnd: night.end.toISOString(),
  sunset: new Date(night.start.getTime() - 1.5 * HOUR).toISOString(), sunrise: new Date(night.end.getTime() + 1.5 * HOUR).toISOString(),
  timelineStart: new Date(night.start.getTime() - 1.5 * HOUR).toISOString(), timelineEnd: new Date(night.end.getTime() + 1.5 * HOUR).toISOString(),
};

let root: Root | null = null;
let container: HTMLElement | null = null;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  await i18n.changeLanguage('en');
  await i18n.loadNamespaces(['forecast', 'planner', 'home', 'common']);
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.scrollTo = () => {};
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
});
afterAll(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
});

async function open(page: ReactElement): Promise<HTMLElement> {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <MemoryRouter>{page}</MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  ));
  for (let i = 0; i < 8; i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  return container;
}

/** The number in the middle of a score dial of the given pixel size. */
const dial = (el: Element, size: number) => Number(el.querySelector(`div[style*="width: ${size}px"] span.tabular-nums`)?.textContent);
const clock = String.raw`\d{1,2}(?::\d\d)?(?:\s?[AP]M)?`;
/** The two clock times that follow a label, joined the same way whatever the page puts between them. */
function times(text: string, label: string): string {
  const found = new RegExp(`${label}\\s*(${clock})\\s*(?:to|–)\\s*(${clock})`, 'i').exec(text);
  return found ? `${found[1]} - ${found[2]}` : `no times after ${label}`;
}

describe('one night, three pages', () => {
  it('gives the same score, best window and cloud on Home, Forecast and Planner', async () => {
    const home = await open(<Home />);
    const card = home.querySelector('a[href="/forecast?tab=tonight"].flex-1')!;
    const homeNight = {
      score: dial(card, 64),
      window: times(card.textContent!, 'Best window'),
      cloud: Number(/Cloud\s*(\d+)%/i.exec(card.textContent!)?.[1]),
    };
    act(() => root!.unmount());
    home.remove();

    const forecast = await open(<ForecastPage />);
    const forecastNight = { score: dial(forecast, 104), window: times(forecast.textContent!, 'Best window') };
    act(() => root!.unmount());
    forecast.remove();

    const planner = await open(<PlannerPage />);
    const stripBar = planner.querySelector<HTMLElement>('button[aria-current="date"] div[style*="width"]');
    const plannerNight = {
      score: dial(planner, 36),
      window: times(planner.textContent!, 'Clearest'),
      cloud: Number(/(\d+)% cloud/.exec(planner.textContent!)?.[1]),
    };

    expect(homeNight.score).toBeGreaterThan(0);
    expect(forecastNight).toEqual({ score: homeNight.score, window: homeNight.window });
    expect(plannerNight).toEqual(homeNight);
    expect(parseInt(stripBar!.style.width, 10)).toBe(homeNight.score);
  });
});

describe('one moonrise, three pages', () => {
  it('shows the same minute on Home, Forecast and Planner', async () => {
    // Flagstaff, 26 Dec 2026. MET Norway gives moonrise 20:45 and moonset 10:32; the pages said 8:33, 8:34 and 8:32 PM.
    const [lat, lon] = [35.198, -111.651];
    const timezone = 'America/Phoenix';
    Object.assign(site, { latitude: lat, longitude: lon, timezone });
    vi.setSystemTime(new Date('2026-12-26T22:00:00Z'));
    const dark = nightWindowFor(new Date(2026, 11, 26, 12), lat, lon, DEFAULT_WINDOW_PREFS)!;
    const sunset = new Date(dark.start.getTime() - 1.5 * HOUR);
    const sunrise = new Date(dark.end.getTime() + 1.5 * HOUR);
    const { rise, set } = moonTimesForNight(sunset, sunrise, lat, lon);
    const first = data.forecast as { tonight: object; hourly: { time: string }[] };
    data.forecast = {
      ...first, location: { lat, lon }, timezone,
      hourly: first.hourly.map((h, i) => ({ ...h, time: new Date(Math.ceil(dark.start.getTime() / HOUR) * HOUR + (i - 2) * HOUR).toISOString() })),
      tonight: {
        ...first.tonight, moonIllumination: 90, moonPhase: 'Waning Gibbous', moonRise: rise!.toISOString(), moonSet: set!.toISOString(),
        sunset: sunset.toISOString(), sunrise: sunrise.toISOString(),
        astronomicalTwilightEnd: dark.start.toISOString(), astronomicalTwilightStart: dark.end.toISOString(),
        nauticalTwilightEnd: dark.start.toISOString(), nauticalTwilightStart: dark.end.toISOString(),
      },
    };
    data.planner = {
      ...(data.planner as object), observerTimezone: timezone, observerLat: lat, observerLon: lon, moonIllumination: 90, moonPhase: 'Waning Gibbous',
      nightStart: dark.start.toISOString(), nightEnd: dark.end.toISOString(), sunset: sunset.toISOString(), sunrise: sunrise.toISOString(),
      timelineStart: sunset.toISOString(), timelineEnd: sunrise.toISOString(),
      moonUpIntervals: plannerMoonIntervals({ start: sunset, end: sunrise }, lat, lon),
    };
    const after = (text: string, label: string) => new RegExp(`${label}\\s*(${clock})`).exec(text)?.[1];

    const seen: Record<string, string | undefined> = {};
    const home = await open(<Home />);
    seen.home = after(home.textContent!, 'Rises');
    act(() => root!.unmount());
    home.remove();
    const forecast = await open(<ForecastPage />);
    seen.forecast = after(forecast.textContent!, 'Rises');
    act(() => root!.unmount());
    forecast.remove();
    const planner = await open(<PlannerPage />);
    seen.planner = after(planner.textContent!, 'Moonrise');
    seen.plannerFilter = after(planner.textContent!, 'Broadband until');

    // The timeline runs past sunrise, where this Moon is still up: its end is no moonset.
    expect(planner.textContent).not.toContain('Moonset');
    expect(seen).toEqual({ home: '8:45 PM', forecast: '8:45 PM', planner: '8:45 PM', plannerFilter: '8:45 PM' });
  });
});
