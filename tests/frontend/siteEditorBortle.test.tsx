// @vitest-environment jsdom
// The site editor's Bortle class: Automatic looks it up after the save, a chosen class is sent as chosen and never looked up.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '../../src/i18n';
import type { ObservingSite } from '../../src/lib/api/sites';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { SiteEditorModal } from '../../src/components/settings/SiteEditorModal';

const api = vi.hoisted(() => ({ createSite: vi.fn(), updateSite: vi.fn(), lookupSiteBortle: vi.fn() }));
vi.mock('../../src/lib/api/sites', async (importOriginal) => ({ ...await importOriginal<typeof import('../../src/lib/api/sites')>(), ...api }));
vi.mock('../../src/components/settings/SitePhotosSection', () => ({ SitePhotosSection: () => null }));

const site: ObservingSite = {
  id: 'a', name: 'North Meadow', latitude: 41, longitude: -77, timezone: 'America/New_York', minAlt: 20, horizonProfile: [],
  visibleSkyMap: [], bortleClass: 4, bortleManual: false, isDefault: true, sortOrder: 0, createdAt: '',
};

let root: Root;
beforeEach(() => {
  Object.values(api).forEach(f => f.mockReset());
  api.lookupSiteBortle.mockResolvedValue({ bortleClass: 5, sqm: 20, source: 'live' });
});
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; });

async function open(existing: ObservingSite) {
  const el = document.body.appendChild(document.createElement('div'));
  root = createRoot(el);
  await act(async () => root.render(
    <ThemeProvider><QueryClientProvider client={new QueryClient()}><SiteEditorModal isDark existing={existing} onClose={() => undefined} /></QueryClientProvider></ThemeProvider>,
  ));
}
const select = () => document.querySelector<HTMLSelectElement>('#site-editor-modal-bortle')!;
async function save() {
  const button = [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Save changes');
  await act(async () => { button!.click(); });
}

describe('Bortle class in the site editor', () => {
  it('shows the looked-up class under Automatic, and does not ask again when nothing moved', async () => {
    api.updateSite.mockResolvedValue(site);
    await open(site);
    expect(select().value).toBe('');
    expect(select().selectedOptions[0].textContent).toBe('Automatic (Bortle 4)');
    await save();
    expect(api.updateSite.mock.calls[0][1]).toMatchObject({ bortleManual: false });
    expect(api.updateSite.mock.calls[0][1]).not.toHaveProperty('bortleClass');
    expect(api.lookupSiteBortle).not.toHaveBeenCalled();
  });

  it('looks the class up when the saved site has none', async () => {
    api.updateSite.mockResolvedValue({ ...site, longitude: 77, bortleClass: null });
    await open(site);
    await save();
    expect(api.lookupSiteBortle).toHaveBeenCalledWith('a');
  });

  it('sends a chosen class as chosen and never looks it up', async () => {
    api.updateSite.mockResolvedValue({ ...site, bortleClass: 3, bortleManual: true });
    await open({ ...site, bortleClass: 3, bortleManual: true });
    expect(select().value).toBe('3');
    await save();
    expect(api.updateSite.mock.calls[0][1]).toMatchObject({ bortleClass: 3, bortleManual: true });
    expect(api.lookupSiteBortle).not.toHaveBeenCalled();
  });
});
