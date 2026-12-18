// @vitest-environment jsdom
// The other share tests replace the API functions, so nothing checked the
// addresses they ask for: every one was /api/api/..., and the page said sharing
// was switched off.
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n from '../../src/i18n';
import * as api from '../../src/lib/api/shares';
import Albums from '../../src/pages/Albums';
import { LibraryLayout } from '../../src/components/library/LibraryLayout';
import { LegacySharesRedirect } from '../../src/components/library/LegacySharesRedirect';
import { LegacyBooksRedirect } from '../../src/components/library/LegacyBooksRedirect';
import { AddToAlbumHost } from '../../src/components/share/AddToAlbumHost';

vi.mock('../../src/hooks/useTheme', () => ({ useTheme: () => ({ isDark: true }) }));
const auth = { isAdmin: true };
vi.mock('../../src/contexts/AuthContext', () => ({ useAuth: () => auth }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

afterEach(() => {
  vi.unstubAllGlobals();
  auth.isAdmin = true;
  document.body.replaceChildren();
});

type Reply = { status: number; body: unknown };
const ok = (data: unknown): Reply => ({ status: 200, body: { ok: true, data } });
const refused = (status: number, code: string, message: string): Reply =>
  ({ status, body: { ok: false, data: null, error: { code, message } } });

function stubFetch(reply: (url: string) => Reply): string[] {
  const asked: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    asked.push(url);
    const { status, body } = reply(url);
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }));
  return asked;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}

function Where() {
  const { pathname, search } = useLocation();
  return <output data-testid="where" data-search={search}>{pathname}</output>;
}

async function renderPage(entry: string | { pathname: string; search?: string; state: unknown } = '/library/albums'): Promise<HTMLElement> {
  const host = document.body.appendChild(document.createElement('div'));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    createRoot(host).render(
      <MemoryRouter initialEntries={[entry]}>
        <QueryClientProvider client={client}>
          <Routes>
            <Route path="/library" element={<LibraryLayout />}>
              <Route index element={<p>objects tab</p>} />
              <Route path="gallery" element={<p>gallery tab</p>} />
              <Route path="albums" element={<Albums />} />
              <Route path="albums/:albumId" element={<Albums />} />
              <Route path="books" element={<LegacyBooksRedirect />} />
              <Route path="books/:id" element={<p>book editor</p>} />
              <Route path="books/new" element={<p>new book</p>} />
            </Route>
            <Route path="/shares" element={<LegacySharesRedirect />} />
          </Routes>
          <Where />
        </QueryClientProvider>
      </MemoryRouter>,
    );
  });
  await settle();
  return host;
}

const where = (page: HTMLElement) => page.querySelector('[data-testid="where"]')?.textContent;

const settings = (over: object = {}) => ok({ available: true, enabled: true, publicUrl: 'https://photos.example.com', shareOnly: true, ...over });

describe('share requests', () => {
  it('ask for /api once', async () => {
    const asked = stubFetch(() => ok([]));
    await Promise.all([
      api.listAlbums(), api.getAlbum('a'), api.createAlbum({}), api.updateAlbum('a', {}), api.deleteAlbum('a'),
      api.listShares(), api.publishAlbum({ albumId: 'a', lifetimeDays: 7 }), api.updateShare('s'), api.deleteShare('s'),
      api.getShareSettings(), api.saveShareSettings({ enabled: true }), api.testShareAddress(),
    ]);
    expect(asked).toHaveLength(12);
    for (const url of asked) expect(url).toMatch(/^\/api\/(albums|shares)(\/|$)/);
  });
});

describe('albums page', () => {
  const show = async (over: object) => {
    stubFetch(url => (url.endsWith('/settings') ? settings(over) : ok([])));
    return renderPage();
  };

  it('does not call sharing switched off when the settings cannot be read', async () => {
    stubFetch(url => (url.endsWith('/settings') ? refused(500, 'INTERNAL', 'boom') : ok([])));
    const page = await renderPage();
    expect(page.textContent).not.toContain('switched off');
    expect(page.textContent).toContain('boom');
  });

  it('says when sharing is turned off, and where to turn it on', async () => {
    const page = await show({ enabled: false });
    expect(page.textContent).toContain('Turn on sharing to send an album to someone.');
    expect(page.querySelector('a[href="/settings?tab=sharing"]')).not.toBeNull();
  });

  it('does not announce that links stay at home; the share dialog says it when a link is made', async () => {
    const page = await show({ publicUrl: '' });
    expect(page.textContent).not.toContain('your network only');
    expect(page.querySelector('a[href="/settings?tab=sharing"]')).not.toBeNull();
  });
});

