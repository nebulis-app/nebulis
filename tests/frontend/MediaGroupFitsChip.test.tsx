// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import type { MediaGroup, MediaItem } from '../../src/lib/api/library';

vi.mock('../../src/components/objectMedia/MediaTile', () => ({
  MediaTile: ({ item }: { item: MediaItem }) => <div data-testid={`tile-${item.id}`} />,
  ProjectCard: () => null,
}));

import { MediaGroupSection } from '../../src/components/objectMedia/MediaGroup';

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  await i18n.changeLanguage('en');
});
afterEach(() => { document.body.innerHTML = ''; });

const item = (id: string, isFits: boolean) => ({ id, kind: 'telescope', isFits, isImage: !isFits, objectId: 'M45' }) as unknown as MediaItem;
const group = { key: '2026-10-21', date: '2026-10-21', label: '', subCount: 0, frames: 0, telescope: null } as unknown as MediaGroup;
const items = [item('jpg', false), item('fit1', true), item('fit2', true)];

function show(groupBy: 'night' | 'none') {
  const onOpen = vi.fn();
  const host = document.body.appendChild(document.createElement('div'));
  act(() => {
    createRoot(host).render(
      <ThemeProvider>
        <MediaGroupSection group={group} items={items} groupBy={groupBy} tab="all" size={160} showHeader
          onOpen={onOpen} onToggleFavorite={vi.fn()} onShowAllSubs={vi.fn()} fitsHidden={false} onToggleFits={vi.fn()} />
      </ThemeProvider>,
    );
  });
  const chip = host.querySelector<HTMLButtonElement>('button[aria-label="Open 2 FITS files"]');
  return { host, chip, onOpen };
}

describe('FITS files on a night row', () => {
  it('is a chip that opens the first file, with no FITS tiles on the page', () => {
    const { host, chip, onOpen } = show('night');
    expect(host.querySelector('[data-testid="tile-fit1"]')).toBeNull();
    expect(host.textContent).not.toContain('FITS files');
    expect(chip?.textContent).toBe('FITS · 2');
    act(() => chip?.click());
    expect(onOpen).toHaveBeenCalledWith(items[1]);
  });

  it('keeps the block of tiles under other groupings', () => {
    const { host, chip } = show('none');
    expect(host.querySelector('[data-testid="tile-fit1"]')).not.toBeNull();
    expect(chip).toBeNull();
  });
});

describe('file count on a group heading', () => {
  it('says how many files are listed, ahead of the frame figures', () => {
    const host = document.body.appendChild(document.createElement('div'));
    act(() => {
      createRoot(host).render(
        <ThemeProvider>
          <MediaGroupSection group={{ ...group, frames: 4319 }} items={items} groupBy="telescope" tab="all" size={160} showHeader
            fileCount={3} onOpen={vi.fn()} onToggleFavorite={vi.fn()} onShowAllSubs={vi.fn()} fitsHidden={false} onToggleFits={vi.fn()} />
        </ThemeProvider>,
      );
    });
    expect(host.querySelector('header p')?.textContent).toBe('3 files4319 frames');
  });
});
