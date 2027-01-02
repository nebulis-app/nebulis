// @vitest-environment jsdom
/** A plan change the server refuses is taken back on screen. The page has to say so. */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { PlannerPage } from '../../src/pages/PlannerPage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const sessions = vi.hoisted(() => ({
  listPlannedSessions: vi.fn(),
  createPlannedSession: vi.fn(),
  updatePlannedSession: vi.fn(),
  deletePlannedSession: vi.fn(),
}));
vi.mock('../../src/lib/api/plannedSessions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/lib/api/plannedSessions')>()),
  ...sessions,
}));
vi.mock('../../src/lib/api/sites', async (importOriginal) => {
  const site = { id: 's1', name: 'Home', latitude: 40, longitude: -100, timezone: 'UTC' };
  return {
    ...(await importOriginal<typeof import('../../src/lib/api/sites')>()),
    getSites: async () => [site],
    getActiveSite: async () => site,
  };
});
vi.mock('../../src/lib/api/planner', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/lib/api/planner')>()),
  // Circumpolar from the site, so it is up whenever the test runs.
  getPlannerTargets: async () => ({
    targets: [{
      id: 'NGC188', ngcName: 'NGC188', name: 'NGC188', type: 'Open Cluster', typeCode: 'OCl', constellation: 'Cepheus', magnitude: 8,
      majorAxisArcmin: 15, ra: 0.8, dec: 85.3, commonNames: [], altNow: 40, azNow: 0, maxAlt: 45, maxAltTime: null, risesAt: null,
      setsAt: null, isInWishlist: false, isAlreadyImaged: false, libraryObjectId: null,
    }],
    observerTimezone: 'UTC', moonIllumination: 0, locationSet: true,
  }),
}));
vi.mock('../../src/contexts/AuthContext', () => ({ useAuth: () => ({ isAdmin: true, isViewer: false }) }));

let root: Root | null = null;
let container: HTMLElement | null = null;

beforeAll(async () => {
  await i18n.changeLanguage('en');
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.scrollTo = () => {};
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  // Everything this test does not care about answers as a server that is not there.
  vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
});

const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });

async function openWithOneBlock() {
  // A block inside whatever window the page asks for, so the test does not depend on today's date.
  sessions.listPlannedSessions.mockImplementation(async ({ from }: { from: string }) => {
    const start = new Date(new Date(from).getTime() + 4 * 3_600_000);
    return [{
      id: 7, objectId: 'M31', objectName: 'M31', ra: 10.68, dec: 41.27, notes: '', framingSetup: null,
      startTime: start.toISOString(), endTime: new Date(start.getTime() + 3_600_000).toISOString(),
      createdAt: '', updatedAt: '',
    }];
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <MemoryRouter>
          <PlannerPage />
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  ));
  for (let i = 0; i < 5; i++) await settle();
}

const remove = () => document.querySelector<HTMLButtonElement>('[aria-label="Remove scheduled block"]');
const alerts = () => Array.from(document.querySelectorAll('[role="alert"]')).map(a => a.textContent);
const MESSAGE = 'Your change to the plan was not saved. Try again.';

describe('a refused plan change', () => {
  it('puts the block back and says the change was not saved, until a later change works', async () => {
    sessions.deletePlannedSession.mockRejectedValueOnce(new Error('refused')).mockResolvedValueOnce({ deleted: true });
    await openWithOneBlock();
    expect(remove()).not.toBeNull();
    expect(alerts()).not.toContain(MESSAGE);

    act(() => remove()!.click());
    await settle();
    expect(sessions.deletePlannedSession).toHaveBeenCalledTimes(1);
    expect(remove()).not.toBeNull();
    expect(alerts()).toContain(MESSAGE);

    act(() => remove()!.click());
    await settle();
    expect(alerts()).not.toContain(MESSAGE);
  });
});

describe('the plus button', () => {
  it('plans a target once when it is pressed twice quickly', async () => {
    sessions.createPlannedSession.mockReset().mockImplementation(() => new Promise(() => {}));
    await openWithOneBlock();
    const plus = document.querySelector<HTMLButtonElement>('[aria-label="Add NGC188 to the plan"]');
    expect(plus).not.toBeNull();
    act(() => { plus!.click(); plus!.click(); });
    await settle();
    expect(sessions.createPlannedSession).toHaveBeenCalledTimes(1);
    // A double click by hand: the second press comes after the first block is on the night.
    await settle();
    act(() => document.querySelector<HTMLButtonElement>('[aria-label="Add NGC188 to the plan"]')?.click());
    await settle();
    expect(sessions.createPlannedSession).toHaveBeenCalledTimes(1);
  });
});
