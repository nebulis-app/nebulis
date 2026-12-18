// @vitest-environment jsdom
/**
 * A book of objects (pages/print/BookPrint.tsx and pages/BookEditor.tsx): a cover, the contents with a page for each
 * part, the introduction, one chapter per object in the order asked, and the closing index. Nothing printed says where
 * the pictures were taken.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';

const api = vi.hoisted(() => ({
  getBook: vi.fn(),
  createBook: vi.fn(),
  updateBook: vi.fn(),
  getLibraryObjects: vi.fn(),
  getAllProcessedImagesForObject: vi.fn(),
  getStackedImages: vi.fn(),
  getSettings: vi.fn(),
  getIntegrationByFilter: vi.fn(),
  getCatalogEntry: vi.fn(),
  getObservations: vi.fn(),
  getObservationDetail: vi.fn(),
  listTelescopes: vi.fn(),
  listAlbums: vi.fn(),
}));
vi.mock('../../src/lib/api/shares', async (orig) => ({ ...(await orig<object>()), listAlbums: api.listAlbums }));
vi.mock('../../src/lib/api/books', async (orig) => ({
  ...(await orig<object>()), getBook: api.getBook, createBook: api.createBook, updateBook: api.updateBook,
}));
vi.mock('../../src/lib/api/library', async (orig) => ({
  ...(await orig<object>()),
  getLibraryObjects: api.getLibraryObjects,
  getAllProcessedImagesForObject: api.getAllProcessedImagesForObject,
  getStackedImages: api.getStackedImages,
  getIntegrationByFilter: api.getIntegrationByFilter,
}));
vi.mock('../../src/lib/api/settings', async (orig) => ({ ...(await orig<object>()), getSettings: api.getSettings }));
vi.mock('../../src/lib/api/catalog', async (orig) => ({ ...(await orig<object>()), getCatalogEntry: api.getCatalogEntry }));
vi.mock('../../src/lib/api/observations', async (orig) => ({
  ...(await orig<object>()),
  getObservations: api.getObservations,
  getObservationDetail: api.getObservationDetail,
}));
vi.mock('../../src/lib/api/telescopes', async (orig) => ({ ...(await orig<object>()), listTelescopes: api.listTelescopes }));
vi.mock('../../src/contexts/AuthContext', async (orig) => ({ ...(await orig<object>()), useAuth: () => ({ isAdmin: true }) }));

import { BookPrint } from '../../src/pages/print/BookPrint';
import { BookEditor } from '../../src/pages/BookEditor';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

const object = (id: string, name: string, constellation: string) => ({
  id, catalogId: id, folderName: id, name, type: 'Galaxy', constellation, description: '', hasSubFrames: true,
  galleryImage: `${id}/processed/final.jpg`, aliases: [],
});
const night = (objectId: string, date: string) => ({
  id: `${objectId}-${date}`, objectId, objectName: objectId, catalogId: objectId, type: 'Galaxy', constellation: '',
  date, startTime: null, endTime: null, fileCount: 1, stackedCount: 0, fitsCount: 1, subFrameCount: 1, processedCount: 1,
  thumbnailUrl: '', ra: null, dec: null, hasNotes: false, telescopeId: null,
});
const BOOK = {
  id: 'book-1', title: 'Galaxies of a year', subtitle: 'Backyard, 2025', introduction: 'First paragraph.\n\nSecond paragraph.',
  coverObjectId: 'M31', coverImageId: null, objectIds: ['NGC7000', 'M101', 'M31'], order: 'catalog', index: 'constellation',
  paper: 'a5', tone: 'dark', parts: ['picture', 'about', 'work', 'conditions', 'notes'], createdAt: '', updatedAt: '2026-12-01T00:00:00Z',
};

let root: Root | null = null;
let host: HTMLDivElement;

beforeEach(() => {
  vi.clearAllMocks();
  api.getBook.mockResolvedValue(BOOK);
  api.getLibraryObjects.mockResolvedValue([
    object('M31', 'Andromeda Galaxy', 'Andromeda'), object('M101', 'Pinwheel Galaxy', 'Ursa Major'), object('NGC7000', 'North America Nebula', 'Cygnus'),
    object('M42', 'Orion Nebula', 'Orion'),
  ]);
  api.getCatalogEntry.mockRejectedValue(new Error('none'));
  api.getAllProcessedImagesForObject.mockImplementation(async (id: string) => [{
    id: `img-${id}`, objectId: id, date: '2025-10-02', filename: 'final.jpg', originalName: 'IMG_secret_name.jpg', title: '', notes: '',
    size: 1, mimeType: 'image/jpeg', uploadedAt: '2025-10-03T10:00:00Z', url: `/api/v1/library/file?path=${id}%2Fprocessed%2Ffinal.jpg`,
    path: `${id}/processed/final.jpg`, thumbUrl: null, previewUrl: null, runId: null,
  }]);
  api.getIntegrationByFilter.mockResolvedValue({ objectId: 'x', totalFrames: 0, totalExposureSec: 0, unreadableFrames: 0, filters: [] });
  api.getObservations.mockResolvedValue([night('M31', '2025-10-02'), night('M101', '2025-04-01'), night('M42', '2024-01-05')]);
  api.listTelescopes.mockResolvedValue([]);
  api.listAlbums.mockResolvedValue([]);
  api.getStackedImages.mockResolvedValue([]);
  api.getSettings.mockResolvedValue({ temperatureUnit: 'celsius' });
  api.getObservationDetail.mockResolvedValue({
    ...night('M31', '2025-10-02'), files: [{ name: 'Light_M31_300s_0001.fit' }], note: null,
    coordinates: { lat: 48.8566, lon: 2.3522 }, locationLabel: 'Secret Garden Site', weather: null, matchedSite: { id: 's', name: 'Secret Garden Site', distanceM: 3 },
  });
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  act(() => root?.unmount());
  host.remove();
});

async function render(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={client}>
        <ThemeProvider>
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route path="/print/book/:id" element={<BookPrint />} />
              <Route path="/library/books/:id" element={<BookEditor />} />
            </Routes>
          </MemoryRouter>
        </ThemeProvider>
      </QueryClientProvider>,
    );
  });
  for (let i = 0; i < 8; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)); });
}

/** Each line's pieces of text joined by a space: "Andromeda Galaxy M31 4". */
function lines(el: Element | null): string[] {
  return [...(el?.querySelectorAll('li') ?? [])].map(li => {
    const walker = document.createTreeWalker(li, NodeFilter.SHOW_TEXT);
    const parts: string[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) parts.push(n.textContent ?? '');
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  });
}

