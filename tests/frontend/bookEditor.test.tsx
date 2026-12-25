// @vitest-environment jsdom
/**
 * The book editor (pages/BookEditor.tsx): the object dropdown, adding several at once, the confirm before the list is
 * cleared and the question before unsaved changes are left behind.
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';

vi.mock('../../src/contexts/AuthContext', () => ({ useAuth: () => ({ isAdmin: true }) }));
vi.mock('../../src/hooks/useTheme', () => ({ useTheme: () => ({ isDark: true, theme: 'dark' }) }));
// Pictures per object, empty unless a test gives some; their sizes in pixels, by path.
const shelf = vi.hoisted(() => ({
  pictures: {} as Record<string, { name: string; path: string; date: string; downloadUrl: string }[]>,
  sizes: {} as Record<string, { width: number; height: number }>,
}));
vi.mock('../../src/lib/api/books', async original => ({
  ...(await original<object>()),
  getBookPictureSize: (path: string) => (shelf.sizes[path] ? Promise.resolve(shelf.sizes[path]) : Promise.reject(new Error('404'))),
}));
vi.mock('../../src/components/print/StoryChapter', () => ({ StoryChapter: ({ objectId }: { objectId: string }) => <p>chapter of {objectId}</p> }));
vi.mock('../../src/lib/api/library', async original => ({
  ...(await original<object>()),
  getAllProcessedImagesForObject: () => Promise.resolve([]),
  getStackedImages: (id: string) => Promise.resolve(shelf.pictures[id] ?? []),
  getLibraryObjects: () => Promise.resolve([
    { id: 'NGC7293', name: 'Helix Nebula', catalogId: 'NGC7293' },
    { id: 'IC1396', name: 'Elephant Trunk Nebula', catalogId: 'IC1396' },
    { id: 'M33', name: 'Triangulum Galaxy', catalogId: 'M33' },
  ]),
}));
vi.mock('../../src/lib/api/observations', async original => ({
  ...(await original<object>()),
  getObservations: () => Promise.resolve([]),
}));

import { BookEditor } from '../../src/pages/BookEditor';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView ??= () => {};

beforeAll(async () => {
  await i18n.changeLanguage('en');
  await i18n.loadNamespaces(['catalogs', 'observations', 'common']);
});

let root: Root | null = null;
afterEach(() => {
  shelf.pictures = {};
  shelf.sizes = {};
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const stack = (id: string, date = '2026-10-01') => ({ name: 'stack.jpg', path: `${id}/stack.jpg`, date, downloadUrl: `/file/${id}` });

const flush = () => act(async () => { await new Promise(r => setTimeout(r, 30)); });

async function render(query = '') {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={[`/library/books/new${query}`]}>
          <Routes>
            <Route path="/library/books/:id" element={<BookEditor />} />
            <Route path="*" element={<p>somewhere else</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

const search = () => document.querySelector<HTMLInputElement>('#book-search')!;
const options = () => [...document.querySelectorAll<HTMLElement>('[role=option]')];
const listed = () => [...document.querySelectorAll('[aria-labelledby="book-step-objects"] ol li')].map(li => li.textContent);

async function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function key(k: string) {
  await act(async () => { search().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });
}
async function click(el: Element | null | undefined) {
  if (!el) throw new Error('nothing to click');
  await act(async () => { (el as HTMLElement).click(); });
  await flush();
}
const button = (text: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === text);

describe('finding an object for a book', () => {
  it('adds the object whose row is clicked, and closes the list', async () => {
    await render();
    await type(search(), 'helix');
    expect(search().getAttribute('aria-expanded')).toBe('true');
    await click(options()[0]);
    expect(listed()).toHaveLength(1);
    expect(listed()[0]).toContain('Helix Nebula');
    expect(search().value).toBe('');
    expect(options()).toHaveLength(0);
  });

  it('is worked with the arrow keys and Enter', async () => {
    await render();
    await type(search(), 'nebula');
    await key('ArrowDown');
    await key('ArrowDown');
    expect(options()[1].getAttribute('aria-selected')).toBe('true');
    await key('Enter');
    expect(listed()[0]).toContain('Elephant Trunk Nebula');
  });

  it('closes on Escape, then clears on a second Escape', async () => {
    await render();
    await type(search(), 'helix');
    await key('Escape');
    expect(options()).toHaveLength(0);
    expect(search().value).toBe('helix');
    await key('Escape');
    expect(search().value).toBe('');
  });

  it('says so when nothing matches', async () => {
    await render();
    await type(search(), 'zzzz');
    expect(document.body.textContent).toContain('No objects match');
  });
});

describe('adding several', () => {
  it('reports how many were added, and when there was nothing new', async () => {
    await render('?object=M33');
    await click(button('Add several'));
    await click(button('Everything imaged'));
    expect(listed()).toHaveLength(3);
    expect(document.body.textContent).toContain('Added 2 objects');
    await click(button('Add several'));
    await click(button('Everything imaged'));
    expect(document.body.textContent).toContain('Nothing new to add');
  });
});

describe('removing', () => {
  it('asks before clearing the list', async () => {
    await render('?object=M33&object=IC1396');
    await click(button('Remove all'));
    expect(listed()).toHaveLength(2);
    const dialog = document.querySelector('[role=dialog], [role=alertdialog]');
    await click([...dialog!.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Remove all'));
    expect(listed()).toHaveLength(0);
  });

  it('names the object on each row control', async () => {
    await render('?object=M33');
    expect(document.querySelector('[aria-label="Remove Triangulum Galaxy from the book"]')).not.toBeNull();
    expect(document.querySelector('[aria-label="Move Triangulum Galaxy later"]')).not.toBeNull();
    expect(document.querySelector('[aria-label="Use Triangulum Galaxy on the cover"]')).not.toBeNull();
  });
});

describe('leaving', () => {
  const back = () => [...document.querySelectorAll('a')].find(a => a.getAttribute('aria-label') === 'Books');

  it('goes straight back when nothing was changed', async () => {
    await render();
    await click(back());
    expect(document.body.textContent).toContain('somewhere else');
  });

  it('asks first when there are unsaved changes', async () => {
    await render();
    await type(document.querySelector<HTMLInputElement>('#book-subtitle')!, 'My winter');
    await click(back());
    expect(document.body.textContent).toContain('Leave without saving?');
    expect(document.body.textContent).not.toContain('somewhere else');
    await click(button('Leave'));
    expect(document.body.textContent).toContain('somewhere else');
  });
});

describe('printing', () => {
  it('says why a book with no objects cannot be printed', async () => {
    await render();
    expect(document.body.textContent).toContain('Add an object to print this book');
  });
});

describe('the cover', () => {
  const star = (name: string) => document.querySelector<HTMLButtonElement>(`[aria-label="Use ${name} on the cover"]`)!;
  const preview = () => document.querySelector('[role=img][aria-label="Cover preview"]')!;

  it('says it waits for an object while the book is empty', async () => {
    await render();
    expect(document.body.textContent).toContain('Add an object to choose a cover');
  });

  it('becomes the first object added, and keeps a later choice of no picture', async () => {
    await render();
    await type(search(), 'helix');
    await click(options()[0]);
    expect(star('Helix Nebula').getAttribute('aria-pressed')).toBe('true');
    expect(document.body.textContent).not.toContain('Add an object to choose a cover');
    await click(star('Helix Nebula'));
    expect(star('Helix Nebula').getAttribute('aria-pressed')).toBe('false');
    expect(document.body.textContent).toContain('No picture on the cover');
    await type(search(), 'trunk');
    await click(options()[0]);
    expect(star('Helix Nebula').getAttribute('aria-pressed')).toBe('false');
    expect(star('Elephant Trunk Nebula').getAttribute('aria-pressed')).toBe('false');
  });

  it('moves to the object whose star is pressed', async () => {
    await render('?object=NGC7293&object=M33');
    await click(star('Triangulum Galaxy'));
    expect(star('Triangulum Galaxy').getAttribute('aria-pressed')).toBe('true');
    expect(star('Helix Nebula').getAttribute('aria-pressed')).toBe('false');
  });

  it('shows the title and subtitle as they are typed', async () => {
    await render('?object=M33');
    await type(document.querySelector<HTMLInputElement>('#book-title')!, 'Winter skies');
    await type(document.querySelector<HTMLInputElement>('#book-subtitle')!, 'From the backyard');
    expect(preview().textContent).toContain('Winter skies');
    expect(preview().textContent).toContain('From the backyard');
  });
});

describe('the pages before and after the objects', () => {
  const row = (name: string) => [...document.querySelectorAll('[aria-labelledby="book-step-pages"] li')].find(li => li.querySelector('label')?.textContent?.trim() === name)!;

  it('can be left out, put back and moved', async () => {
    await render('?object=M33');
    const pages = () => [...document.querySelectorAll('[aria-labelledby="book-pages-heading"] ol button')].map(b => b.getAttribute('aria-label'));
    expect(pages()).toEqual(['Show Cover', 'Show Title page', 'Show Contents', 'Show M33', 'Show About this book']);
    await click(row('Contents').querySelector('input'));
    expect(pages()).toEqual(['Show Cover', 'Show Title page', 'Show M33', 'Show About this book']);
    await click(row('Index').querySelector('input'));
    expect(pages()).toContain('Show Index');
    await click(document.querySelector('[aria-label="Move Index earlier"]'));
    expect(pages().slice(-2)).toEqual(['Show Index', 'Show About this book']);
  });

  it('prints an introduction once something is written', async () => {
    await render('?object=M33');
    const field = document.querySelector<HTMLTextAreaElement>('#book-intro')!;
    expect(field.closest('div')!.textContent).toContain('Not printed while it is empty');
    await type(field, 'Hello');
    expect(document.querySelector('[aria-label="Show Introduction"]')).not.toBeNull();
  });
});

describe('one object’s own pages', () => {
  it('change that object only, and go back to the book', async () => {
    await render('?object=NGC7293&object=M33');
    await click(document.querySelector('[aria-label="Show M33"]'));
    await click(button('Change this page'));
    const chip = (name: string) => [...document.querySelectorAll('[data-page-editor] button[aria-pressed]')].find(b => b.textContent === name)!;
    expect(chip('Full page').getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('[aria-label="Layout: use book default"]')).toBeNull();
    await click(chip('Words only'));
    expect(chip('Words only').getAttribute('aria-pressed')).toBe('true');
    await type(document.querySelector<HTMLInputElement>('#object-name')!, 'The Triangulum');
    await click(button('Whole book'));
    expect(document.body.textContent).toContain('Set differently on their own page: The Triangulum.');
    expect([...document.querySelectorAll('[aria-labelledby="book-step-look"] button[aria-pressed=true]')].map(b => b.textContent)).toContain('Full page');
    await click([...document.querySelectorAll('button')].find(b => b.textContent?.startsWith('This page')));
    await click(document.querySelector('[aria-label="Layout: use book default"]'));
    expect(chip('Full page').getAttribute('aria-pressed')).toBe('true');
    await click(button('Put this object back to the book default'));
    expect(document.querySelector<HTMLInputElement>('#object-name')!.value).toBe('');
  });

  it('take pictures by hand, in the order chosen, with a caption and a crop', async () => {
    shelf.pictures = { M33: [stack('one', '2026-10-01'), stack('two', '2026-10-02')] };
    await render('?object=M33');
    await click(document.querySelector('[aria-label="Show M33"]'));
    await click(button('Change this page'));
    const printed = () => document.querySelectorAll('[data-printed-picture]').length;
    expect(printed()).toBe(1);
    await click(document.querySelector('[data-page-editor] [aria-label^="Add "]'));
    expect(printed()).toBe(2);
    // Chosen by hand: how many is no longer a question.
    expect(document.querySelector('#object-pictures')).toBeNull();
    await click(document.querySelector('[data-page-editor] [aria-label^="Crop "]'));
    await click(button('Turn'));
    expect(document.querySelector<HTMLImageElement>('[data-picture-framer] img')!.style.transform).toContain('rotate(90deg)');
    await click(document.querySelector('[aria-label="Pictures: use book default"]'));
    expect(printed()).toBe(1);
    expect(document.querySelector('#object-pictures')).not.toBeNull();
  });
});

describe('the style', () => {
  it('starts a new book as a photo book, and sets the choices and the paper with it', async () => {
    await render('?object=M33');
    const style = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('[aria-label="Style"] button')].find(b => b.textContent!.startsWith(name))!;
    expect(style('Photo book').getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector<HTMLSelectElement>('#book-tone')!.value).toBe('dark');
    await type(document.querySelector<HTMLInputElement>('#book-author')!, 'A. Stargazer');
    await click(style('Observing record'));
    expect(document.querySelector<HTMLSelectElement>('#book-tone')!.value).toBe('light');
    expect([...document.querySelectorAll('[aria-labelledby="book-step-look"] button[aria-pressed=true]')].map(b => b.textContent)).toEqual(expect.arrayContaining(['Picture with details', 'Full list']));
    expect(document.querySelector<HTMLInputElement>('#book-author')!.value).toBe('A. Stargazer');
  });
});

describe('the page strip', () => {
  const strip = () => document.querySelector('[aria-labelledby="book-pages-heading"]')!;
  const pages = () => [...strip().querySelectorAll('ol button')].map(b => b.getAttribute('aria-label'));
  const page = (name: string) => document.querySelector<HTMLButtonElement>(`[aria-label="Show ${name}"]`)!;

  it('lists the parts in the order they print, and follows the introduction', async () => {
    await render('?object=NGC7293&object=M33');
    expect(pages()).toEqual(['Show Cover', 'Show Title page', 'Show Contents', 'Show NGC7293', 'Show M33', 'Show About this book']);
    await type(document.querySelector<HTMLTextAreaElement>('#book-intro')!, 'Hello');
    expect(pages()).toContain('Show Introduction');
  });

  it('is not shown while the book is empty', async () => {
    await render();
    expect(document.querySelector('[aria-labelledby="book-pages-heading"]')).toBeNull();
  });

  it('swaps the large page for the one pressed, and back to the cover', async () => {
    await render('?object=NGC7293&object=M33');
    expect(document.querySelector('[role=img][aria-label="Cover preview"]')).not.toBeNull();
    await click(page('Contents'));
    expect(document.querySelector('[role=img][aria-label="Cover preview"]')).toBeNull();
    expect(document.querySelector('[role=img][aria-label="Contents"]')!.textContent).toContain('Triangulum Galaxy');
    expect(page('Contents').getAttribute('aria-pressed')).toBe('true');
    await click(page('Cover'));
    expect(document.querySelector('[role=img][aria-label="Cover preview"]')).not.toBeNull();
  });

  it('steps with the arrows, and says where it is', async () => {
    await render('?object=NGC7293&object=M33');
    const next = () => strip().querySelector<HTMLButtonElement>('[aria-label="Next page"]')!;
    const previous = () => strip().querySelector<HTMLButtonElement>('[aria-label="Previous page"]')!;
    expect(previous().disabled).toBe(true);
    await click(next());
    expect(strip().querySelector('[role=status]')!.textContent).toContain('Title page');
    expect(strip().querySelector('[role=status]')!.textContent).toContain('2 of 6');
    await click(page('M33'));
    expect(next().disabled).toBe(false);
    await click(page('About this book'));
    expect(next().disabled).toBe(true);
  });

  it('falls back to the cover when the page shown is removed', async () => {
    await render('?object=NGC7293&object=M33');
    await click(page('NGC7293'));
    expect(document.querySelector('[role=img][aria-label="Cover preview"]')).toBeNull();
    await click(document.querySelector('[aria-label="Remove Helix Nebula from the book"]'));
    expect(document.querySelector('[role=img][aria-label="Cover preview"]')).not.toBeNull();
  });

  it('opens the pages in a dialog, steps with the arrow keys, and closes', async () => {
    await render('?object=NGC7293&object=M33');
    await click(document.querySelector('[aria-label="Enlarge the pages"]'));
    const dialog = () => document.querySelector('[role=dialog]');
    expect(dialog()).not.toBeNull();
    expect(dialog()!.querySelector('[role=img][aria-label="Cover preview"]')).not.toBeNull();
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
    expect(dialog()!.querySelector('[role=img][aria-label="Cover preview"]')).toBeNull();
    expect(dialog()!.querySelector('[role=status]')!.textContent).toContain('Title page');
    await click(dialog()!.querySelector('[aria-label="Close"]'));
    expect(dialog()).toBeNull();
    // The page shown stays the one stepped to.
    expect(document.querySelector('[role=img][aria-label="Title page"]')).not.toBeNull();
  });

  it('has nothing to enlarge while the book is empty', async () => {
    await render();
    expect(document.querySelector('[aria-label="Enlarge the pages"]')).toBeNull();
  });
});

describe('pictures side by side', () => {
  it('is a choice only where the pictures print with the details, and there is more than one', async () => {
    const choose = async (el: HTMLSelectElement, value: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(el, value);
        el.dispatchEvent(new Event('change', { bubbles: true }));
      });
    };
    await render('?object=M33');
    await choose(document.querySelector<HTMLSelectElement>('#book-pictures')!, '4');
    expect(document.querySelector('#book-arrange')).toBeNull();
    await click(button('Picture with details'));
    expect(document.querySelector('#book-arrange')).not.toBeNull();
    await choose(document.querySelector<HTMLSelectElement>('#book-pictures')!, '1');
    expect(document.querySelector('#book-arrange')).toBeNull();
  });
});

describe('picture resolution', () => {
  const soft = () => [...document.querySelectorAll('[data-soft-picture]')].map(el => el.closest('li')!.textContent);

  it('marks a tile whose picture prints soft on the paper chosen, and only that one', async () => {
    shelf.pictures = { NGC7293: [stack('NGC7293')], M33: [stack('M33')] };
    // Filling an A4 page: a 1600 x 2560 picture prints at about 194 dpi, 640 x 480 at about 41.
    shelf.sizes = { 'NGC7293/stack.jpg': { width: 1600, height: 2560 }, 'M33/stack.jpg': { width: 640, height: 480 } };
    await render('?object=NGC7293&object=M33');
    await flush();
    expect(soft()).toHaveLength(1);
    expect(soft()[0]).toContain('Triangulum Galaxy');
    expect(document.querySelector('[data-soft-picture]')!.textContent).toBe('Low resolution');
  });

  it('warns under the cover when its picture would look soft there', async () => {
    shelf.pictures = { M33: [stack('M33')] };
    shelf.sizes = { 'M33/stack.jpg': { width: 1080, height: 1920 } };
    await render('?object=M33');
    await flush();
    // Cropped to fill A4's width (210 mm), 1080 px prints at about 131 dpi.
    expect(document.querySelector('[data-soft-cover]')?.textContent).toContain('about 131 dpi');
  });

  it('says nothing while a size is unknown', async () => {
    shelf.pictures = { M33: [stack('M33')] };
    await render('?object=M33');
    await flush();
    expect(document.querySelector('[data-soft-picture]')).toBeNull();
    expect(document.querySelector('[data-soft-cover]')).toBeNull();
  });
});
