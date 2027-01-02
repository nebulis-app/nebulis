// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import i18n, { loadLanguage } from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { choosePaneTelescope, defaultCompanion, isPairImages, pairHref, pickCompanion, pickTelescope, readRemembered, remember, REMEMBER_KEY } from '../../src/lib/controlTelescope';
import { OpsTabs } from '../../src/components/telescopeControl/ops/OpsTabs';
import { panelId, tabId } from '../../src/components/telescopeControl/ops/helpers';
import { TelescopeSwitcher } from '../../src/components/telescopeControl/TelescopeSwitcher';
import { ControlCenter } from '../../src/pages/ControlCenter';

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

const scopes = [
  { id: 'a', online: false },
  { id: 'b', online: true },
  { id: 'c', online: true },
];

describe('which telescope the control center shows', () => {
  it('shows the one in the address', () => {
    expect(pickTelescope(scopes, 'c', 'a')).toBe('c');
  });

  it('falls back to the one used last when the address names none', () => {
    expect(pickTelescope(scopes, null, 'a')).toBe('a');
  });

  it('ignores an address or a memory that names a telescope that is gone, or is not a Seestar', () => {
    expect(pickTelescope(scopes, 'gone', 'also-gone')).toBe('b');
    expect(pickTelescope(scopes, 'gone', 'c')).toBe('c');
  });

  it('prefers a telescope that is online, then the first one', () => {
    expect(pickTelescope(scopes, null, null)).toBe('b');
    expect(pickTelescope([{ id: 'x', online: false }, { id: 'y', online: null }], null, null)).toBe('x');
  });

  it('has nothing to show without a Seestar', () => {
    expect(pickTelescope([], 'a', 'a')).toBeNull();
  });
});

describe('remembering the telescope', () => {
  it('keeps it for the next visit', () => {
    remember('b');
    expect(localStorage.getItem(REMEMBER_KEY)).toBe('b');
    expect(readRemembered()).toBe('b');
  });

  it('carries on when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(readRemembered()).toBeNull();
    expect(() => remember('b')).not.toThrow();
  });
});

function page(node: ReactElement, client = new QueryClient()): string {
  return renderToStaticMarkup(
    <ThemeProvider><QueryClientProvider client={client}><MemoryRouter initialEntries={['/control']}>{node}</MemoryRouter></QueryClientProvider></ThemeProvider>,
  );
}

describe('telescope switcher', () => {
  const list = [
    { id: 'seestar 1', name: 'Backyard S50', color: '#3b82f6', model: 'Seestar S50', online: true },
    { id: 'seestar-2', name: 'Roof S30', color: '#f97316', model: 'Seestar S30 Pro', online: false },
    { id: 'seestar-3', name: 'Spare', color: '#10b981', model: '', online: null },
  ];

  it('links each telescope to its own address, keeping the tab, and marks the current one', () => {
    const markup = page(<TelescopeSwitcher isDark scopes={list} activeId="seestar-2" search="?tab=setup" />);
    expect(markup).toContain('href="/control/seestar%201?tab=setup"');
    expect(markup).toContain('href="/control/seestar-2?tab=setup"');
    expect(markup.match(/aria-current="page"/g)).toHaveLength(1);
    for (const text of ['Backyard S50', 'Roof S30', 'Spare', 'Manage telescopes', 'Online', 'Offline', 'Checking']) expect(markup).toContain(text);
    expect(markup).not.toMatch(/telescopeControl\./);
  });

  it('reads in every language', async () => {
    for (const lang of ['de', 'es', 'fr', 'nl', 'it', 'pl', 'pt']) {
      await loadLanguage(lang);
      expect(page(<TelescopeSwitcher isDark scopes={list} activeId="seestar-2" search="" />)).not.toMatch(/telescopeControl\./);
    }
    await i18n.changeLanguage('en');
  });
});