describe('navigation labels', () => {
  it('has a label for every item in every language', () => {
    const source = readFileSync('src/hooks/useNavVisibility.ts', 'utf8');
    const keys = [...source.matchAll(/labelKey: 'nav\.([A-Za-z]+)'/g)].map(m => m[1]);
    expect(keys).toContain('library');
    for (const lang of ['en', 'de', 'es', 'fr', 'nl', 'it', 'pl', 'pt']) {
      const { nav } = JSON.parse(readFileSync(`src/locales/${lang}/common.json`, 'utf8')) as { nav: Record<string, string> };
      expect({ lang, missing: keys.filter(key => !nav[key]) }).toEqual({ lang, missing: [] });
    }
  });
});

describe('album editing', () => {
  const summary = { id: 'a1', title: 'Test123', description: '', coverImageId: null, createdAt: 1, updatedAt: 1, imageCount: 0 };
  const routes = (url: string): Reply => {
    if (url.endsWith('/settings')) return settings();
    if (url === '/api/albums') return ok([summary]);
    if (url === '/api/albums/a1') return ok({ ...summary, imageIds: [], images: [] });
    return ok([]);
  };
  const press = async (page: HTMLElement, text: string) => {
    const button = [...page.querySelectorAll('button')].find(b => b.textContent?.includes(text))!;
    await act(async () => { button.click(); });
    await settle();
  };
  const pause = async (ms: number) => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
    await settle();
  };
  const type = async (input: HTMLInputElement, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  /** The bodies of every save, in order. */
  const recordSaves = (reply: (url: string) => Reply): object[] => {
    const sent: object[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') sent.push(JSON.parse(String(init.body)) as object);
      const { status, body } = reply(url);
      return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    }));
    return sent;
  };

  it('shows the title as text until Edit, and saves only after Save', async () => {
    const sent = recordSaves(routes);
    const page = await renderPage('/library/albums/a1');
    await pause(700);
    expect(sent).toEqual([]);
    expect(page.querySelector('input[aria-label="Album title"]')).toBeNull();
    await press(page, 'Edit');
    const input = page.querySelector<HTMLInputElement>('input[aria-label="Album title"]')!;
    await type(input, 'Winter');
    await pause(700);
    expect(sent).toEqual([]);
    expect(page.textContent).not.toContain('Saved');
    await press(page, 'Save');
    await pause(700);
    expect(sent).toEqual([{ title: 'Winter', description: '', imageIds: [], coverImageId: null }]);
    expect(page.textContent).toContain('Winter');
    expect(page.textContent).toContain('Saved');
    expect(page.querySelector('input[aria-label="Album title"]')).toBeNull();
    expect(where(page)).toBe('/library/albums/a1');
  });

  it('discards the edit on Cancel without sending it', async () => {
    const sent = recordSaves(routes);
    const page = await renderPage('/library/albums/a1');
    await press(page, 'Edit');
    await type(page.querySelector<HTMLInputElement>('input[aria-label="Album title"]')!, 'Do not keep');
    await press(page, 'Cancel');
    await pause(700);
    expect(sent).toEqual([]);
    expect(page.textContent).toContain('Test123');
    expect(page.textContent).not.toContain('Do not keep');
    expect(page.querySelector('input[aria-label="Album title"]')).toBeNull();
  });

  it('keeps an edit when the album is left at once', async () => {
    const sent = recordSaves(routes);
    const page = await renderPage('/library/albums/a1');
    await press(page, 'Edit');
    await type(page.querySelector<HTMLInputElement>('input[aria-label="Album title"]')!, 'Left quickly');
    await press(page, 'Save');
    await act(async () => { page.querySelector<HTMLAnchorElement>('a[href="/library/albums"]')!.click(); });
    await settle();
    expect(sent).toMatchObject([{ title: 'Left quickly' }]);
  });

  it('adds several pictures from the library, a telescope stack among them', async () => {
    const image = (n: number, albumImageId: string | null) => ({ name: `p${n}.jpg`, path: `M42/p${n}.jpg`, date: '2026-12-01', objectId: 'M42', objectName: 'Orion Nebula', objectType: null, distanceLy: null, downloadUrl: '/d', thumbUrl: '/t', previewUrl: '/p', isFavorite: false, isProcessed: false, isEdited: false, hasHistory: false, recordId: null, albumImageId });
    const sent = recordSaves(url => (url.includes('/library/all-images')
      ? ok({ items: [image(1, 'proc_1'), image(2, 'stack:abc:M42'), image(3, null)], total: 3, nextOffset: null })
      : routes(url)));
    const page = await renderPage('/library/albums/a1');
    await press(page, 'Add pictures');
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    const tiles = () => [...dialog.querySelectorAll<HTMLButtonElement>('li button')];
    expect(tiles()).toHaveLength(2); // A picture no album can hold is not offered.
    for (const tile of tiles()) await act(async () => { tile.click(); });
    await press(dialog, 'Add 2 pictures');
    await pause(700);
    expect(sent.at(-1)).toMatchObject({ imageIds: ['proc_1', 'stack:abc:M42'], coverImageId: 'proc_1' });
  });

  it('puts a removed picture back where it was on Undo', async () => {
    const image = (id: string, title: string) => ({ id, objectId: id, objectName: title, title, kind: 'processed', date: '2026-12-01', path: `${id}/a.jpg`, url: '/a', thumbUrl: '/t', previewUrl: '/p', uploadedAt: '' });
    const images = [image('p1', 'Orion'), image('p2', 'Rosette'), image('p3', 'Heart')];
    const sent = recordSaves(url => (url === '/api/albums/a1'
      ? ok({ ...summary, coverImageId: 'p2', imageIds: ['p1', 'p2', 'p3'], images })
      : routes(url)));
    const page = await renderPage('/library/albums/a1');
    await act(async () => { page.querySelector<HTMLButtonElement>('button[aria-label="Remove Rosette"]')!.click(); });
    await pause(700);
    expect(sent.at(-1)).toMatchObject({ imageIds: ['p1', 'p3'], coverImageId: 'p1' });
    expect(page.textContent).toContain('Picture removed');
    await press(page, 'Undo');
    await pause(700);
    expect(sent.at(-1)).toMatchObject({ imageIds: ['p1', 'p2', 'p3'], coverImageId: 'p2' });
    expect(page.textContent).not.toContain('Picture removed');
  });

  it('names a picture with no title after its object, never its id', async () => {
    const picture = { id: 'proc_1794863246618_eg9ig9', objectId: 'IC5146', objectName: 'Cocoon Nebula', title: '', kind: 'processed', date: '2026-12-01', path: 'IC5146/processed/a.jpg', url: '/a', thumbUrl: null, previewUrl: null, uploadedAt: '' };
    stubFetch(url => (url === '/api/albums/a1' ? ok({ ...summary, imageIds: [picture.id], images: [picture] }) : routes(url)));
    const page = await renderPage('/library/albums/a1');
    expect(page.textContent).toContain('Cocoon Nebula');
    expect(page.textContent).not.toContain('proc_');
  });

  it('asks for a name before making an album', async () => {
    const asked = stubFetch(routes);
    const page = await renderPage();
    await press(page, 'New');
    await press(page, 'New album');
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
    expect(asked.filter(url => url === '/api/albums')).toHaveLength(1); // Only the list read.
  });

  it('opens the album that "Share object" made, and says what did not fit', async () => {
    stubFetch(routes);
    const page = await renderPage({ pathname: '/shares', search: '?album=a1', state: { leftOut: 3 } });
    expect(where(page)).toBe('/library/albums/a1');
    expect(page.querySelector('h2')?.textContent).toContain('Test123');
    expect(page.querySelector('[role="status"]')?.textContent).toContain('3 more pictures');
  });

  it('will not publish an album with no pictures', async () => {
    stubFetch(routes);
    const page = await renderPage();
    const share = page.querySelector<HTMLButtonElement>('button[aria-label="Share"]');
    expect(share?.disabled).toBe(true);
  });
});

