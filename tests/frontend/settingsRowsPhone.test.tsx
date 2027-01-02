// @vitest-environment jsdom
// On a phone the telescope and observing site rows are two short lines, and their icon actions are one menu with words.
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../src/i18n';
import { ConnectionSection } from '../../src/components/settings/ConnectionSection';
import { SiteManagerList } from '../../src/components/settings/SiteManagerList';

const api = vi.hoisted(() => ({
  listTelescopes: vi.fn(), deleteTelescope: vi.fn(), updateTelescope: vi.fn(), archiveTelescope: vi.fn(),
  unarchiveTelescope: vi.fn(), getAllTelescopeStatus: vi.fn(), telescopePhotoUrl: vi.fn(),
  triggerImport: vi.fn(), getImportStatus: vi.fn(), getLibraryArchive: vi.fn(),
  getSites: vi.fn(), deleteSite: vi.fn(), setDefaultSite: vi.fn(), updateSite: vi.fn(),
}));
vi.mock('../../src/lib/api/telescopes', () => api);
vi.mock('../../src/lib/api/library', () => api);
vi.mock('../../src/lib/api/sites', async (importOriginal) => ({ ...await importOriginal<typeof import('../../src/lib/api/sites')>(), ...api }));
vi.mock('../../src/hooks/useTheme', () => ({ useTheme: () => ({ isDark: true, isNight: false }) }));
vi.mock('../../src/components/settings/AddTelescopeModal', () => ({
  AddTelescopeModal: ({ existing }: { existing?: { name: string } }) => <div data-testid="telescope-editor">{existing?.name}</div>,
}));
vi.mock('../../src/components/settings/ReassignTelescopeModal', () => ({
  ReassignTelescopeModal: ({ source }: { source: { name: string } }) => <div data-testid="reassign">{source.name}</div>,
}));
vi.mock('../../src/components/settings/SiteEditorModal', () => ({
  SiteEditorModal: ({ existing }: { existing?: { name: string } }) => <div data-testid="site-editor">{existing?.name}</div>,
}));
vi.mock('../../src/components/ui/VisibleSkyEditor', () => ({ VisibleSkyEditor: () => <div data-testid="sky-editor" /> }));
vi.mock('../../src/components/settings/CalibrationSettingsSection', () => ({ CalibrationValidityRow: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let phone = true;
let root: Root | null = null;
let path = '';

const scope = (over: Record<string, unknown>) => ({
  id: 's1', name: 'Backyard Seestar', model: 'SeeStar S50', kind: 'seestar-s50', color: '#8b5cf6', hostname: '10.0.0.2',
  connectionType: 'smb', autoImportEnabled: true, archivedAt: null, sessionCount: 3, photoVersion: null,
  transports: [{ id: 't1', kind: 'smb', hostname: '10.0.0.2' }], activeTransportId: 't1', pinnedTransportId: null,
  ...over,
});
const site = (over: Record<string, unknown>) => ({
  id: 'a', name: 'North Meadow', latitude: 41, longitude: -77, timezone: 'America/New_York', minAlt: 20,
  visibleSkyMap: [], bortleClass: 4, isDefault: true, ...over,
});

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

beforeEach(() => {
  phone = true;
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: phone && query.includes('max-width'), addEventListener() {}, removeEventListener() {},
  }));
  api.listTelescopes.mockResolvedValue([
    scope({}),
    scope({ id: 's2', name: 'Travel Dwarf', kind: 'dwarf-3', autoImportEnabled: false }),
    scope({ id: 's9', name: 'Old S30', archivedAt: '2026-01-01T00:00:00Z' }),
  ]);
  api.getAllTelescopeStatus.mockResolvedValue([]);
  api.getImportStatus.mockResolvedValue({ running: false });
  api.getLibraryArchive.mockImplementation(async (id: string) => ({
    path: '', folders: id === 's1' ? [{ name: 'CALI_FRAME', fileCount: 4 }] : [],
  }));
  for (const call of [api.triggerImport, api.archiveTelescope, api.unarchiveTelescope, api.deleteTelescope, api.updateTelescope, api.setDefaultSite, api.deleteSite]) {
    call.mockResolvedValue({});
  }
  api.getSites.mockResolvedValue([site({}), site({ id: 'b', name: 'Club Field', isDefault: false })]);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function Where() {
  const location = useLocation();
  useEffect(() => { path = `${location.pathname}${location.search}`; }, [location]);
  return null;
}

const flush = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

async function mount(node: React.ReactNode) {
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>{node}<Where /></QueryClientProvider>
      </MemoryRouter>,
    );
  });
  await flush();
  await flush();
}

const telescopes = () => mount(<ConnectionSection isDark form={{}} setForm={() => {}} />);
const sites = () => mount(<SiteManagerList isDark />);

const labeled = (label: string) => document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
const items = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')];
const texts = () => items().map(i => i.textContent?.trim());
async function click(el: HTMLElement | null | undefined) {
  if (!el) throw new Error('nothing to click');
  await act(async () => { el.click(); });
  await flush();
}
async function choose(name: string, item: string) {
  await click(labeled(`More actions for ${name}`));
  await click(items().find(i => i.textContent?.trim() === item));
}
const confirm = () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button, [role="alertdialog"] button')].find(b => b.textContent?.trim() === 'Confirm');