describe('control center page', () => {
  it('says how to add a telescope when there is none, naming what each kind gets', () => {
    const client = new QueryClient();
    // A DWARF II takes no shooting schedule, so it has no page here.
    client.setQueryData(['telescopes'], [{ id: 'd1', name: 'Dwarf', kind: 'dwarf-2', archivedAt: null }]);
    const markup = page(<ControlCenter />, client);
    for (const text of ['Add a telescope to use Control', 'Seestar', 'ASIAIR', 'Open Settings']) expect(markup).toContain(text);
    expect(markup).toContain('href="/settings?tab=hardware"');
    expect(markup).not.toContain('Ask an admin');
  });

  it('lists a DWARF 3 and shows the plan it holds instead of live control', () => {
    const client = new QueryClient();
    client.setQueryData(['telescopes'], [{ id: 'd3', name: 'Field DWARF', kind: 'dwarf-3', archivedAt: null, color: '#fff', model: 'DWARF 3' }]);
    client.setQueryData(['dwarf-telescopes'], [{ id: 'd3', name: 'Field DWARF', kind: 'dwarf-3', modelLabel: 'DWARF 3', host: '192.0.2.10', exposures: [], gainMin: 0, gainMax: 0, gainStep: 1, gains: [], filters: [], fieldTested: true }]);
    const markup = renderToStaticMarkup(
      <ThemeProvider><QueryClientProvider client={client}><MemoryRouter initialEntries={['/control/d3']}><Routes><Route path="/control/:id" element={<ControlCenter />} /></Routes></MemoryRouter></QueryClientProvider></ThemeProvider>,
    );
    expect(markup).toContain('Field DWARF');
    expect(markup).toContain('Plan set on the telescope');
    expect(markup).not.toContain('No Seestar set up yet');
  });

  it('does not list an archived Seestar', () => {
    const client = new QueryClient();
    client.setQueryData(['telescopes'], [{ id: 's1', name: 'Old S50', kind: 'seestar-s50', archivedAt: 1700000000000, color: '#fff', model: '' }]);
    expect(page(<ControlCenter />, client)).toContain('Add a telescope to use Control');
  });

  // The suite renders without a signed-in admin, which is what a viewer gets.
  it('tells a non-admin whose only device is an ASIAIR to ask an admin, not to add one', async () => {
    const client = new QueryClient();
    client.setQueryData(['telescopes'], [{ id: 'x', name: 'Rig', kind: 'asiair', archivedAt: null, color: '#fff', model: '' }]);
    const markup = page(<ControlCenter />, client);
    expect(markup).toContain('Ask an admin');
    expect(markup).not.toContain('Add a telescope');
    expect(markup).not.toContain('href="/settings?tab=hardware"');
    for (const lang of ['de', 'es', 'fr', 'nl', 'it', 'pl', 'pt', 'en']) {
      await loadLanguage(lang);
      expect(page(<ControlCenter />, client)).not.toMatch(/telescopeControl\./);
    }
  });
});