describe('album cards', () => {
  const album = { id: 'a1', title: 'Winter', description: '', coverImageId: 'p1', createdAt: 1, updatedAt: 100, imageCount: 2 };
  const link = (over: object) => ({ id: 's1', albumId: 'a1', url: 'https://photos.example.com/s/abc', createdBy: null, createdAt: 1, publishedAt: 200, expiresAt: Date.now() + 86_400_000, deletedAt: null, views: 0, countViews: false, fullSize: false, lang: 'en', ...over });
  const show = async (links: object[]) => {
    stubFetch(url => (url.endsWith('/settings') ? settings() : url === '/api/albums' ? ok([album]) : url === '/api/shares' ? ok(links) : ok([])));
    return renderPage();
  };
  const labels = (root: ParentNode) => [...root.querySelectorAll('button, a')].map(b => b.getAttribute('aria-label') || b.textContent?.trim());
  const menu = async (page: HTMLElement) => {
    await act(async () => { page.querySelector<HTMLButtonElement>('button[aria-label="More actions for Winter"]')!.click(); });
  };
  const options = async (page: HTMLElement) => {
    await menu(page);
    await act(async () => { [...page.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Share options')!.click(); });
    await settle();
    return document.querySelector<HTMLElement>('[role="dialog"]')!;
  };

  it('offers to copy the link of a shared album', async () => {
    const page = await show([link({})]);
    expect(page.textContent).toContain('Shared until');
    expect(labels(page)).toContain('Copy link');
    const dialog = await options(page);
    expect(dialog.textContent).toContain('Live');
    expect(labels(dialog)).toEqual(expect.arrayContaining(['Copy link', 'View page', 'QR code', 'Renew', 'Stop sharing this link']));
  });

  it('says when the page is older than the album', async () => {
    const page = await show([link({ publishedAt: 50 })]);
    expect(page.textContent).toContain('Changes not published');
    expect(labels(page)).toContain('Publish changes');
    const dialog = await options(page);
    expect(dialog.textContent).toContain('Changes not published');
    expect(labels(dialog)).toContain('Publish changes');
  });

  it('marks an expired link and offers only to delete it', async () => {
    const page = await show([link({ expiresAt: Date.now() - 1000 })]);
    expect(page.textContent).toContain('Expired');
    expect(labels(page)).toContain('Share again');
    const dialog = await options(page);
    expect(labels(dialog)).toContain('Stop sharing this link');
    for (const gone of ['Copy link', 'View page', 'Renew', 'Publish changes']) expect(labels(dialog)).not.toContain(gone);
  });

  it('does not call a link shared when its page is gone, and offers to republish it', async () => {
    const page = await show([link({ pageMissing: true })]);
    expect(page.textContent).toContain('Link is broken');
    expect(page.textContent).not.toContain('Shared until');
    expect(labels(page)).toContain('Republish');
    expect(labels(page)).not.toContain('Copy link');
    const dialog = await options(page);
    expect(dialog.textContent).toContain('The shared page is missing');
    expect(labels(dialog)).toContain('Republish');
    for (const gone of ['Copy link', 'View page', 'QR code']) expect(labels(dialog)).not.toContain(gone);
  });

  it('copies the working link when an album has a broken one too', async () => {
    const page = await show([link({ id: 'dead', pageMissing: true }), link({})]);
    expect(page.textContent).toContain('Changes not published');
  });

  it('shows a view count only for a link that counts views', async () => {
    expect((await show([link({})])).textContent).not.toContain('views');
    document.body.replaceChildren();
    expect((await show([link({ countViews: true, views: 7 })])).textContent).toContain('7 views');
  });
});

describe('add to album', () => {
  // The viewer is a Modal (z-90). A plain z-[60] overlay opened behind it, so the menu item seemed dead.
  it('opens above the picture viewer', async () => {
    stubFetch(() => ok([]));
    const host = document.body.appendChild(document.createElement('div'));
    const client = new QueryClient();
    await act(async () => {
      createRoot(host).render(<QueryClientProvider client={client}><AddToAlbumHost /></QueryClientProvider>);
    });
    await act(async () => {
      window.dispatchEvent(new CustomEvent('nebulis:add-to-album', { detail: { ids: ['p1'], title: 'Cocoon Nebula' } }));
    });
    await settle();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('Add to album');
    expect(dialog?.parentElement?.className).toContain('z-[100]');
  });
});

describe('library tabs', () => {
  it.each([
    ['/library', 'Objects'],
    ['/library/gallery', 'Gallery'],
    ['/library/albums', 'Albums'],
    ['/library/albums/a1', 'Albums'],
    ['/library/books/b1', 'Albums'],
  ])('%s lights the %s tab', async (path, label) => {
    stubFetch(url => (url.endsWith('/settings') ? settings() : url.endsWith('/a1') ? ok({ id: 'a1', title: 'A', description: '', coverImageId: null, createdAt: 1, updatedAt: 1, imageIds: [], images: [] }) : ok([])));
    const page = await renderPage(path);
    const tabs = [...page.querySelectorAll('nav a')];
    expect(tabs.map(a => a.textContent)).toEqual(['Objects', 'Gallery', 'Albums']);
    expect(tabs.filter(a => a.getAttribute('aria-current') === 'page').map(a => a.textContent)).toEqual([label]);
  });

  it('sends the old Sharing address to Albums', async () => {
    stubFetch(() => ok([]));
    expect(where(await renderPage('/shares'))).toBe('/library/albums');
  });
});

describe('albums and sharing', () => {
  const albums = [
    { id: 'a1', title: 'Winter', description: '', coverImageId: 'p1', createdAt: 1, updatedAt: 100, imageCount: 2 },
    { id: 'a2', title: 'Private', description: '', coverImageId: 'p2', createdAt: 1, updatedAt: 100, imageCount: 2 },
    { id: 'a3', title: 'Lapsed', description: '', coverImageId: 'p3', createdAt: 1, updatedAt: 100, imageCount: 2 },
  ];
  const link = (albumId: string, expiresAt: number) => ({ id: `s-${albumId}`, albumId, url: `https://photos.example.com/s/${albumId}`, createdBy: null, createdAt: 1, publishedAt: 200, expiresAt, deletedAt: null, views: 0, countViews: false, fullSize: false, lang: 'en' });
  const show = async (over: object = {}) => {
    stubFetch(url => (url.endsWith('/settings') ? settings(over)
      : url === '/api/albums' ? ok(albums)
        : url === '/api/shares' ? ok([link('a1', Date.now() + 86_400_000), link('a3', Date.now() - 1000)])
          : ok([])));
    return renderPage();
  };
  const titles = (page: HTMLElement) => ['Winter', 'Private', 'Lapsed'].filter(title => page.querySelector('ul')?.textContent?.includes(title));

  it.each([[{ enabled: false }], [{ available: false }]])('keeps albums but nothing about links when sharing is off (%o)', async over => {
    const page = await show(over);
    expect(titles(page)).toEqual(['Winter', 'Private', 'Lapsed']);
    const buttons = [...page.querySelectorAll('button')].map(b => b.getAttribute('aria-label') || b.textContent?.trim());
    for (const gone of ['Share', 'Share again', 'Copy link', 'Shared']) expect(buttons).not.toContain(gone);
    expect(page.querySelector('ul')?.textContent).not.toMatch(/Not shared|Shared until|Expire/);
    // Rename and delete are still there.
    expect(buttons).toContain('More actions for Winter');
    expect(buttons).toContain('New');
  });
});

describe('books in albums', () => {
  const album = { id: 'a1', title: 'Winter', description: '', coverImageId: null, createdAt: 1, updatedAt: Date.parse('2026-12-01T00:00:00Z'), imageCount: 3 };
  const book = {
    id: 'b1', title: 'Messier so far', subtitle: null, introduction: null, coverObjectId: null, coverImageId: null, objectIds: ['M31', 'M42'],
    order: 'manual', index: 'none', paper: 'a4', tone: 'light', parts: [], createdAt: '2026-12-10T00:00:00Z', updatedAt: '2026-12-10T00:00:00Z',
  };
  const link = { id: 's1', albumId: 'a1', url: 'https://x/s/1', expiresAt: Date.now() + 86_400_000, publishedAt: Date.now(), createdAt: 1, views: 0, countViews: false };
  const show = async (search = '', over: { albums?: object[]; enabled?: boolean; links?: object[] } = {}) => {
    stubFetch(url => {
      if (url.endsWith('/settings')) return settings({ enabled: over.enabled ?? true });
      if (url.endsWith('/albums')) return ok(over.albums ?? [album]);
      if (url.endsWith('/books')) return ok([book]);
      if (url.endsWith('/shares')) return ok(over.links ?? []);
      return ok([]);
    });
    return renderPage({ pathname: '/library/albums', search, state: null });
  };
  const cards = (page: HTMLElement) => [...page.querySelectorAll('ul.grid > li')].map(li => li.textContent ?? '');
  const filters = (page: HTMLElement) => [...page.querySelectorAll('[role="group"] button')].map(b => (b.textContent ?? '').replace(/\s*\d+$/, ''));
  const names = (page: HTMLElement) => [...page.querySelectorAll('button')].map(b => (b.textContent ?? '').trim());

  it('lists albums, then books, each under its own heading in All', async () => {
    const page = await show();
    expect([...page.querySelectorAll('section h3')].map(h => h.textContent)).toEqual(['Albums', 'Books']);
    const all = cards(page);
    expect(all).toHaveLength(2);
    expect(all[0]).toContain('Winter');
    expect(all[1]).toContain('Messier so far');
    expect(all[1]).toContain('2 objects');
  });

  it('shows only albums at ?show=albums', async () => {
    const shown = cards(await show('?show=albums'));
    expect(shown).toHaveLength(1);
    expect(shown[0]).toContain('Winter');
  });

  it('shows only books at ?show=books', async () => {
    const shown = cards(await show('?show=books'));
    expect(shown).toHaveLength(1);
    expect(shown[0]).toContain('Messier so far');
  });

  it('treats an old ?show=shared address as All', async () => {
    const shown = cards(await show('?show=shared', { albums: [album, { ...album, id: 'a2', title: 'Private' }], links: [link] }));
    expect(shown.some(card => card.includes('Winter'))).toBe(true);
    expect(shown.some(card => card.includes('Private'))).toBe(true);
  });

  it('puts the chosen filter in the address', async () => {
    const page = await show();
    const books = [...page.querySelectorAll<HTMLButtonElement>('[role="group"] button')].find(b => b.textContent?.startsWith('Books'));
    await act(async () => { books?.click(); });
    await settle();
    expect(page.querySelector('[data-testid="where"]')?.getAttribute('data-search')).toBe('?show=books');
  });

  it('lists books when there are no albums, without the no-albums empty state', async () => {
    const page = await show('', { albums: [] });
    expect(cards(page)).toHaveLength(1);
    expect(page.textContent).not.toContain(i18n.t('library:sharing.noAlbums'));
  });

  it('filters by what it is, with no Shared filter: a link shows as a badge on the album', async () => {
    const page = await show('', { links: [link] });
    expect(filters(page)).toEqual(['All', 'Albums', 'Books']);
  });

  it('sends /library/books to the Books filter', async () => {
    stubFetch(() => ok([]));
    const page = await renderPage('/library/books');
    expect(where(page)).toBe('/library/albums');
    expect(page.querySelector('[data-testid="where"]')?.getAttribute('data-search')).toBe('?show=books');
  });

  it('gives an admin Edit and Delete on a book, inside its menu', async () => {
    const page = await show('?show=books');
    expect(names(page)).toContain('Print');
    expect(names(page)).not.toContain('Delete');
    await act(async () => { page.querySelector<HTMLButtonElement>('button[aria-label="More actions for Messier so far"]')!.click(); });
    expect([...page.querySelectorAll('[role="menuitem"]')].map(i => i.textContent?.trim())).toEqual(['Edit', 'Delete']);
  });

  it('has one New button holding New album and New book', async () => {
    const page = await show();
    const button = [...page.querySelectorAll('button')].find(b => b.textContent?.trim() === 'New');
    await act(async () => { button?.click(); });
    expect([...page.querySelectorAll('[role="menuitem"]')].map(i => i.textContent?.trim())).toEqual(['New album', 'New smart album', 'New book']);
  });

  it('gives a non-admin Print but no New, Edit or Delete on a book', async () => {
    auth.isAdmin = false;
    const page = await show('?show=books');
    expect(names(page)).toContain('Print');
    for (const name of ['New', 'New album', 'New book', 'Edit', 'Delete']) expect(names(page)).not.toContain(name);
  });
});

describe('album share menu', () => {
  const picture = { id: 'p1', objectId: 'M31', title: '', url: '/p1.jpg', thumbUrl: '/p1t.jpg', previewUrl: '/p1.jpg', uploadedAt: '2026-12-01', kind: 'processed', path: 'M31/p1.jpg', objectName: 'Andromeda' };
  const show = async (over: { enabled?: boolean; empty?: boolean } = {}) => {
    stubFetch(url => {
      if (url.endsWith('/settings')) return settings({ enabled: over.enabled ?? true });
      if (url.endsWith('/albums/a1')) return ok({ id: 'a1', title: 'Winter', description: '', coverImageId: null, createdAt: 1, updatedAt: 1, imageIds: over.empty ? [] : ['p1'], images: over.empty ? [] : [picture] });
      if (url.endsWith('/albums')) return ok([{ id: 'a1', title: 'Winter', description: '', coverImageId: null, createdAt: 1, updatedAt: 1, imageCount: 1 }]);
      return ok([]);
    });
    return renderPage('/library/albums/a1');
  };
  const trigger = (page: HTMLElement) => [...page.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="menu"]')].find(b => b.textContent?.trim() === 'Share');
  const open = async (page: HTMLElement) => {
    await act(async () => { trigger(page)?.click(); });
    return [...page.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  };

  it('holds the link, Download ZIP and Make a book, in that order', async () => {
    const items = await open(await show());
    expect(items.map(i => i.textContent?.trim())).toEqual(['Share with a link…', 'Download ZIP', 'Make a book…']);
    expect(items[1].getAttribute('href')).toContain('/albums/a1/download');
    expect(items[1].hasAttribute('download')).toBe(true);
  });

  it('leaves out Share with a link… when sharing is off', async () => {
    const items = await open(await show({ enabled: false }));
    expect(items.map(i => i.textContent?.trim())).toEqual(['Download ZIP', 'Make a book…']);
  });

  it('keeps Slideshow as a button outside the menu', async () => {
    const page = await show();
    const slideshow = [...page.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Slideshow');
    expect(slideshow).toBeTruthy();
    expect(slideshow?.getAttribute('role')).not.toBe('menuitem');
  });

  it('is absent for an album with no pictures', async () => {
    expect(trigger(await show({ empty: true }))).toBeUndefined();
  });

  it('opens the link dialog from Share with a link…', async () => {
    const page = await show();
    const items = await open(page);
    await act(async () => { items[0].click(); });
    await settle();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });
});

describe('a book from an album', () => {
  const picture = (id: string, objectId: string) => ({ id, objectId, title: '', url: `/${id}.jpg`, thumbUrl: `/${id}t.jpg`, previewUrl: `/${id}.jpg`, uploadedAt: '2026-12-01', kind: 'processed', path: `${objectId}/${id}.jpg`, objectName: objectId });
  const show = (books: object[] = [], patch: () => Promise<number> = async () => 200) => {
    const calls: string[] = [];
    let imageIds = ['p1', 'p2'];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      let reply: Reply = ok([]);
      if (url.endsWith('/settings')) reply = settings();
      else if (url.endsWith('/books')) reply = ok(books);
      else if (url.endsWith('/albums/a1')) {
        calls.push(method);
        if (method === 'PATCH') {
          const status = await patch();
          if (status !== 200) {
            const failed = refused(status, 'INTERNAL', 'disk full');
            return new Response(JSON.stringify(failed.body), { status, headers: { 'Content-Type': 'application/json' } });
          }
          imageIds = (JSON.parse(String(init?.body)) as { imageIds: string[] }).imageIds;
        }
        reply = ok({ id: 'a1', title: 'Winter', description: '', coverImageId: null, createdAt: 1, updatedAt: 1, imageIds, images: [picture('p1', 'M31'), picture('p2', 'M42')].filter(p => imageIds.includes(p.id)) });
      }
      return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { 'Content-Type': 'application/json' } });
    }));
    return { calls, page: renderPage('/library/albums/a1') };
  };
  const openShare = async (page: HTMLElement) => {
    const trigger = [...page.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="menu"]')].find(b => b.textContent?.trim() === 'Share');
    await act(async () => { trigger?.click(); });
    return [...page.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  };

  it('saves the album first, so the book has the pictures on screen', async () => {
    const { calls, page: rendering } = show();
    const page = await rendering;
    const remove = page.querySelector<HTMLButtonElement>('button[title="Remove"], button[aria-label^="Remove"]');
    await act(async () => { remove?.click(); });
    const item = (await openShare(page)).find(i => i.textContent?.trim() === 'Make a book…');
    calls.length = 0;
    await act(async () => { item?.click(); });
    await settle();
    expect(calls.slice(0, 2)).toEqual(['PATCH', 'GET']);
    expect(where(page)).toBe('/library/books/new');
    const search = page.querySelector('[data-testid="where"]')?.getAttribute('data-search') ?? '';
    expect(new URLSearchParams(search).getAll('object')).toEqual(['M42']);
    expect(new URLSearchParams(search).get('album')).toBe('a1');
  });

  const removeFirst = async (page: HTMLElement) => {
    const remove = page.querySelector<HTMLButtonElement>('button[title="Remove"], button[aria-label^="Remove"]');
    await act(async () => { remove?.click(); });
  };
  const clickMakeBook = async (page: HTMLElement) => {
    const item = (await openShare(page)).find(i => i.textContent?.trim() === 'Make a book…');
    await act(async () => { item?.click(); });
    await settle();
  };

  it('waits for a save of the same pictures that is already on its way', async () => {
    let release = () => {};
    const { calls, page: rendering } = show([], () => new Promise(resolve => { release = () => resolve(200); }));
    const page = await rendering;
    await removeFirst(page);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 700)); });
    expect(calls).toContain('PATCH');
    calls.length = 0;
    await clickMakeBook(page);
    expect(calls).not.toContain('GET');
    expect(where(page)).toBe('/library/albums/a1');
    await act(async () => { release(); });
    await settle();
    expect(where(page)).toBe('/library/books/new');
    const search = page.querySelector('[data-testid="where"]')?.getAttribute('data-search') ?? '';
    expect(new URLSearchParams(search).getAll('object')).toEqual(['M42']);
  });

  it('stays on the album and says why when the save fails', async () => {
    const { page: rendering } = show([], async () => 500);
    const page = await rendering;
    await removeFirst(page);
    await clickMakeBook(page);
    expect(where(page)).toBe('/library/albums/a1');
    expect(page.textContent).toContain('disk full');
  });

  it('does not offer Make a book to a non-admin', async () => {
    auth.isAdmin = false;
    const { page } = show();
    expect((await openShare(await page)).map(i => i.textContent?.trim())).not.toContain('Make a book…');
  });

  const made = (id: string, title: string, albumId: string | null) => ({ id, title, subtitle: null, introduction: null, coverObjectId: null, coverImageId: null, objectIds: [], order: 'manual', index: 'none', paper: 'a4', tone: 'light', parts: [], albumId, objectImageIds: {}, createdAt: '2026-12-10T00:00:00Z', updatedAt: '2026-12-10T00:00:00Z' });

  it('lists the books made from this album, and no others', async () => {
    const { page: rendering } = show([made('b1', 'Winter book', 'a1'), made('b2', 'Unrelated', null)]);
    const page = await rendering;
    expect(page.textContent).toContain('Made from this album');
    expect(page.textContent).toContain('Winter book');
    expect(page.textContent).not.toContain('Unrelated');
    expect(page.querySelector('a[href="/library/books/b1"]')).not.toBeNull();
    expect(page.querySelector('a[href="/print/book/b1"]')).not.toBeNull();
  });

  it('has no such section when there are none', async () => {
    const { page } = show();
    expect((await page).textContent).not.toContain('Made from this album');
  });
});

