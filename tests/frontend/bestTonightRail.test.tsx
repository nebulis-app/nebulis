// @vitest-environment jsdom
/**
 * Explore -> Discover's one "Best tonight" row: a telescope picker in front of two lists, the rig list for a telescope
 * and the site list for "Any telescope" (or when no telescope is added).
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import type { ExploreRow, RigTonightResult, RigTonightRow } from '../../src/lib/api/explore';
import type { ResolvedFov } from '../../src/lib/telescopeFov';

const api = vi.hoisted(() => ({
  listTelescopes: vi.fn(),
  getRigTonight: vi.fn(),
  getBestTonight: vi.fn(),
}));
vi.mock('../../src/lib/api/telescopes', async (orig) => ({ ...(await orig<object>()), listTelescopes: api.listTelescopes }));
vi.mock('../../src/lib/api/explore', async (orig) => ({ ...(await orig<object>()), getRigTonight: api.getRigTonight, getBestTonight: api.getBestTonight }));

import { BestTonightRail } from '../../src/components/explore/BestTonightRail';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

function row(id: string, name: string): ExploreRow {
  return {
    id, name, designation: id, aliases: [], type: 'Galaxy', typeCode: 'G', category: 'galaxies', constellation: 'Andromeda',
    magnitude: 4, majorAxisArcmin: 30, ra: 10, dec: 41, thumbUrl: '', showpiece: 80, isShowpiece: true,
    visibility: { kind: 'tonight', maxAlt: 70, bestFrom: 'Sep', bestTo: 'Jan', tonightMaxAlt: 70 }, tonightScore: 80,
    fit: null, isInWishlist: false, isImaged: false, libraryObjectId: null,
  };
}

function rigRow(id: string, name: string): RigTonightRow {
  return {
    ...row(id, name),
    rig: {
      fit: null, usableFrom: '2026-12-08T00:00:00Z', usableTo: '2026-12-08T05:00:00Z', usableHours: 5, flip: null,
      band: 'broadband', filters: [], moonVerdict: 'ok', moonSeparation: null, goal: { filter: 'Ha', remainingSec: 7200 },
      nightsWithRig: 0, inProgress: true,
    },
  };
}

function rigResult(results: RigTonightRow[], fov: RigTonightResult['telescope']['fov'] = { widthDeg: 2.45, heightDeg: 1.38 }): RigTonightResult {
  return {
    locationSet: true,
    telescope: { id: 'scope-1', name: 'Seestar', kind: 'seestar-s50', configId: null, configName: null, fov, narrowbandCapable: true, flipPauseMinutes: null, filters: [] },
    configs: [],
    moonIllumination: 10,
    results,
  };
}

const SCOPES = [
  { id: 'scope-1', name: 'Seestar', archivedAt: null, opticalConfigs: [] },
  { id: 'scope-2', name: 'Dwarf', archivedAt: null, opticalConfigs: [] },
];

const fov = { profileId: 'auto', widthDeg: 2.45, heightDeg: 1.38 } as unknown as ResolvedFov;
const actions = {
  wishlist: { idSet: new Set<string>(), items: [] },
  addRow: vi.fn(), planTonight: vi.fn(), planning: null, notes: {},
} as unknown as Parameters<typeof BestTonightRail>[0]['actions'];

let root: Root | null = null;
let host: HTMLDivElement;

async function mount(shown: { night?: string; dateLabel?: string } = {}): Promise<HTMLDivElement> {
  host = document.createElement('div');
  document.body.appendChild(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root = createRoot(host);
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ThemeProvider>
            <BestTonightRail siteId="site" sitesReady fov={fov} night={shown.night ?? null} dateLabel={shown.dateLabel} actions={actions} scheduledTimes={new Map()} onOpenRow={() => {}} />
          </ThemeProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await settle();
  return host;
}

async function settle() {
  for (let i = 0; i < 5; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)); });
}

async function pick(value: string) {
  const select = host.querySelector<HTMLSelectElement>('select[aria-label="Telescope"]')!;
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle();
}

beforeEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  localStorage.clear();
  vi.clearAllMocks();
  api.listTelescopes.mockResolvedValue(SCOPES);
  api.getRigTonight.mockResolvedValue(rigResult([{ ...rigRow('M31', 'Andromeda Galaxy'), best: {
    score: 90, nowScore: null, rank: 1, nowRank: null, wellPlacedNow: false, leftHours: 2.2, leftBasis: 'good', goodHours: 5,
    neededHours: 4, haveHours: { measured: 1.8, estimated: 0 }, finished: false, reasons: [{ key: 'leftToDo', hours: 2.2 }],
  } }]));
  api.getBestTonight.mockResolvedValue({ locationSet: true, results: [row('M42', 'Orion Nebula')] });
});

describe('Best tonight row', () => {
  it('plans on the other night it is showing, and names it on the button', async () => {
    const el = await mount({ night: '2026-12-27', dateLabel: 'Sun, Dec 27' });
    const button = [...el.querySelectorAll('button')].find(b => b.textContent === 'Plan Sun, Dec 27')!;
    await act(async () => { button.click(); });
    expect(actions.planTonight).toHaveBeenCalledWith(expect.objectContaining({ id: 'M31' }), { date: '2026-12-27', label: 'Sun, Dec 27' });
  });

  it('is one row: the first telescope is picked, its cards say why, and the site list is not asked for', async () => {
    const el = await mount();
    expect(el.querySelectorAll('h2')).toHaveLength(1);
    expect(el.querySelector('h2')!.textContent).toBe('Best tonight');
    expect(el.querySelector<HTMLSelectElement>('select[aria-label="Telescope"]')!.value).toBe('scope-1');
    expect(el.textContent).toContain('Andromeda Galaxy');
    // A card carries no sentences: only how much is left on something started.
    expect(el.textContent).toContain('2.2 h to go');
    expect(el.textContent).not.toContain('In progress');
    expect(el.querySelector('a[href*="/explore/all"]')!.textContent).toContain('See all');
    expect(api.getBestTonight).not.toHaveBeenCalled();
  });

  it('Any telescope shows the site list, without reasons, and is remembered', async () => {
    const el = await mount();
    await pick('any');
    expect(el.textContent).toContain('Orion Nebula');
    expect(el.textContent).not.toContain('Andromeda Galaxy');
    expect(el.textContent).not.toContain('to go');
    expect(JSON.parse(localStorage.getItem('nebulis-explore-rig')!)).toEqual({ telescopeId: null, configId: null });

    act(() => root?.unmount());
    root = null;
    const again = await mount();
    expect(again.querySelector<HTMLSelectElement>('select[aria-label="Telescope"]')!.value).toBe('any');
  });

  it('with nothing for the telescope, offers the list for any telescope', async () => {
    api.getRigTonight.mockResolvedValue(rigResult([]));
    const el = await mount();
    expect(el.textContent).toContain('Nothing suits Seestar well tonight from your site.');
    const button = [...el.querySelectorAll('button')].find(b => b.textContent === 'Show for any telescope')!;
    await act(async () => { button.click(); });
    await settle();
    expect(el.textContent).toContain('Orion Nebula');
    expect(el.querySelector<HTMLSelectElement>('select[aria-label="Telescope"]')!.value).toBe('any');
  });

  it('says a telescope with no optics gets the best targets with its goals first', async () => {
    api.getRigTonight.mockResolvedValue(rigResult([rigRow('M31', 'Andromeda Galaxy')], null));
    const el = await mount();
    expect(el.textContent).toContain('Seestar has no optical configuration yet');
    expect(el.textContent).toContain('its goals first');
  });

  it('with no telescope added, shows the site list with no picker, and hides when it is empty', async () => {
    api.listTelescopes.mockResolvedValue([]);
    const el = await mount();
    expect(el.querySelector('select')).toBeNull();
    expect(el.textContent).toContain('Orion Nebula');
    expect(api.getRigTonight).not.toHaveBeenCalled();

    act(() => root?.unmount());
    root = null;
    api.getBestTonight.mockResolvedValue({ locationSet: true, results: [] });
    const empty = await mount();
    expect(empty.querySelector('section')).toBeNull();
  });
});
