// @vitest-environment jsdom
/** A plan, wishlist or observing site that could not be loaded is not an empty one. */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { PlannerPage } from '../../src/pages/PlannerPage';
import { Home } from '../../src/pages/Home';
import { ExplorePage } from '../../src/pages/ExplorePage';
import { ProjectsPage } from '../../src/pages/ProjectsPage';
import { ObservationsCalendar } from '../../src/pages/ObservationsCalendar';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The requests that fail, by name. */
const failing = vi.hoisted(() => new Set<string>());
const answer = vi.hoisted(() => <T,>(name: string, value: T) => async (): Promise<T> => {
  if (failing.has(name)) throw new Error('disk I/O error');
  return value;
});
const site = vi.hoisted(() => ({ id: 's1', name: 'Home', latitude: 40, longitude: -100, timezone: 'UTC', minAlt: 20 }));

vi.mock('../../src/lib/api/sites', async (original) => ({
  ...(await original<typeof import('../../src/lib/api/sites')>()),
  getSites: answer('sites', [site]),
  getActiveSite: answer('sites', site),
}));
vi.mock('../../src/lib/api/planner', async (original) => ({
  ...(await original<typeof import('../../src/lib/api/planner')>()),
  getForecastForSite: answer('forecast', {
    location: { lat: 40, lon: -100 }, timezone: 'UTC', daily: [], nightRatings: [],
    hourly: Array.from({ length: 9 }, (_, i) => ({
      time: `2026-10-10T0${i + 1}:00:00Z`, cloudCover: 5, cloudCoverLow: 0, cloudCoverMid: 0, cloudCoverHigh: 0,
      humidity: 40, temperature: 10, dewPoint: 0, windSpeed: 1, windGusts: 2, precipitationProbability: 0, visibility: 20000,
    })),
    tonight: {
      sunset: '2026-10-10T00:30:00Z', sunrise: '2026-10-10T12:30:00Z', moonIllumination: 0, moonPhase: 'New Moon',
      astronomicalTwilightEnd: '2026-10-10T02:00:00Z', astronomicalTwilightStart: '2026-10-10T11:00:00Z',
    },
  }),
  getPlannerTargets: answer('planner', {
    targets: [], observerTimezone: 'UTC', moonIllumination: 0, locationSet: true,
    nightStart: '2026-10-10T02:00:00Z', nightEnd: '2026-10-10T11:00:00Z',
    timelineStart: '2026-10-10T00:00:00Z', timelineEnd: '2026-10-10T13:00:00Z',
  }),
}));
vi.mock('../../src/lib/api/plannedSessions', async (original) => ({
  ...(await original<typeof import('../../src/lib/api/plannedSessions')>()),
  listPlannedSessions: answer('sessions', []),
}));
vi.mock('../../src/lib/api/wishlist', async (original) => ({
  ...(await original<typeof import('../../src/lib/api/wishlist')>()),
  getWishlist: answer('wishlist', []),
}));
vi.mock('../../src/lib/api/projects', async (original) => ({
  ...(await original<typeof import('../../src/lib/api/projects')>()),
  listProjects: answer('projects', []),
  listLooseObjects: answer('projects', { objects: [], total: 0, noSubs: [], noSubsTotal: 0 }),
}));
vi.mock('../../src/lib/api/library', async (original) => ({
  ...(await original<typeof import('../../src/lib/api/library')>()),
  getObservations: answer('observations', []),
}));
vi.mock('../../src/contexts/AuthContext', () => ({ useAuth: () => ({ isAdmin: true, isViewer: false }) }));

let root: Root | null = null;
let container: HTMLElement | null = null;
let client: QueryClient;

beforeAll(async () => {
  await i18n.changeLanguage('en');
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.scrollTo = () => {};
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
});
beforeEach(() => { failing.clear(); localStorage.clear(); });
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
});

const settle = async () => {
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
};

async function open(page: ReactElement, path = '/') {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <MemoryRouter initialEntries={[path]}>{page}</MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  ));
  await settle();
}

const text = () => document.body.textContent ?? '';
const failureCard = () => Array.from(document.querySelectorAll('[role="alert"]')).find(a => a.textContent?.includes('This could not be loaded'));
const tryAgain = () => Array.from(failureCard()?.querySelectorAll('button') ?? []).find(b => b.textContent?.includes('Try again'));
const refetch = async () => { await act(async () => { await client.refetchQueries(); }); await settle(); };

describe('the Planner', () => {
  it('shows the load card, not an empty timeline, when the plan cannot be loaded', async () => {
    failing.add('sessions');
    await open(<PlannerPage />);
    expect(failureCard()).toBeDefined();
    expect(text()).not.toMatch(/planned/i);

    failing.clear();
    act(() => tryAgain()!.click());
    await settle();
    expect(failureCard()).toBeUndefined();
  });

  it('keeps a loaded plan on screen when a later read of it fails', async () => {
    await open(<PlannerPage />);
    failing.add('sessions'); failing.add('planner'); failing.add('sites');
    await refetch();
    expect(failureCard()).toBeUndefined();
    expect(text()).toMatch(/planned/i);
  });

  it('says the place could not be loaded', async () => {
    failing.add('sites');
    await open(<PlannerPage />);
    expect(tryAgain()).toBeDefined();
    expect(text()).not.toContain('No targets match');
  });

  it('uses the same card when tonight\'s targets cannot be loaded', async () => {
    failing.add('planner');
    await open(<PlannerPage />);
    expect(tryAgain()).toBeDefined();
  });
});

describe('Home', () => {
  it('does not say nothing is planned when the plan cannot be loaded', async () => {
    failing.add('sessions');
    await open(<Home />);
    expect(text()).toContain('Sky forecast');
    expect(text()).toContain('Couldn’t load this.');
    expect(text()).not.toContain('Nothing planned yet');
  });

  it('says the place could not be loaded, not that none is set', async () => {
    failing.add('sites');
    await open(<Home />);
    expect(tryAgain()).toBeDefined();
    expect(text()).not.toContain('need a location');
    expect(text()).not.toContain('No visible targets tonight');
    expect(text()).not.toContain('Not set');
  });
});

describe('Explore', () => {
  it('does not call a wishlist empty when it cannot be loaded', async () => {
    failing.add('wishlist');
    await open(<ExplorePage />, '/explore?tab=wishlist');
    expect(tryAgain()).toBeDefined();
    expect(text()).not.toContain('Nothing on your wishlist yet');
  });

  it('says the plan could not be loaded on the wishlist tab', async () => {
    failing.add('sessions');
    await open(<ExplorePage />, '/explore?tab=wishlist');
    expect(tryAgain()).toBeDefined();
  });

  it('says the place could not be loaded, not that nothing is up', async () => {
    failing.add('sites');
    await open(<ExplorePage />, '/explore');
    expect(tryAgain()).toBeDefined();
    expect(text()).not.toContain('Nothing worth imaging');
  });
});

describe('Projects and Observations', () => {
  it('offers Try again for projects', async () => {
    failing.add('projects');
    await open(<ProjectsPage />);
    expect(tryAgain()).toBeDefined();
  });

  it('offers Try again for observations', async () => {
    failing.add('observations');
    await open(<ObservationsCalendar />);
    expect(tryAgain()).toBeDefined();
  });
});