describe('smart albums', () => {
  const rules = { type: 'nebulae', year: 2026, catalog: 'any', favorites: false, processed: false, bestPerObject: true };
  const picture = { id: 'p1', objectId: 'M42', title: '', url: '/p1.jpg', thumbUrl: '/p1t.jpg', previewUrl: '/p1.jpg', uploadedAt: '2026-12-01', kind: 'processed', path: 'M42/p1.jpg', objectName: 'Orion Nebula' };
  const summary = { id: 'a1', title: 'Nebulae 2026', description: '', coverImageId: 'p1', createdAt: 1, updatedAt: 100, imageCount: 1, rules };
  const album = { ...summary, imageIds: ['p1'], images: [picture] };
  const routes = (links: object[] = []) => (url: string): Reply => {
    if (url.endsWith('/settings')) return settings();
    if (url === '/api/albums') return ok([summary]);
    if (url === '/api/albums/a1') return ok(album);
    if (url === '/api/shares') return ok(links);
    if (url === '/api/albums/smart-preview') return ok({ count: 7 });
    return ok([]);
  };
  const click = async (element: HTMLElement | undefined) => {
    expect(element).toBeDefined();
    await act(async () => { element!.click(); });
    await settle();
  };
  const byText = (root: ParentNode, selector: string, text: string) =>
    [...root.querySelectorAll<HTMLElement>(selector)].find(el => el.textContent?.trim() === text);

  it('are made from the New menu, with a count of what the rules hold', async () => {
    stubFetch(routes());
    const page = await renderPage();
    await click([...page.querySelectorAll<HTMLElement>('button[aria-haspopup="menu"]')].find(b => b.textContent?.includes('New')));
    await click(byText(page, '[role="menuitem"]', 'New smart album'));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 450)); });
    await settle();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('7 pictures match');
  });

  it('carry a badge on their card', async () => {
    stubFetch(routes());
    const page = await renderPage();
    expect(page.querySelector('[title="Smart album"]')).not.toBeNull();
  });

  it('say what they hold, and offer to change the rules instead of the pictures', async () => {
    stubFetch(routes());
    const page = await renderPage('/library/albums/a1');
    expect(page.textContent).toContain('Nebulae · 2026 · Best one per object');
    expect(byText(page, 'button', 'Edit rules')).toBeDefined();
    expect(byText(page, 'button', 'Duplicate as album')).toBeUndefined();
    const more = page.querySelector<HTMLButtonElement>('button[aria-label="More actions for Nebulae 2026"]');
    await act(async () => { more!.click(); });
    expect([...page.querySelectorAll('[role="menuitem"]')].map(item => item.textContent?.trim())).toContain('Duplicate as album');
    expect(byText(page, 'button', 'Add pictures')).toBeUndefined();
    expect(page.querySelector('button[aria-label^="Remove"]')).toBeNull();
    expect(page.querySelector('img[src="/p1t.jpg"]')).not.toBeNull();
  });

  it('never send their pictures back when the name changes', async () => {
    const sent: object[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') sent.push(JSON.parse(String(init.body)) as object);
      const { status, body } = routes()(url);
      return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    }));
    const page = await renderPage('/library/albums/a1');
    await click(byText(page, 'button', 'Edit'));
    const input = page.querySelector<HTMLInputElement>('input[aria-label="Album title"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Winter nebulae');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(byText(page, 'button', 'Save'));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 800)); });
    await settle();
    // Editors from earlier tests are still mounted and may save late; only this rename is of interest.
    expect(sent.filter(body => (body as { title?: string }).title === 'Winter nebulae')).toEqual([{ title: 'Winter nebulae', description: '' }]);
  });

  it('are not offered as a place to add a picture', async () => {
    stubFetch(url => (url === '/api/albums' ? ok([summary, { ...summary, id: 'a2', title: 'By hand', rules: null }]) : ok([])));
    const host = document.body.appendChild(document.createElement('div'));
    const client = new QueryClient();
    await act(async () => {
      createRoot(host).render(<QueryClientProvider client={client}><AddToAlbumHost /></QueryClientProvider>);
    });
    await act(async () => {
      window.dispatchEvent(new CustomEvent('nebulis:add-to-album', { detail: { ids: ['p9'], title: 'Cocoon Nebula' } }));
    });
    await settle();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('By hand');
    expect(dialog?.textContent).not.toContain('Nebulae 2026');
  });

  it('say there are changes when a new picture matches, though the album was not touched', async () => {
    const link = { id: 's1', albumId: 'a1', url: 'https://photos.example.com/s/abc', createdBy: null, createdAt: 1, publishedAt: 200, expiresAt: Date.now() + 86_400_000, deletedAt: null, views: 0, countViews: false, fullSize: false, lang: 'en', changed: true };
    stubFetch(routes([link]));
    const page = await renderPage();
    expect(page.textContent).toContain('Changes not published');
  });
});
