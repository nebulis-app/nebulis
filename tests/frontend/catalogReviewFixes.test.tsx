// @vitest-environment jsdom
/**
 * Findings from the catalog review of Dec 26: Explore plans on the night it shows (Q2), Control offers nothing in daylight
 * (Q17) and uses the site's minimum altitude (Q18), a picked object keeps its own type (Q19), and the Planner's chosen night
 * stays in the night row (Q14).
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { bestNowWindow, selectBestNow } from '../../src/lib/bestNow';
import type { PlannerTarget } from '../../src/lib/api/planner';
import { runAs24HourBrowser } from './helpers/clock';

const api = vi.hoisted(() => ({
  getPlannerTargets: vi.fn(),
  listPlannedSessions: vi.fn(),
  createPlannedSession: vi.fn(),
  exploreSearch: vi.fn(),
  searchSolarSystem: vi.fn(),
}));
vi.mock('../../src/lib/api/planner', async (orig) => ({ ...(await orig<object>()), getPlannerTargets: api.getPlannerTargets }));
vi.mock('../../src/lib/api/plannedSessions', async (orig) => ({ ...(await orig<object>()), listPlannedSessions: api.listPlannedSessions, createPlannedSession: api.createPlannedSession }));
vi.mock('../../src/lib/api/explore', async (orig) => ({ ...(await orig<object>()), exploreSearch: api.exploreSearch }));
vi.mock('../../src/lib/api/seestarScope', async (orig) => ({ ...(await orig<object>()), searchSolarSystem: api.searchSolarSystem }));

import { usePlanObject } from '../../src/components/explore/usePlanObject';
import { TonightCard } from '../../src/components/telescopeControl/TonightCard';
import { GotoForm, type GoToTarget } from '../../src/components/telescopeControl/MountPanel';
import { NightStripCompact } from '../../src/components/planner/NightStripCompact';
import { ExploreCard } from '../../src/components/explore/ExploreCard';
import type { ExploreRow } from '../../src/lib/api/explore';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
runAs24HourBrowser();
beforeAll(async () => { await i18n.changeLanguage('en'); });

let root: Root | null = null;
let host: HTMLElement;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

const newClient = () => new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });

async function mount(node: ReactNode, client = newClient()) {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => {
    root!.render(<ThemeProvider><QueryClientProvider client={client}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider></ThemeProvider>);
  });
  await settle();
  return host;
}

const DUSK = '2026-12-27T01:53:00Z';
const DAWN = '2026-12-27T13:04:00Z';
const MIDDAY = Date.parse('2026-12-26T17:50:00Z');
const NIGHT = Date.parse('2026-12-27T05:00:00Z');

function target(id: string, altNow: number, type = 'Galaxy'): PlannerTarget {
  return {
    id, ngcName: id, name: id, type, typeCode: 'G', constellation: null, magnitude: 8, majorAxisArcmin: 20, ra: 1, dec: 30, commonNames: [],
    altNow, azNow: 100, maxAlt: 80, maxAltTime: null, risesAt: null, setsAt: null, isInWishlist: false, isAlreadyImaged: false,
    libraryObjectId: null, bestTonightScore: 0.5,
  };
}

describe('Q17: nothing is offered in daylight', () => {
  const window = bestNowWindow({ nightStart: DUSK, nightEnd: DAWN, timelineStart: '2026-12-27T00:22:00Z', timelineEnd: '2026-12-27T14:35:00Z' });

  it('gives no targets at midday or after dawn, and gives them at night', () => {
    expect(selectBestNow([target('M13', 88)], MIDDAY, window)).toEqual([]);
    expect(selectBestNow([target('M13', 88)], Date.parse(DAWN) + 60_000, window)).toEqual([]);
    expect(selectBestNow([target('M13', 88)], NIGHT, window)).toHaveLength(1);
  });

  it('uses sunset to sunrise on a night with no astronomical dark', () => {
    const summer = bestNowWindow({ nightStart: null, nightEnd: null, timelineStart: '2026-06-21T20:30:00Z', timelineEnd: '2026-06-22T02:40:00Z' });
    expect(selectBestNow([target('M13', 60)], Date.parse('2026-06-21T23:30:00Z'), summer)).toHaveLength(1);
    expect(selectBestNow([target('M13', 60)], Date.parse('2026-06-21T12:00:00Z'), summer)).toEqual([]);
  });

  it('says when it gets dark in place of the Tonight card picks', async () => {
    const client = newClient();
    client.setQueryData(['active-site'], { minAlt: 30 });
    client.setQueryData(['control-best-now', 30], { targets: [target('M13', 88)], nightStart: DUSK, nightEnd: DAWN, observerTimezone: 'America/Phoenix' }, { updatedAt: MIDDAY });
    client.setQueryData(['control-night-window'], { nightStart: DUSK, nightEnd: DAWN, targets: [] });
    client.setQueryData(['planned-sessions', DUSK, DAWN], []);
    const el = await mount(<TonightCard isDark onPick={() => {}} />, client);
    expect(el.textContent).toContain('It is not dark yet. It gets dark at 18:53.');
    expect(el.textContent).not.toContain('M13');
  });
});

describe('Q18 and Q19: the Tonight card', () => {
  it.each([[20, ['M31', 'M42']], [40, ['M42']]])('offers what is above a site minimum of %i degrees, and picks carry the type', async (minAlt, shown) => {
    api.getPlannerTargets.mockResolvedValue({ targets: [target('M31', 30), target('M42', 55, 'Emission Nebula')], nightStart: null, nightEnd: null });
    const client = newClient();
    client.setQueryData(['active-site'], { minAlt });
    client.setQueryData(['control-night-window'], { nightStart: null, nightEnd: null, targets: [] });
    const picked: GoToTarget[] = [];
    const el = await mount(<TonightCard isDark onPick={t => picked.push(t)} />, client);
    await settle();
    expect(api.getPlannerTargets).toHaveBeenCalledWith({ minAlt, limit: 60 });
    expect(client.getQueryData(['control-best-now', minAlt])).toBeDefined();
    const buttons = [...el.querySelectorAll('button')];
    expect(buttons.map(b => b.querySelector('span')!.textContent).sort()).toEqual(shown);
    await act(async () => { buttons.find(b => b.textContent!.startsWith('M42'))!.click(); });
    expect(picked[0]).toMatchObject({ name: 'M42', objectType: 'Emission Nebula' });
  });
});

describe('Q19: the Aim form keeps the picked object\'s type', () => {
  it('passes a dark nebula on as one', async () => {
    api.searchSolarSystem.mockResolvedValue({ results: [] });
    api.exploreSearch.mockResolvedValue({ results: [{ id: 'B33', name: 'Horsehead Nebula', type: 'Dark Nebula', constellation: 'Orion', aliases: [], ra: 5.683056, dec: -2.458333, majorAxisArcmin: 6 }] });
    const onTargetChange = vi.fn();
    const el = await mount(<GotoForm isDark usable run={() => {}} id="scope" onTargetChange={onTargetChange} imaging={{ blockedReason: null, onBeforeStart: async () => true }} />);
    const input = el.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'B33');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { await new Promise(r => setTimeout(r, 300)); });
    await settle();
    const row = [...el.querySelectorAll('button')].find(b => b.textContent!.includes('Horsehead Nebula'))!;
    await act(async () => { row.click(); });
    expect(onTargetChange).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'B33', objectType: 'Dark Nebula' }));
  });
});

describe('Q2: Explore plans on the night it is showing', () => {
  it('asks the planner for that night and saves the block inside its dark window', async () => {
    api.getPlannerTargets.mockResolvedValue({ targets: [], nightStart: '2026-12-28T01:53:00Z', nightEnd: '2026-12-28T13:04:00Z', observerLat: 35.2, observerLon: -111.65, moonIllumination: 0 });
    api.listPlannedSessions.mockResolvedValue([]);
    api.createPlannedSession.mockResolvedValue({});
    let plan!: ReturnType<typeof usePlanObject>;
    function Probe() { plan = usePlanObject(null); return null; }
    await mount(<Probe />);
    await act(async () => { await plan({ objectId: 'M37', name: 'M37', ra: 5.87, dec: 32.55 }, '2026-12-27'); });
    expect(api.getPlannerTargets).toHaveBeenCalledWith({ date: '2026-12-27' });
    expect(api.createPlannedSession.mock.calls[0][0].startTime >= '2026-12-28T01:53').toBe(true);
  });

  it('names that night on the card', async () => {
    const row = {
      id: 'M37', name: 'M37', designation: 'M37', aliases: [], type: 'Open Cluster', constellation: 'Auriga', magnitude: 6, majorAxisArcmin: 20,
      visibility: { kind: 'tonight', maxAlt: 70, tonightMaxAlt: 70, bestFrom: null, bestTo: null }, fit: null, isImaged: false,
    } as unknown as ExploreRow;
    const el = await mount(<ExploreCard row={row} isDark inWishlist={false} onOpen={() => {}} onAdd={() => {}} onPlanTonight={() => {}} onOpenPlanner={() => {}} planDate="Sun, Dec 27" scheduledLabel={undefined} />);
    expect(el.textContent).toContain('Plan Sun, Dec 27');
    expect(el.textContent).not.toContain('Plan tonight');
  });
});

describe('Q14: the chosen night stays in the night row', () => {
  it('keeps its chip, with its weekday and date, among the others', async () => {
    const nights = [26, 27, 28].map(d => ({ date: new Date(2026, 11, d, 12), key: `2026-12-${d}`, score: null, moonIllumination: 80, moonPhase: 'Full Moon', plannedCount: 0, isToday: d === 26 }));
    const el = await mount(<NightStripCompact nights={nights} selectedKey="2026-12-27" onSelect={() => {}} onStep={() => {}} onOpenCalendar={() => {}} accent="#f59e0b" />);
    expect(el.querySelector('[data-testid="selected-night"]')!.textContent).toBe('Sun27');
    expect(el.querySelectorAll('[aria-current="date"]')).toHaveLength(1);
  });
});
