// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { MediaTile } from '../../src/components/objectMedia/MediaTile';
import type { MediaItem } from '../../src/lib/api/library';

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await i18n.changeLanguage('en');
});
afterEach(() => { document.body.innerHTML = ''; });

const item = {
  id: 'a', kind: 'telescope', objectId: 'M45', name: 'Stacked_333.jpg', date: '2026-10-23', telescope: null,
  exposure: '30.0s', filter: 'IRCUT', size: 4_000_000, format: 'JPEG', isImage: true, isFits: false,
  previewable: true, thumbUrl: '/t.jpg', downloadUrl: '/d.jpg', isFavorite: false,
} as unknown as MediaItem;

function text(size: number) {
  const host = document.body.appendChild(document.createElement('div'));
  act(() => {
    createRoot(host).render(
      <ThemeProvider><MediaTile item={item} size={size} onOpen={vi.fn()} onToggleFavorite={vi.fn()} /></ThemeProvider>,
    );
  });
  return host;
}

describe('picture tile hover', () => {
  it('shows only the buttons on a small tile', () => {
    const host = text(100);
    expect(host.textContent).toBe('');
    expect(host.querySelectorAll('button').length).toBe(2);
  });

  it('shows the night and filter, and no exposure, size or format, on a larger tile', () => {
    const shown = text(170).textContent ?? '';
    expect(shown).toContain('Oct 23, 2026 · IRCUT');
    expect(shown).not.toMatch(/30\.0s|MB|JPG/);
  });
});

describe('picture caption', () => {
  it('gives the night and how much light went into the picture', () => {
    const host = document.body.appendChild(document.createElement('div'));
    act(() => {
      createRoot(host).render(<ThemeProvider><MediaTile item={{ ...item, frameCount: 135 }} size={200} onOpen={vi.fn()} onToggleFavorite={vi.fn()} /></ThemeProvider>);
    });
    expect([...host.querySelectorAll('span > span')].map(s => s.textContent)).toEqual(expect.arrayContaining(['Oct 23, 2026', '1h 7m']));
  });
});

describe('Process on a tile', () => {
  const link = (over: Partial<MediaItem>, admin = true) => {
    const host = document.body.appendChild(document.createElement('div'));
    const tile = { ...item, isFits: true, isImage: false, name: 'Stacked M45.fit', path: 'M 45/Stacked M45.fit', ...over } as MediaItem;
    act(() => {
      createRoot(host).render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { enabled: false } } })}><MemoryRouter><ThemeProvider><MediaTile item={tile} size={240} onOpen={vi.fn()} onToggleFavorite={vi.fn()} onMarkProcessed={admin ? vi.fn() : undefined} /></ThemeProvider></MemoryRouter></QueryClientProvider>,
      );
    });
    return host.querySelector('a[aria-label="Process"]')?.getAttribute('href');
  };

  it('opens a telescope stack by its path and a processed picture by its id', () => {
    expect(link({})).toBe('/edit/file?path=M%2045%2FStacked%20M45.fit');
    expect(link({ kind: 'processed', recordId: 'p1' })).toBe('/edit/p1');
  });

  it('is not there for a JPEG or for someone who is not an administrator', () => {
    expect(link({ isFits: false, name: 'a.jpg' })).toBeUndefined();
    expect(link({}, false)).toBeUndefined();
  });
});
