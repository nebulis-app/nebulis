// @vitest-environment jsdom
/**
 * A book of objects (pages/print/BookPrint.tsx and pages/BookEditor.tsx): a cover, the contents with a page for each
 * part, the introduction, one chapter per object in the order asked, and the closing index. Nothing printed says where
 * the pictures were taken.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { ApiRequestError } from '../../src/lib/api/client';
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
import { BOOK_BACK_PAGES, BOOK_FACTS, newDesign, withObject } from '../../src/lib/bookDesign';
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
  paper: 'a5', tone: 'dark', pictureLayout: 'stacked', parts: ['picture', 'about', 'work', 'conditions', 'notes'], createdAt: '', updatedAt: '2026-12-01T00:00:00Z',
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

async function render(path: string, beside?: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={client}>
        <ThemeProvider>
          {beside}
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
  return client;
}

const view = (name: 'One page' | 'Facing pages') => [...host.querySelectorAll('button')].find(x => x.textContent === name)!;
const pause = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)); });

/** Asks again and again, as the top bar does for the telescopes and alerts. */
function Poller({ onAsk }: { onAsk: () => void }) {
  useQuery({ queryKey: ['poll'], queryFn: async () => { onAsk(); await new Promise(r => setTimeout(r, 100)); return 1; }, refetchInterval: 900 });
  return null;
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
    // The cover is page 1 and the title page 2; with nothing laid out (no layout here) each part takes one page.
    expect(lines(host.querySelector('[data-book-part="contents"]'))).toEqual([
      'Introduction 4', 'Andromeda Galaxy M31 5', 'Pinwheel Galaxy M101 6', 'North America Nebula NGC7000 7', 'Index 8',
    ]);
    expect(host.querySelector('style')?.textContent).toContain('size: 148mm 210mm; margin: 0;');
    // Each sheet carries its own number, drawn for print: the contents' sheet is page 3.
    expect(host.querySelector('[data-book-part="contents"] [aria-hidden="true"] div')?.textContent).toBe('3');
  });

  it('opens with a title page and closes with a page about the book, and keeps the app off the cover', async () => {
    api.getObservations.mockResolvedValue([night('M31', '2025-10-02'), night('M101', '2025-11-05'), night('M31', '2025-11-05')]);
    await render('/print/book/book-1');
    const title = host.querySelector('[data-book-part="title"]')!;
    expect(title.querySelector('h1')!.textContent).toBe('Galaxies of a year');
    expect(title.textContent).toContain('Backyard, 2025');
    expect(title.textContent).toContain('3 objects');
    const colophon = host.querySelector('[data-book-part="colophon"]')!;
    expect(colophon.textContent).toContain('About this book');
    // Two nights: the night of Nov 5 counts once, though two objects were imaged on it.
    expect(colophon.textContent).toContain('Nights2');
    expect(colophon.textContent).toContain('Made with');
    // Neither page carries a printed number.
    expect(title.querySelector('[aria-hidden="true"] div.tabular-nums')).toBeNull();
    expect(colophon.querySelector('[aria-hidden="true"] div.tabular-nums')).toBeNull();
    expect(host.querySelector('[data-book-part="cover"]')!.textContent).not.toContain('ulis');
  });

  it('prints the chapters in the order asked, and the index by constellation', async () => {
    await render('/print/book/book-1');
    const chapters = [...host.querySelectorAll('[data-book-part]')].map(s => s.getAttribute('data-book-part'));
    expect(chapters).toEqual(['cover', 'title', 'contents', 'intro', 'M31', 'M101', 'NGC7000', 'index', 'colophon']);
    expect(host.querySelector('[data-book-part="intro"]')?.querySelectorAll('p').length).toBe(2);
    const index = host.querySelector('[data-book-part="index"]');
    expect([...(index?.querySelectorAll('h3') ?? [])].map(h => h.textContent)).toEqual(['Andromeda', 'Cygnus', 'Ursa Major']);
    expect(lines(index)).toEqual(['Andromeda Galaxy M31 5', 'North America Nebula NGC7000 7', 'Pinwheel Galaxy M101 6']);
  });

  it('prints a picture contents with or without distances', async () => {
    api.getLibraryObjects.mockResolvedValue([{ ...object('M31', 'Andromeda Galaxy', 'Andromeda'), distanceLy: 2537000 }]);
    const design = { ...newDesign('photo'), contents: 'picturesPlain' as const };
    api.getBook.mockResolvedValue({ ...BOOK, objectIds: ['M31'], design });
    await render('/print/book/book-1');
    const contents = () => host.querySelector('[data-book-part="contents"]')!.textContent ?? '';
    expect(contents()).toContain('Andromeda Galaxy');
    expect(contents()).not.toContain('light-years');
    act(() => root?.unmount());
    api.getBook.mockResolvedValue({ ...BOOK, objectIds: ['M31'], design: { ...design, contents: 'pictures' } });
    await render('/print/book/book-1');
    expect(contents()).toContain('light-years');
  });

  it('prints the catalog description, and credits Wikipedia only when its text is the one printed', async () => {
    api.getLibraryObjects.mockResolvedValue([{ ...object('M31', 'Andromeda Galaxy', 'Andromeda'), description: 'Fetched from Wikipedia.' }]);
    api.getBook.mockResolvedValue({ ...BOOK, coverObjectId: null, objectIds: ['M31'] });
    await render('/print/book/book-1');
    const chapter = () => host.querySelector('[data-book-part="M31"]')!.textContent ?? '';
    // No catalog entry: the fetched text prints with its credit.
    expect(chapter()).toContain('Fetched from Wikipedia.');
    expect(chapter()).toContain('Text: Wikipedia, CC BY-SA 4.0');
    act(() => root?.unmount());
    api.getCatalogEntry.mockResolvedValue({ id: 'M31', name: 'Andromeda Galaxy', description: 'Our own words.' });
    await render('/print/book/book-1');
    expect(chapter()).toContain('Our own words.');
    expect(chapter()).not.toContain('Fetched from Wikipedia.');
    expect(chapter()).not.toContain('CC BY-SA');
  });

  it('opens each chapter with its picture, the name under it, when the book puts the picture first', async () => {
    api.getBook.mockResolvedValue({ ...BOOK, coverObjectId: null, objectIds: ['M31'], chapterLayout: 'picture' });
    await render('/print/book/book-1');
    const chapter = host.querySelector('[data-book-part="M31"]')!;
    const opener = chapter.querySelector('[data-story-opener]')!;
    expect(opener.querySelector('img')).not.toBeNull();
    // The name follows the picture.
    expect(opener.compareDocumentPosition(chapter.querySelector('h1')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // As large as the page allows: A5 is 210 mm tall, less 30 mm of margins and 40 mm for the caption.
    expect((opener.querySelector('img') as HTMLImageElement).style.maxHeight).toBe('140mm');
    act(() => root?.unmount());
    api.getBook.mockResolvedValue({ ...BOOK, coverObjectId: null, objectIds: ['M31'], chapterLayout: 'detailed' });
    await render('/print/book/book-1');
    expect(host.querySelector('[data-book-part="M31"] [data-story-opener]')).toBeNull();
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

  it('sets the pictures of an object together in rows when the book asks for a mosaic', async () => {
    const picture = (id: string) => ({
      id, objectId: 'M31', date: '2025-10-02', filename: `${id}.jpg`, originalName: id, title: '', notes: '', size: 1, mimeType: 'image/jpeg',
      uploadedAt: '2025-10-03T10:00:00Z', url: `/pictures/${id}.jpg`, path: `M31/processed/${id}.jpg`, thumbUrl: null, previewUrl: null, runId: null,
    });
    api.getAllProcessedImagesForObject.mockResolvedValue([picture('one'), picture('two'), picture('three')]);
    api.getBook.mockResolvedValue({
      ...BOOK, coverObjectId: null, objectIds: ['M31'], objectImageIds: { M31: 'one' }, picturesPerObject: 0, pictureLayout: 'mosaic',
    });
    await render('/print/book/book-1');
    const chapter = host.querySelector('[data-book-part="M31"]');
    const rows = [...chapter!.querySelectorAll('[data-story-mosaic]')];
    // The main picture stands alone, larger; the other two make one row under it, each with its night.
    expect(rows.map(r => r.querySelectorAll('img').length)).toEqual([2]);
    expect(chapter!.querySelectorAll('[data-story-mosaic] figcaption')).toHaveLength(2);
    expect(chapter!.querySelectorAll('img')).toHaveLength(3);
    expect([...chapter!.querySelectorAll('[data-story-mosaic] img')].map(i => i.getAttribute('src')))
      .toEqual(['/pictures/two.jpg', '/pictures/three.jpg']);
    expect(chapter!.querySelector('[data-story-extra]')).toBeNull();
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

  describe('with a design', () => {
    const parts = () => [...host.querySelectorAll('[data-book-part]')].map(s => s.getAttribute('data-book-part'));
    const part = (key: string) => host.querySelector(`[data-book-part="${key}"]`)!;

    it('sets each picture on a page of its own facing its words, starting on the left', async () => {
      const design = newDesign('photo');
      api.getBook.mockResolvedValue({ ...BOOK, design });
      await render('/print/book/book-1');
      // Title 2, contents 3 come out as title, introduction, contents: 2, 3, 4. Page 5 is a right-hand one, so it stays blank.
      expect(parts()).toEqual(['cover', 'title', 'intro', 'contents', 'blank:M31', 'M31', 'M31~1', 'M101', 'M101~1', 'NGC7000', 'NGC7000~1', 'nights', 'colophon']);
      expect(part('M31').querySelector('img')!.getAttribute('src')).toContain('M31');
      expect(part('M31').textContent).not.toContain('Andromeda Galaxy');
      expect(part('M31~1').querySelector('h1')!.textContent).toBe('Andromeda Galaxy');
      expect(part('nights').textContent).toContain('2 nights');
    });

    it('prints an object its own way: words, crop and layout, leaving the others as the book has them', async () => {
      const design = withObject(newDesign('photo'), 'M31', {
        layout: 'spread', name: 'Our neighbor', openingText: 'It is coming this way.', storyText: 'My own story.', nights: 'list',
        captionTexts: { 'img-M31': 'From the porch.' },
        frames: { 'img-M31': { x: 20, y: 50, zoom: 2, turn: 90 } },
      });
      api.getBook.mockResolvedValue({ ...BOOK, design });
      await render('/print/book/book-1');
      // The words go first here, so the two-page picture opens on a left-hand page.
      expect(parts().filter(p => p!.startsWith('M31'))).toEqual(['M31~2', 'M31', 'M31~1']);
      expect(part('M31').querySelector('img')!.style.transform).toContain('rotate(90deg)');
      expect(part('M31~2').textContent).toContain('Our neighbor');
      expect(part('M31~2').textContent).toContain('It is coming this way.');
      expect(part('M31~2').textContent).toContain('My own story.');
      expect(part('M31~2').querySelector('[data-facing-caption]')!.textContent).toBe('From the porch.');
      expect(part('M31~2').querySelector('table')).not.toBeNull();
      expect(part('M101~1').querySelector('table')).toBeNull();
      expect(part('contents').textContent).toContain('Our neighbor');
    });

    it('prints the pages asked for in their order, with sections, and none that are empty', async () => {
      const design = { ...newDesign('record'), front: ['dedication', 'title'] as const, back: ['closing', 'author', 'equipment'] as const,
        dedication: 'For my mother', authorText: '', closingText: 'Clear skies.', sections: 'constellation' as const, sectionTitles: { Andromeda: 'The Princess' } };
      api.getBook.mockResolvedValue({ ...BOOK, design });
      await render('/print/book/book-1');
      expect(parts()).toEqual(['cover', 'dedication', 'title', 'section:Andromeda', 'M31', 'section:Ursa Major', 'M101', 'section:Cygnus', 'NGC7000', 'closing', 'equipment']);
      expect(part('section:Andromeda').textContent).toContain('The Princess');
      expect(part('closing').textContent).toContain('Clear skies.');
    });

    it('says what to look at before printing', async () => {
      api.getAllProcessedImagesForObject.mockImplementation(async () => []);
      api.getBook.mockResolvedValue({ ...BOOK, title: 'My book', design: newDesign('photo') });
      await render('/print/book/book-1');
      // The check waits for the page to settle.
      for (let i = 0; i < 40 && !host.querySelector('[data-check]'); i++) await act(async () => { await new Promise(r => setTimeout(r, 50)); });
      const checks = [...host.querySelectorAll('[data-check]')].map(c => c.getAttribute('data-check'));
      expect(checks).toEqual(expect.arrayContaining(['title', 'noPicture', 'fewPages']));
    });

    it('keeps the check on the page while the app asks the server for something else, or for the book again', async () => {
      // jsdom never loads a picture, and the check waits for them.
      api.getAllProcessedImagesForObject.mockImplementation(async () => []);
      const asked = vi.fn();
      const client = await render('/print/book/book-1', <Poller onAsk={asked} />);
      const print = () => [...host.querySelectorAll('button')].find(x => x.textContent?.includes('Print'))!;
      const shown = () => !!host.querySelector('[data-check]') && !host.querySelector('[data-check]')!.closest('.invisible');
      for (let i = 0; i < 60 && !(shown() && !print().disabled); i++) await pause(50);
      const before = asked.mock.calls.length;
      const seen: string[] = [];
      for (let i = 0; i < 50; i++) { await pause(50); seen.push(`${shown()} ${print().disabled}`); }
      expect(asked.mock.calls.length).toBeGreaterThan(before);
      expect([...new Set(seen)]).toEqual(['true false']);
      // The book itself asked for again: Print waits, the check stays.
      let answer = () => {};
      api.getBook.mockImplementation(() => new Promise(r => { answer = () => r(BOOK); }));
      act(() => { void client.invalidateQueries({ queryKey: ['book', 'book-1'] }); });
      await pause(50);
      expect(print().disabled).toBe(true);
      expect(shown()).toBe(true);
      await act(async () => { answer(); });
    }, 15_000);
  });

  it.each(['photo', 'record', 'album'] as const)('never prints where the pictures were taken, nor file names (%s)', async style => {
    const design = newDesign(style);
    api.getBook.mockResolvedValue({ ...BOOK, design: { ...design, back: [...BOOK_BACK_PAGES], look: { ...design.look, nights: 'list', moon: true, weather: true, notes: true, facts: [...BOOK_FACTS], compare: true } } });
    await render('/print/book/book-1');
    const text = host.querySelector('[data-print-document]')?.textContent ?? '';
    for (const secret of ['Secret Garden', '48.85', '2.35', 'Light_M31', 'IMG_secret_name']) expect(text).not.toContain(secret);
  });

  it('leaves the weather column out when no night has weather', async () => {
    const design = newDesign('record');
    api.getBook.mockResolvedValue({ ...BOOK, design: { ...design, look: { ...design.look, nights: 'list', moon: true, weather: true } } });
    await render('/print/book/book-1');
    const heads = [...host.querySelectorAll('[data-print-document] th')].map(h => h.textContent);
    expect(heads).toContain('Moon');
    expect(heads).not.toContain('Weather');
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

  it('starts from the print settings saved with the book', async () => {
    api.getBook.mockResolvedValue({ ...BOOK, design: newDesign('photo') });
    await render('/print/book/book-1');
    // The photo style saves 3 mm of bleed with the book: A5 plus 6 mm each way.
    expect(host.querySelector('style')!.textContent).toContain('size: 154mm 216mm');
  });

  it('prints the cover alone, or the inside alone, and evens the count when asked', async () => {
    await render('/print/book/book-1?part=cover');
    expect([...host.querySelectorAll('[data-book-part]')].map(s => s.getAttribute('data-book-part'))).toEqual(['cover']);
    act(() => root?.unmount());
    // Inside alone: the title page, contents, introduction, three chapters, the index and the closing page make 8 pages, already even.
    await render('/print/book/book-1?part=inside&even=1');
    expect([...host.querySelectorAll('[data-book-part]')].map(s => s.getAttribute('data-book-part')))
      .toEqual(['title', 'contents', 'intro', 'M31', 'M101', 'NGC7000', 'index', 'colophon']);
    act(() => root?.unmount());
    // The whole book is 9 pages with its cover: one blank page makes it 10.
    await render('/print/book/book-1?even=1');
    expect(host.querySelector('[data-book-part="blank"]')).not.toBeNull();
  });

  it('shows one page at a time, the one named by the editor page strip, and keeps the rest laid out', async () => {
    await render('/print/book/book-1#M101');
    await act(async () => { view('One page').click(); });
    const out = (part: string) => host.querySelector(`[data-book-part="${part}"]`)!.className.includes('invisible');
    expect(out('M101')).toBe(false);
    expect(out('cover')).toBe(true);
    expect(out('M31')).toBe(true);
    // Every part is still in the page, so each can be counted and printed.
    expect(host.querySelectorAll('[data-book-part]')).toHaveLength(9);
  });

  it('steps through the pages with the strip and the arrow keys', async () => {
    await render('/print/book/book-1');
    await act(async () => { view('One page').click(); });
    const out = (part: string) => host.querySelector(`[data-book-part="${part}"]`)!.className.includes('invisible');
    expect(out('cover')).toBe(false);
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
    expect(out('cover')).toBe(true);
    expect(out('title')).toBe(false);
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); });
    expect(out('cover')).toBe(false);
    const nav = (label: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === label)!;
    await act(async () => { nav('Next page').click(); });
    expect(out('title')).toBe(false);
    await act(async () => { nav('Previous page').click(); });
    expect(out('cover')).toBe(false);
    await act(async () => { (host.querySelector('button[aria-label="Show Index"]') as HTMLElement).click(); });
    expect(out('index')).toBe(false);
  });

  it('opens on facing pages, but on one page in a narrow window or for the cover alone', async () => {
    await render('/print/book/book-1?part=cover');
    expect(host.querySelector('[data-spread]')).toBeNull();
    act(() => root!.unmount());
    await render('/print/book/book-1');
    expect(view('Facing pages').getAttribute('aria-pressed')).toBe('true');
    act(() => root!.unmount());
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('max-width'), addEventListener() {}, removeEventListener() {} }));
    try {
      await render('/print/book/book-1');
      expect(view('One page').getAttribute('aria-pressed')).toBe('true');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows facing pages as the book lies open, the cover alone on the right, and steps two pages at a time', async () => {
    await render('/print/book/book-1#M101');
    const faces = () => [...host.querySelectorAll('[data-spread] > *')].map(f => f.getAttribute('data-face'));
    const arrow = (key: string) => act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); });
    // Cover 1, title 2, contents 3, introduction 4, M31 5: M101 is page 6, on the left, facing NGC7000.
    expect(faces()).toEqual(['M101', 'NGC7000']);
    expect(host.querySelector('[data-face="M101"]')!.getAttribute('aria-label')).toBe('Page 6');
    // The parts stay laid out for counting and printing, out of sight.
    expect([...host.querySelectorAll('[data-book-part]')].filter(x => !x.className.includes('invisible')).map(x => x.getAttribute('data-book-part'))).toEqual([]);
    await arrow('ArrowRight');
    expect(faces()).toEqual(['index', 'colophon']);
    await arrow('ArrowRight');
    expect(faces()).toEqual(['index', 'colophon']);
    for (let i = 0; i < 4; i++) await arrow('ArrowLeft');
    expect(faces()).toEqual([null, 'cover']);
    // The strip goes to a part's first page.
    await act(async () => { (host.querySelector('button[aria-label="Show Introduction"]') as HTMLElement).click(); });
    expect(faces()).toEqual(['intro', 'M31']);
    // Back to one page: the page gone to.
    await act(async () => { view('One page').click(); });
    expect(host.querySelector('[data-spread]')).toBeNull();
    expect(host.querySelector('[data-book-part="intro"]')!.className.includes('invisible')).toBe(false);
  });

  it('numbers a facing page as printed, and leaves the title page and the closing page without one', async () => {
    await render('/print/book/book-1#title');
    const number = (face: string) => host.querySelector(`[data-face="${face}"] > div.tabular-nums`)?.textContent ?? null;
    expect(number('title')).toBeNull();
    expect(number('contents')).toBe('3');
    // Each facing page draws its part again, so the chapter shows its own content there.
    expect(host.querySelector('[data-face="contents"]')!.textContent).toContain('Introduction');
  });

  it('prints the cover for binding on one sheet: back, spine with the title, and front', async () => {
    await render('/print/book/book-1?part=wrap&spine=8');
    const wrap = host.querySelector('[data-book-part="wrap"]')!;
    expect(wrap.querySelector('[data-wrap-front] h1')!.textContent).toBe('Galaxies of a year');
    expect(wrap.querySelector('[data-wrap-spine]')!.textContent).toBe('Galaxies of a year');
    expect((wrap.querySelector('[data-wrap-spine]') as HTMLElement).style.width).toBe('8mm');
    expect(wrap.querySelector('[data-wrap-back]')!.textContent).toContain('3 objects');
    // The sheet is both A5 pages and the spine wide.
    expect(host.querySelector('style')!.textContent).toContain('size: 304mm 210mm');
    // The inside pages are counted, for the spine's estimate, but not printed; there is no cover page of its own.
    const inside = [...host.querySelectorAll('[data-book-part]')].filter(x => x.getAttribute('data-book-part') !== 'wrap');
    expect(inside.length).toBeGreaterThan(0);
    expect(inside.every(x => x.className.includes('print:hidden'))).toBe(true);
    expect(host.querySelector('[data-book-part="cover"]')).toBeNull();
  });

  it('leaves a thin spine without its title, and starts from an estimate the printer can replace', async () => {
    await render('/print/book/book-1?part=wrap');
    // Title, contents, introduction, three chapters, index and closing page: 8 inside pages, 4 leaves, 0.4 mm.
    const field = host.querySelector<HTMLInputElement>('input[type="number"]')!;
    expect(field.placeholder).toBe('0.4');
    expect(host.textContent).toContain('About 0.4 mm for 8 inside pages');
    expect(host.querySelector('[data-wrap-spine]')!.textContent).toBe('');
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
    api.getBook.mockRejectedValue(new ApiRequestError('No such book', 404, 'NOT_FOUND'));
    await render('/print/book/gone');
    expect(host.textContent).toContain('This book no longer exists.');
  });

  it('does not say the book is gone when it could not be read', async () => {
    api.getBook.mockRejectedValue(new ApiRequestError('disk I/O error', 500, null));
    await render('/print/book/gone');
    expect(host.textContent).not.toContain('This book no longer exists.');
    expect(host.textContent).toContain('This could not be loaded');
  });
});