describe('a book printed', () => {
  it('has a cover, then the contents with each part on the page after the last one', async () => {
    await render('/print/book/book-1');
    const doc = host.querySelector('[data-print-document]') as HTMLElement;
    expect(doc.dataset.tone).toBe('dark');
    expect(doc.textContent).toContain('Galaxies of a year');
    // The cover is page 1; with nothing laid out (no layout here) each part takes one page.
    expect(lines(host.querySelector('[data-book-part="contents"]'))).toEqual([
      'Introduction 3', 'Andromeda Galaxy M31 4', 'Pinwheel Galaxy M101 5', 'North America Nebula NGC7000 6', 'Index 7',
    ]);
    expect(host.querySelector('style')?.textContent).toContain('size: 148mm 210mm; margin: 0;');
    // Each sheet carries its own number, drawn for print: the contents' sheet is page 2.
    expect(host.querySelector('[data-book-part="contents"] [aria-hidden="true"] div')?.textContent).toBe('2');
  });

  it('prints the chapters in the order asked, and the index by constellation', async () => {
    await render('/print/book/book-1');
    const chapters = [...host.querySelectorAll('[data-book-part]')].map(s => s.getAttribute('data-book-part'));
    expect(chapters).toEqual(['cover', 'contents', 'intro', 'M31', 'M101', 'NGC7000', 'index']);
    expect(host.querySelector('[data-book-part="intro"]')?.querySelectorAll('p').length).toBe(2);
    const index = host.querySelector('[data-book-part="index"]');
    expect([...(index?.querySelectorAll('h3') ?? [])].map(h => h.textContent)).toEqual(['Andromeda', 'Cygnus', 'Ursa Major']);
    expect(lines(index)).toEqual(['Andromeda Galaxy M31 4', 'North America Nebula NGC7000 6', 'Pinwheel Galaxy M101 5']);
  });

  it('prints a chapter with the picture the book picked for that object', async () => {
    const picture = (id: string, file: string) => ({
      id, objectId: 'M31', date: '2025-10-02', filename: file, originalName: file, title: '', notes: '', size: 1, mimeType: 'image/jpeg',
      uploadedAt: '2025-10-03T10:00:00Z', url: `/pictures/${file}`, path: `M31/processed/${file}`, thumbUrl: null, previewUrl: null, runId: null,
    });
    api.getAllProcessedImagesForObject.mockResolvedValue([picture('usual', 'final.jpg'), picture('chosen', 'chosen.jpg')]);
    api.getBook.mockResolvedValue({ ...BOOK, coverObjectId: null, objectIds: ['M31'], objectImageIds: { M31: 'chosen' } });
    await render('/print/book/book-1');
    expect(host.querySelector('[data-book-part="M31"] img')?.getAttribute('src')).toBe('/pictures/chosen.jpg');
  });

  it('prints the other pictures of an object under the main one, with their dates, when the book asks for them', async () => {
    const picture = (id: string, date: string) => ({
      id, objectId: 'M31', date, filename: `${id}.jpg`, originalName: id, title: '', notes: '', size: 1, mimeType: 'image/jpeg',
      uploadedAt: '2025-10-03T10:00:00Z', url: `/pictures/${id}.jpg`, path: `M31/processed/${id}.jpg`, thumbUrl: null, previewUrl: null, runId: null,
    });
    api.getAllProcessedImagesForObject.mockResolvedValue([picture('one', '2025-10-02'), picture('two', '2025-11-05'), picture('three', '2025-12-09')]);
    const book = { ...BOOK, coverObjectId: null, objectIds: ['M31'], objectImageIds: { M31: 'one' } };
    api.getBook.mockResolvedValue({ ...book, picturesPerObject: 0 });
    await render('/print/book/book-1');
    const chapter = host.querySelector('[data-book-part="M31"]');
    expect([...chapter!.querySelectorAll('img')].map(i => i.getAttribute('src'))).toEqual(['/pictures/one.jpg', '/pictures/two.jpg', '/pictures/three.jpg']);
    expect(chapter!.querySelectorAll('[data-story-extra] figcaption')).toHaveLength(2);
    expect(chapter!.querySelector('[data-story-extra]')?.closest('[data-keep]')).not.toBeNull();
  });

  it('prints one picture per object for a book that does not ask for more', async () => {
    const picture = (id: string) => ({
      id, objectId: 'M31', date: '2025-10-02', filename: `${id}.jpg`, originalName: id, title: '', notes: '', size: 1, mimeType: 'image/jpeg',
      uploadedAt: '2025-10-03T10:00:00Z', url: `/pictures/${id}.jpg`, path: `M31/processed/${id}.jpg`, thumbUrl: null, previewUrl: null, runId: null,
    });
    api.getAllProcessedImagesForObject.mockResolvedValue([picture('one'), picture('two')]);
    api.getBook.mockResolvedValue({ ...BOOK, coverObjectId: null, objectIds: ['M31'], objectImageIds: {} });
    await render('/print/book/book-1');
    expect(host.querySelectorAll('[data-book-part="M31"] img')).toHaveLength(1);
  });

  it('never prints where the pictures were taken, nor file names', async () => {
    await render('/print/book/book-1');
    const text = host.querySelector('[data-print-document]')?.textContent ?? '';
    for (const secret of ['Secret Garden', '48.85', '2.35', 'Light_M31', 'IMG_secret_name']) expect(text).not.toContain(secret);
  });

  it('for a print shop, adds the bleed and the marks band to each sheet', async () => {
    await render('/print/book/book-1?bleed=3&marks=1');
    const css = host.querySelector('style')?.textContent ?? '';
    // A5 148 x 210 mm, plus 3 mm of bleed and 10 mm for the marks on each side.
    expect(css).toContain('size: 174mm 236mm; margin: 0;');
    expect(css).toContain('--edge: 13mm; --bleed: 3mm; --slug: 10mm; --sheet-h: 236mm;');
    // Eight mark lines per sheet; the contents take one sheet.
    expect(host.querySelectorAll('[data-book-part="contents"] [class*="--paper-mark"]').length).toBe(8);
  });

  it('prints the cover alone, or the inside alone, and evens the count when asked', async () => {
    await render('/print/book/book-1?part=cover');
    expect([...host.querySelectorAll('[data-book-part]')].map(s => s.getAttribute('data-book-part'))).toEqual(['cover']);
    act(() => root?.unmount());
    // Inside alone: contents, introduction, three chapters and the index make 6 pages, already even.
    await render('/print/book/book-1?part=inside&even=1');
    expect([...host.querySelectorAll('[data-book-part]')].map(s => s.getAttribute('data-book-part'))).toEqual(['contents', 'intro', 'M31', 'M101', 'NGC7000', 'index']);
    act(() => root?.unmount());
    // The whole book is 7 pages with its cover: one blank page makes it 8.
    await render('/print/book/book-1?even=1');
    expect(host.querySelector('[data-book-part="blank"]')).not.toBeNull();
  });

  it('still prints, without asking forever, when a list of pictures cannot be read', async () => {
    api.getStackedImages.mockRejectedValue(new Error('offline'));
    await render('/print/book/b1');
    for (let i = 0; i < 20; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(host.querySelector('[data-book-part="contents"]')).not.toBeNull();
    // A chapter mounting asks again once; a page that hid its chapters meanwhile asked without end.
    expect(api.getStackedImages.mock.calls.length).toBeLessThan(20);
  });

  it('says so when the book no longer exists', async () => {
    api.getBook.mockRejectedValue(new Error('404'));
    await render('/print/book/gone');
    expect(host.textContent).toContain('This book no longer exists.');
  });
});

describe('the book editor', () => {
  it('starts a new book with what the address brings, dropping objects no longer in the library', async () => {
    await render('/library/books/new?title=My%20Messier&object=M31&object=gone&object=M101&order=catalog&cover=M31');
    expect((host.querySelector('#book-title') as HTMLInputElement).value).toBe('My Messier');
    expect((host.querySelector('#book-order') as HTMLSelectElement).value).toBe('catalog');
    expect((host.querySelector('#book-cover') as HTMLSelectElement).value).toBe('M31');
    expect(lines(host.querySelector('ol'))).toEqual([expect.stringContaining('Andromeda Galaxy'), expect.stringContaining('Pinwheel Galaxy')]);
  });

  it('adds the objects of a year and saves a new book', async () => {
    api.createBook.mockImplementation(async (body: object) => ({ ...BOOK, ...body, id: 'book-2' }));
    await render('/library/books/new');
    const press = async (text: string) => {
      const b = [...host.querySelectorAll('button')].find(x => x.textContent?.trim() === text)!;
      await act(async () => { b.click(); });
    };
    await press('Add several');
    await press('From a year');
    // The years with a night, newest first, under the row that goes back.
    expect([...host.querySelectorAll('button')].map(b => b.textContent).filter(x => /^\d{4}$/.test(x ?? ''))).toEqual(['2025', '2024']);
    await press('2025');
    expect(lines(host.querySelector('ol'))).toEqual([expect.stringContaining('Pinwheel Galaxy'), expect.stringContaining('Andromeda Galaxy')]);
    const save = [...host.querySelectorAll('button')].find(b => b.textContent === 'Save')!;
    await act(async () => { save.click(); });
    for (let i = 0; i < 4; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(api.createBook).toHaveBeenCalledWith(expect.objectContaining({ title: 'My book', objectIds: ['M101', 'M31'], order: 'manual' }));
  });
});

describe('a book made from an album', () => {
  const back = () => [...host.querySelectorAll('a')].map(a => a.getAttribute('href'));

  it('goes back to that album from the editor', async () => {
    api.getBook.mockResolvedValue({ ...BOOK, albumId: 'a1', objectImageIds: {} });
    api.listAlbums.mockResolvedValue([{ id: 'a1', title: 'Winter' }]);
    await render('/library/books/book-1');
    expect(back()).toContain('/library/albums/a1');
  });

  it('goes back to Books when that album is gone', async () => {
    api.getBook.mockResolvedValue({ ...BOOK, albumId: 'a1', objectImageIds: {} });
    await render('/library/books/book-1');
    expect(back()).toContain('/library/albums?show=books');
  });
});