describe('telescope rows on a phone', () => {
  it('puts the actions in one menu with words, and opening it does not open the editor', async () => {
    await telescopes();
    expect(labeled('Edit telescope')).toBeNull();
    await click(labeled('More actions for Backyard Seestar'));
    expect(texts()).toEqual(['Control', 'Trends', 'Calibration', 'Edit', 'Sync', 'Reassign', 'Archive']);
    expect(document.querySelector('[data-testid="telescope-editor"]')).toBeNull();
    await click(labeled('More actions for Backyard Seestar'));
    await click(labeled('More actions for Travel Dwarf'));
    expect(texts()).toEqual(['Trends', 'Edit', 'Sync', 'Reassign', 'Archive']);
  });

  it.each([
    ['Control', '/control/s1'], ['Trends', '/telescopes/s1/trends'], ['Calibration', '/calibrations?scope=s1'],
  ])('%s goes to %s', async (item, to) => {
    await telescopes();
    await choose('Backyard Seestar', item);
    expect(path).toBe(to);
  });

  it('edits, syncs, reassigns and archives the chosen telescope', async () => {
    await telescopes();
    await choose('Backyard Seestar', 'Edit');
    expect(document.querySelector('[data-testid="telescope-editor"]')?.textContent).toBe('Backyard Seestar');
    await choose('Travel Dwarf', 'Reassign');
    expect(document.querySelector('[data-testid="reassign"]')?.textContent).toBe('Travel Dwarf');
    await choose('Travel Dwarf', 'Sync');
    expect(api.triggerImport).toHaveBeenCalledWith({ telescopeId: 's2' });
    await choose('Travel Dwarf', 'Archive');
    expect(api.archiveTelescope).not.toHaveBeenCalled();
    await click(confirm());
    expect(api.archiveTelescope.mock.calls[0]?.[0]).toBe('s2');
  });

  it('keeps the auto-import switch on the row', async () => {
    await telescopes();
    await click(document.querySelector<HTMLButtonElement>('[role="switch"]'));
    expect(api.updateTelescope).toHaveBeenCalledWith('s1', { autoImportEnabled: false });
    expect(document.querySelector('[data-testid="telescope-editor"]')).toBeNull();
  });

  it('says on the row that a sync is running, and will not start another', async () => {
    api.getImportStatus.mockResolvedValue({ running: true, telescopeId: 's1' });
    await telescopes();
    expect(document.body.textContent).toContain('Syncing this telescope now');
    await click(labeled('More actions for Travel Dwarf'));
    expect(items().find(i => i.textContent?.trim() === 'Sync')?.disabled).toBe(true);
  });

  it('gives an archived telescope the same menu', async () => {
    await telescopes();
    await click(labeled('More actions for Old S30'));
    expect(texts()).toEqual(['Reassign', 'Restore', 'Delete permanently']);
    await click(items()[1]);
    expect(api.unarchiveTelescope.mock.calls[0]?.[0]).toBe('s9');
    await choose('Old S30', 'Delete permanently');
    await click(confirm());
    expect(api.deleteTelescope).toHaveBeenCalledWith('s9');
  });

  it('keeps the icon buttons on a wider screen', async () => {
    phone = false;
    await telescopes();
    expect(labeled('Edit telescope')).not.toBeNull();
    expect(labeled('More actions for Backyard Seestar')).toBeNull();
  });
});

describe('observing site rows on a phone', () => {
  it('puts the actions in one menu with words', async () => {
    await sites();
    expect(labeled('Set visible sky')).toBeNull();
    await click(labeled('More actions for North Meadow'));
    expect(texts()).toEqual(['Set visible sky', 'Default', 'Edit', 'Delete']);
    expect(items()[1].disabled).toBe(true);
    expect(document.querySelector('[data-testid="site-editor"]')).toBeNull();
    // Settings and the location manager dialog share this list, so the menu has to sit above a dialog (z-90).
    expect(document.querySelector('[role="menu"]')?.className).toContain('z-[95]');
  });

  it('sets the sky, the default, edits and deletes the chosen site', async () => {
    await sites();
    await choose('Club Field', 'Set visible sky');
    expect(document.querySelector('[data-testid="sky-editor"]')).not.toBeNull();
    await choose('Club Field', 'Set as default');
    expect(api.setDefaultSite).toHaveBeenCalledWith('b');
    await choose('Club Field', 'Edit');
    expect(document.querySelector('[data-testid="site-editor"]')?.textContent).toBe('Club Field');
    await choose('Club Field', 'Delete');
    expect(api.deleteSite).not.toHaveBeenCalled();
    await click([...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button, [role="alertdialog"] button')].find(b => b.textContent?.trim() === 'Delete'));
    expect(api.deleteSite).toHaveBeenCalledWith('b');
  });

  it('keeps the icon buttons on a wider screen', async () => {
    phone = false;
    await sites();
    expect(labeled('Set visible sky')).not.toBeNull();
    expect(labeled('More actions for North Meadow')).toBeNull();
  });
});
