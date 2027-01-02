// @vitest-environment jsdom
/** The line under a ranked target, the order the lists use, and the Best targets settings card. */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import type { BestResult, BestSettingsResponse } from '../../src/lib/api/planner';

const api = vi.hoisted(() => ({ getBestSettings: vi.fn(), saveBestSettings: vi.fn() }));
const explore = vi.hoisted(() => ({ getObjectBest: vi.fn() }));
vi.mock('../../src/lib/api/explore', async orig => ({ ...(await orig<object>()), ...explore }));
vi.mock('../../src/lib/api/planner', async orig => ({ ...(await orig<object>()), ...api }));
const auth = vi.hoisted(() => ({ isAdmin: false }));
vi.mock('../../src/contexts/AuthContext', () => ({ useAuth: () => auth }));

import { BestReasons } from '../../src/components/best/BestReasons';
import { BestTag } from '../../src/components/best/BestTag';
import { ObjectBest } from '../../src/components/best/ObjectBest';
import { BestTargetsSection } from '../../src/components/settings/BestTargetsSection';
import { bestOrder } from '../../src/lib/best';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const best = (over: Partial<BestResult> = {}): BestResult => ({
  score: 87, nowScore: null, rank: 1, nowRank: null, wellPlacedNow: false, leftHours: 2, leftBasis: 'good', goodHours: 3,
  neededHours: 8, haveHours: { measured: 2, estimated: 0 }, finished: false, reasons: [{ key: 'nearBestOfYear' }], ...over,
});

let root: Root;
let host: HTMLDivElement;
const show = async (node: React.ReactNode) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(<QueryClientProvider client={client}><MemoryRouter><ThemeProvider>{node}</ThemeProvider></MemoryRouter></QueryClientProvider>);
  });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  return host.textContent ?? '';
};

beforeAll(async () => { await i18n.changeLanguage('en'); });
beforeEach(() => {
  document.body.innerHTML = '';
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

describe('why a target is where it is', () => {
  it('says the reasons one to a line, without the hours breakdown', async () => {
    await show(<BestReasons best={best({
      haveHours: { measured: 0, estimated: 43 },
      reasons: [{ key: 'nearBestOfYear' }, { key: 'fillsFrame' }],
    })} />);
    expect([...host.querySelectorAll('li')].map(li => li.textContent))
      .toEqual(['Near its best night of the year', 'Fills your frame']);
    expect(host.textContent).not.toContain('43');
  });

  it('shows nothing for a server that sends no ranking', async () => {
    expect(await show(<BestReasons best={undefined} />)).toBe('');
  });

  it('orders by rank, never by score, and keeps the old order without one', () => {
    expect(bestOrder({ best: best({ rank: 1, score: 50 }) })).toBeGreaterThan(bestOrder({ best: best({ rank: 2, score: 99 }) }));
    expect(bestOrder({ tonightRank: 0.4, bestTonightScore: 0.9 })).toBe(0.4);
  });
});

describe('the one thing a list says', () => {
  it('says how much is left on something already started', async () => {
    expect(await show(<BestTag best={best({ reasons: [{ key: 'goodHours', hours: 7, need: 7.5 }, { key: 'leftToDo', hours: 2.2 }] })} />))
      .toBe('2.2 h to go');
    expect(await show(<BestTag best={best({ reasons: [{ key: 'goalLeft', hours: 3, goal: 8 }] })} />)).toBe('3 h to go');
  });

  it('says Done for a finished one, and nothing for one never started', async () => {
    expect(await show(<BestTag best={best({ finished: true, reasons: [{ key: 'finished' }] })} />)).toBe('Done');
    expect(await show(<BestTag best={best({ reasons: [{ key: 'goodHours', hours: 7, need: 4 }] })} />)).toBe('');
    expect(await show(<BestTag best={undefined} />)).toBe('');
  });
});

describe('on the object itself', () => {
  const answer = (over: Partial<BestResult>) => {
    explore.getObjectBest.mockResolvedValue({ best: best(over) });
    api.getBestSettings.mockResolvedValue(settings(true));
  };

  it('gives the reasons, with sub-frames and stacks apart', async () => {
    answer({ haveHours: { measured: 5.3, estimated: 1.7 }, leftHours: 2.2 });
    const text = await show(<ObjectBest objectId="IC410" siteId="s1" />);
    expect(explore.getObjectBest).toHaveBeenCalledWith('IC410', 's1');
    for (const part of ['Near its best night of the year', 'Good hours so far', 'From sub-frames', '5.3 h', 'From stacks only', '1.7 h', 'Still to go', '2.2 h', 'less than your integration time'])
      expect(text).toContain(part);
    expect(host.querySelector('a')?.getAttribute('href')).toBe('/settings?tab=planner');
  });

  it('shows no hours for one never shot, and nothing when it is not offered tonight', async () => {
    answer({ haveHours: { measured: 0, estimated: 0 } });
    expect(await show(<ObjectBest objectId="IC405" siteId={null} />)).not.toContain('Sub-frames');
    explore.getObjectBest.mockResolvedValue({ best: null });
    expect(await show(<ObjectBest objectId="M13" siteId={null} />)).toBe('');
  });
});

const settings = (ruleOn: boolean): BestSettingsResponse => ({
  settings: { quality: 'clean', nightStyle: 'deeper', lean: 'none', moonless: 'none', objects: 'famous', goalsBy: 'time', framing: 'normal', avoidMeridian: false, countStacked: false },
  isDefault: true, ruleOn,
});

describe('Settings -> Planner', () => {
  it('shows the rows, and counting stacked hours to an admin only', async () => {
    api.getBestSettings.mockResolvedValue(settings(true));
    auth.isAdmin = false;
    const text = await show(<BestTargetsSection isDark />);
    expect(text).toContain('Best targets');
    expect(text).not.toContain('Count stacked hours');
    auth.isAdmin = true;
    expect(await show(<BestTargetsSection isDark />)).toContain('Count stacked hours');
  });

  it('keeps the earlier card when the server ranks as before', async () => {
    api.getBestSettings.mockResolvedValue(settings(false));
    expect(await show(<BestTargetsSection isDark />)).not.toContain('Best targets');
  });
});
