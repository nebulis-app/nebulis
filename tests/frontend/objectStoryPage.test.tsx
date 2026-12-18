// @vitest-environment jsdom
/**
 * An object as a page to keep (pages/print/ObjectStory.tsx): its picture, what it is, its nights with the Moon and the
 * weather, and its notes. Above all, nothing that says where it was imaged from: no site, no coordinates, no file names.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';

const api = vi.hoisted(() => ({
  getLibraryObjects: vi.fn(),
  getAllProcessedImagesForObject: vi.fn(),
  getStackedImages: vi.fn(),
  getSettings: vi.fn(),
  getIntegrationByFilter: vi.fn(),
  getCatalogEntry: vi.fn(),
  getObservations: vi.fn(),
  getObservationDetail: vi.fn(),
  listTelescopes: vi.fn(),
}));
vi.mock('../../src/lib/api/library', async (orig) => ({
  ...(await orig<object>()),
  getLibraryObjects: api.getLibraryObjects,
  getAllProcessedImagesForObject: api.getAllProcessedImagesForObject,
  getIntegrationByFilter: api.getIntegrationByFilter,
  getStackedImages: api.getStackedImages,
}));
vi.mock('../../src/lib/api/settings', async (orig) => ({ ...(await orig<object>()), getSettings: api.getSettings }));
vi.mock('../../src/lib/api/catalog', async (orig) => ({ ...(await orig<object>()), getCatalogEntry: api.getCatalogEntry }));
vi.mock('../../src/lib/api/observations', async (orig) => ({
  ...(await orig<object>()),
  getObservations: api.getObservations,
  getObservationDetail: api.getObservationDetail,
}));
vi.mock('../../src/lib/api/telescopes', async (orig) => ({ ...(await orig<object>()), listTelescopes: api.listTelescopes }));

import { ObjectStory } from '../../src/pages/print/ObjectStory';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

const night = (date: string) => ({
  id: `M31-${date}`, objectId: 'M31', objectName: 'Andromeda Galaxy', catalogId: 'M31', type: 'Galaxy', constellation: 'Andromeda',
  date, startTime: `${date}T21:00:00Z`, endTime: `${date}T23:00:00Z`, fileCount: 3, stackedCount: 0, fitsCount: 3,
  subFrameCount: 3, processedCount: 1, thumbnailUrl: '', ra: '00h42m44s', dec: '+41°16′09″', hasNotes: true, telescopeId: 'scope-1',
});

let root: Root | null = null;
let host: HTMLDivElement;

beforeEach(() => {
  vi.clearAllMocks();
  api.getLibraryObjects.mockResolvedValue([{
    id: 'M31', catalogId: 'M31', folderName: 'M31', name: 'Andromeda Galaxy', type: 'Galaxy', constellation: 'Andromeda',
    description: 'The nearest large galaxy.', magnitude: 3.4, ra: '00h42m44s', dec: '+41°16′09″', distanceLy: 2500000,
    hasSubFrames: true, galleryImage: 'M31/processed/final.jpg', aliases: ['NGC 224'],
  }]);
  api.getCatalogEntry.mockResolvedValue({ id: 'M31', name: 'Andromeda Galaxy', type: 'Galaxy', constellation: 'Andromeda', description: '', size: "178' x 63'", alsoKnownAs: ['NGC 224'] });
  api.getAllProcessedImagesForObject.mockResolvedValue([{
    id: 'img-1', objectId: 'M31', date: '2026-10-02', filename: 'final.jpg', originalName: 'IMG_secret_name.jpg', title: '', notes: '',
    size: 1, mimeType: 'image/jpeg', uploadedAt: '2026-10-03T10:00:00Z', url: '/api/v1/library/file?path=M31%2Fprocessed%2Ffinal.jpg',
    path: 'M31/processed/final.jpg', thumbUrl: null, previewUrl: null, runId: null,
  }]);
  api.getStackedImages.mockResolvedValue([]);
  api.getSettings.mockResolvedValue({ temperatureUnit: 'fahrenheit' });
  api.getIntegrationByFilter.mockResolvedValue({
    objectId: 'M31', totalFrames: 3, totalExposureSec: 5400, unreadableFrames: 0,
    filters: [{ filter: 'Ha', frames: 3, exposureSec: 5400, nights: [{ date: '2026-10-02', frames: 3, exposureSec: 5400 }] }],
  });
  api.getObservations.mockResolvedValue([night('2026-10-02')]);
  api.listTelescopes.mockResolvedValue([{ id: 'scope-1', name: 'Redcat 51', opticalConfigs: [] }]);
  api.getObservationDetail.mockResolvedValue({
    ...night('2026-10-02'),
    files: [{ name: 'Light_M31_300s_0001.fit' }],
    note: { id: 'n1', objectId: 'M31', date: '2026-10-02', notes: 'Steady seeing after midnight.', location: 'My backyard', equipment: '', bortleClass: 4, seeingRating: null, transparencyRating: null, moonPhase: null, moonIllumination: null, rating: null, createdAt: '', updatedAt: '' },
    coordinates: { lat: 48.8566, lon: 2.3522 }, locationLabel: 'Secret Garden Site', siteId: 'site-1', locationSource: 'site',
    fileCoordinates: { lat: 48.8566, lon: 2.3522 }, magnitude: 3.4, distanceLy: 2500000, description: '', wikiUrl: null,
    sizeArcmin: null, weather: { temperature: 7.6, cloudCover: 12, humidity: 81, windSpeed: 3, dewPoint: 4, visibility: null, precipProb: 0 },
    sessionImage: null, capture: null, matchedSite: { id: 'site-1', name: 'Secret Garden Site', distanceM: 3 },
  });
  host = document.createElement('div');
  document.body.appendChild(host);
});

async function render(path = '/print/story/M31') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={client}>
        <ThemeProvider>
          <MemoryRouter initialEntries={[path]}>
            <Routes><Route path="/print/story/:objectId" element={<ObjectStory />} /></Routes>
          </MemoryRouter>
        </ThemeProvider>
      </QueryClientProvider>,
    );
  });
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  return host.querySelector('[data-print-document]') as HTMLElement;
}

describe('an object as a page to keep', () => {
  it('shows the picture, what the object is, its nights with Moon and weather, and its notes', async () => {
    const page = await render();
    const text = page.textContent ?? '';
    expect(page.querySelector('img')?.getAttribute('src')).toContain('final.jpg');
    expect(text).toContain('Andromeda Galaxy');
    expect(text).toContain("178' x 63'");
    expect(text).toContain('NGC 224');
    expect(text).toContain('The nearest large galaxy.');
    expect(text).toContain('Redcat 51');
    expect(text).toContain('12 % clouds');
    expect(text).toMatch(/\d+ %/);
    expect(text).toContain('Steady seeing after midnight.');
    root?.unmount();
  });

  it('prints a telescope stack when nothing is processed, and temperatures in the chosen unit', async () => {
    api.getAllProcessedImagesForObject.mockResolvedValue([]);
    api.getStackedImages.mockResolvedValue([{ name: 'Stacked_1.jpg', path: 'M31/Stacked_1.jpg', date: '2026-10-02', downloadUrl: '/api/v1/library/file?path=M31%2FStacked_1.jpg' }]);
    const page = await render();
    expect(page.querySelector('img')?.getAttribute('src')).toContain('Stacked_1.jpg');
    expect(page.textContent).toContain('46°F');
    root?.unmount();
  });

  it('never prints where it was imaged from, nor file names', async () => {
    const page = await render();
    const text = page.textContent ?? '';
    for (const secret of ['Secret Garden', 'My backyard', '48.85', '2.35', 'Light_M31', 'IMG_secret_name']) {
      expect(text).not.toContain(secret);
    }
    root?.unmount();
  });

  it('leaves out the parts turned off, and draws a dark page when asked', async () => {
    const page = await render('/print/story/M31?parts=picture&tone=dark&paper=a5');
    const text = page.textContent ?? '';
    expect(page.dataset.tone).toBe('dark');
    expect(page.querySelector('img')).not.toBeNull();
    expect(text).not.toContain('Redcat 51');
    expect(text).not.toContain('Steady seeing');
    // Neither weather nor notes shown: no night detail is read.
    expect(api.getObservationDetail).not.toHaveBeenCalled();
    expect(host.querySelector('style')?.textContent).toContain('size: A5');
    root?.unmount();
  });
  it('lists a long-followed object by year instead of night by night', async () => {
    const dates = Array.from({ length: 13 }, (_, i) => `${2024 + (i % 2)}-0${1 + (i % 9)}-1${i % 10}`);
    api.getObservations.mockResolvedValue(dates.map(night));
    const page = await render();
    const text = page.textContent ?? '';
    expect(text).toContain('Year');
    expect(text).toContain('2024');
    expect(text).toContain('2025');
    expect(text).not.toContain('Oct 2, 2026');
    root?.unmount();
  });
});
