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
vi.mock('../../src/hooks/useStoryPictures', () => ({ useStoryPictures: () => ({ pictures: [] }) }));
vi.mock('../../src/lib/api/library', async original => ({
  ...(await original<object>()),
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
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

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
const listed = () => [...document.querySelectorAll('ol li')].map(li => li.textContent);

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
    expect(document.querySelector('[aria-label="Move Triangulum Galaxy up"]')).not.toBeNull();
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
    await type(document.querySelector<HTMLTextAreaElement>('#book-intro')!, 'My winter');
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