describe('side by side', () => {
  const two = [{ id: 'a', online: true }, { id: 'b', online: true }];
  const one = [{ id: 'a', online: true }];

  it('reads the second telescope from the address', () => {
    expect(pickCompanion(two, 'a', 'b', false)).toBe('b');
    expect(pickCompanion(two, 'a', null, false)).toBeNull();
    expect(pickCompanion(two, 'a', 'gone', true)).toBeNull();
  });

  it('shows the same telescope twice only when testing', () => {
    expect(pickCompanion(one, 'a', 'a', false)).toBeNull();
    expect(pickCompanion(one, 'a', 'a', true)).toBe('a');
  });

  it('offers another telescope, or the same one only when testing, or nothing', () => {
    expect(defaultCompanion(two, 'a', false)).toBe('b');
    expect(defaultCompanion(one, 'a', false)).toBeNull();
    expect(defaultCompanion(one, 'a', true)).toBe('a');
  });

  it('swaps the panes when one pane picks the telescope the other shows', () => {
    expect(choosePaneTelescope({ first: 'a', second: 'b' }, 'first', 'b', false)).toEqual({ first: 'b', second: 'a' });
    expect(choosePaneTelescope({ first: 'a', second: 'b' }, 'second', 'c', false)).toEqual({ first: 'a', second: 'c' });
    expect(choosePaneTelescope({ first: 'a', second: 'a' }, 'second', 'a', true)).toEqual({ first: 'a', second: 'a' });
  });

  it('builds an address that keeps the rest of the query and drops the tab', () => {
    expect(pairHref({ first: 'seestar 1', second: 'b' }, '?tab=setup&x=1')).toBe('/control/seestar%201?x=1&with=b');
    expect(pairHref({ first: 'a', second: 'b' }, '?x=1', true)).toBe('/control/a?x=1&with=b&view=images');
    expect(pairHref({ first: 'a', second: 'b' }, '?x=1&view=images', false)).toBe('/control/a?x=1&with=b');
    expect(isPairImages('?with=b&view=images')).toBe(true);
    expect(isPairImages('?with=b')).toBe(false);
    expect(isPairImages('?view=controls')).toBe(false);
  });

  it('gives each pane its own tab and panel ids', () => {
    expect(tabId('operate', '-first')).not.toBe(tabId('operate', '-second'));
    expect(panelId('setup', '-second')).toBe('ops-panel-setup-second');
    expect(tabId('operate')).toBe('ops-tab-operate');
    const markup = page(<><OpsTabs active="operate" onChange={() => {}} suffix="-first" /><OpsTabs active="operate" onChange={() => {}} suffix="-second" /></>);
    const ids = [...markup.matchAll(/ id="(ops-tab-[a-z]+-(?:first|second))"/g)].map(m => m[1]);
    // Four tabs (Operate, Instruments, Setup, History) in each of the two panes.
    expect(ids).toHaveLength(8);
    expect(new Set(ids).size).toBe(8);
  });

  it('points each pane\'s pills at that pane and offers the way back to one telescope', () => {
    const list = [
      { id: 'a', name: 'Backyard', color: '#3b82f6', model: '', online: true },
      { id: 'b', name: 'Roof', color: '#f97316', model: '', online: true },
    ];
    const pair = { first: 'a', second: 'b' };
    const markup = page(
      <TelescopeSwitcher isDark scopes={list} activeId="b" search="" hrefFor={id => pairHref(choosePaneTelescope(pair, 'second', id, false), '')} pairLink={{ to: '/control/a', label: 'Single view' }} />,
    );
    expect(markup).toContain('href="/control/b?with=a"');
    expect(markup).toContain('href="/control/a?with=b"');
    expect(markup).toContain('Single view');
    expect(markup).toContain('href="/control/a"');
  });

  it('puts a Side by side button on a single view when there is a second telescope, and reads in every language', async () => {
    const client = new QueryClient();
    const kinds = { kind: 'seestar-s50', archivedAt: null, color: '#fff', model: '' };
    client.setQueryData(['telescopes'], [{ id: 'a', name: 'Backyard', ...kinds }, { id: 'b', name: 'Roof', ...kinds }]);
    const render = (address = '/control/a') => renderToStaticMarkup(
      <ThemeProvider><QueryClientProvider client={client}><MemoryRouter initialEntries={[address]}><Routes><Route path="/control/:id" element={<ControlCenter />} /></Routes></MemoryRouter></QueryClientProvider></ThemeProvider>,
    );
    const markup = render();
    expect(markup).toContain('href="/control/a?with=b"');
    expect(markup).toContain('Full controls');
    expect(markup).toContain('Image only');
    expect(markup).toContain('href="/control/a?with=b&amp;view=images"');
    expect(markup).toContain('aria-haspopup="menu"');
    // Image only is just the two pictures and the way out: no control bars, tabs or cards.
    const images = render('/control/a?with=b&view=images');
    expect(images).toContain('role="dialog"');
    expect(images).toContain('title="Exit image only"');
    expect(images).toContain('href="/control/a?with=b"');
    expect(images).not.toContain('Stop all');
    expect(images).not.toContain('Imaging mission');
    for (const lang of ['de', 'es', 'fr', 'nl', 'it', 'pl', 'pt', 'en']) {
      await loadLanguage(lang);
      expect(render()).not.toMatch(/telescopeControl\./);
      expect(render('/control/a?with=b&view=images')).not.toMatch(/telescopeControl\./);
    }
  });

  describe('a DWARF has no live view, so it is never side by side', () => {
    const render = (address: string, kinds: Record<string, string>) => {
      const client = new QueryClient();
      client.setQueryData(['telescopes'], Object.entries(kinds).map(([id, kind]) => ({ id, name: id, kind, archivedAt: null, color: '#fff', model: '' })));
      return renderToStaticMarkup(
        <ThemeProvider><QueryClientProvider client={client}><MemoryRouter initialEntries={[address]}><Routes><Route path="/control/:id" element={<ControlCenter />} /></Routes></MemoryRouter></QueryClientProvider></ThemeProvider>,
      );
    };
    const mixed = { s: 'seestar-s50', d: 'dwarf-3' };

    it('is not offered when the only other telescope is a DWARF', () => {
      expect(render('/control/s', mixed)).not.toContain('?with=d');
    });

    it('is not offered from the DWARF\'s own page', () => {
      expect(render('/control/d', { ...mixed, t: 'seestar-s50' })).not.toContain('with=');
    });

    it('offers the other Seestar, skipping a DWARF listed before it', () => {
      expect(render('/control/s', { ...mixed, t: 'seestar-s50' })).toContain('href="/control/s?with=t"');
    });

    it('shows one telescope for an old link that pairs a DWARF', () => {
      for (const address of ['/control/s?with=d', '/control/d?with=s']) {
        expect(render(address, mixed)).not.toContain('min-[1200px]:grid-cols');
        // Nor do the pills carry the old pairing to the next page.
        expect(render(address, mixed)).not.toContain(address.split('with=')[1] === 'd' ? 'with=d' : 'with=');
      }
      expect(render('/control/d?with=s', mixed)).toContain('Plan set on the telescope');
    });

    it('opens the DWARF on its own page from a pane\'s pills', () => {
      const markup = render('/control/s?with=t', { ...mixed, t: 'seestar-s50' });
      expect(markup).toContain('min-[1200px]:grid-cols-2');
      expect(markup.match(/href="\/control\/d"/g)).toHaveLength(2);
    });
  });

  it('simulates two telescopes with the same one in both panes, each pane with its own ids', () => {
    const client = new QueryClient();
    client.setQueryData(['telescopes'], [{ id: 'a', name: 'Backyard', kind: 'seestar-s50', archivedAt: null, color: '#fff', model: '' }]);
    const markup = renderToStaticMarkup(
      <ThemeProvider><QueryClientProvider client={client}><MemoryRouter initialEntries={['/control/a?with=a']}><Routes><Route path="/control/:id" element={<ControlCenter />} /></Routes></MemoryRouter></QueryClientProvider></ThemeProvider>,
    );
    expect(markup).toContain('min-[1200px]:grid-cols-2');
    expect(markup.match(/aria-label="Single view"|>Single view</g)).toHaveLength(1);
    expect(markup).toContain('href="/control/a"');
  });
});