describe('the book editor', () => {
  it('starts a new book with what the address brings, dropping objects no longer in the library', async () => {
    await render('/library/books/new?title=My%20Messier&object=M31&object=gone&object=M101&order=catalog&cover=M101');
    const open = async (step: string) => {
      const b = host.querySelector(`#book-step-${step} button[aria-expanded]`)!;
      if (b.getAttribute('aria-expanded') !== 'true') await act(async () => { (b as HTMLElement).click(); });
    };
    await open('name');
    expect((host.querySelector('#book-title') as HTMLInputElement).value).toBe('My Messier');
    await open('order');
    expect((host.querySelector('#book-order') as HTMLSelectElement).value).toBe('catalog');
    await open('objects');
    expect(host.querySelector('[aria-label="Use Pinwheel Galaxy on the cover"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector('[aria-label="Use Andromeda Galaxy on the cover"]')!.getAttribute('aria-pressed')).toBe('false');
    expect(lines(host.querySelector('[aria-labelledby="book-step-objects"] ol'))).toEqual([expect.stringContaining('Andromeda Galaxy'), expect.stringContaining('Pinwheel Galaxy')]);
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
    expect(lines(host.querySelector('[aria-labelledby="book-step-objects"] ol'))).toEqual([expect.stringContaining('Pinwheel Galaxy'), expect.stringContaining('Andromeda Galaxy')]);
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
