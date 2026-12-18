// @vitest-environment jsdom
/**
 * "Make a book" on a catalog board (components/catalogs/CatalogBoardHeader.tsx): it opens a new book holding the objects
 * imaged in that catalog, and is not offered while none is.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import i18n from '../../src/i18n';
import { CatalogBoardHeader } from '../../src/components/catalogs/CatalogBoardHeader';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(async () => {
  await i18n.changeLanguage('en');
  await i18n.loadNamespaces('catalogs');
});

async function render(bookHref: string | null) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <MemoryRouter>
        <CatalogBoardHeader label="Messier" total={110} imagedCount={2} isDark catalogId="messier" onPlan={null} bookHref={bookHref} />
      </MemoryRouter>,
    );
  });
  return { host, done: () => act(() => root.unmount()) };
}

describe('Make a book on a catalog board', () => {
  it('links to a new book with the imaged objects', async () => {
    const { host, done } = await render('/library/books/new?title=Messier&order=catalog&object=M31&object=M42');
    const link = host.querySelector('a[aria-label^="Start a book"]') as HTMLAnchorElement;
    expect(link.textContent).toBe('Make a book');
    expect(link.getAttribute('href')).toBe('/library/books/new?title=Messier&order=catalog&object=M31&object=M42');
    done();
  });

  it('is not offered when nothing in the catalog is imaged', async () => {
    const { host, done } = await render(null);
    expect(host.querySelector('a[aria-label^="Start a book"]')).toBeNull();
    done();
  });
});
