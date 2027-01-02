// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { MediaItem } from '../../src/lib/api/library';

vi.mock('../../src/hooks/useTheme', () => ({ useTheme: () => ({ isDark: true, isNight: false }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }), initReactI18next: { type: '3rdParty', init: () => {} } }));
vi.mock('../../src/components/FitsThumbnail', () => ({ FitsThumbnail: () => null }));

import { MediaTile } from '../../src/components/objectMedia/MediaTile';
import { FeaturedProcessed } from '../../src/components/objectMedia/FeaturedProcessed';

const THUMB = '/api/library/file/thumbnail?path=a.jpg';
const PREVIEW = '/api/library/file/thumbnail?w=2048&h=2048&path=a.jpg';

function item(id: string): MediaItem {
  return {
    id, kind: 'processed', objectId: 'M31', name: `${id}.jpg`, date: '2026-09-24', size: 1, capturedAt: 0,
    isFavorite: false, previewable: true, isImage: true, isFits: false, format: 'JPEG',
    thumbUrl: THUMB, previewUrl: PREVIEW, downloadUrl: '/api/library/file?path=a.jpg',
  } as unknown as MediaItem;
}
const noop = () => {};

describe('featured processed pictures', () => {
  it('draw the 2048 px preview, not the 400 px grid thumbnail', () => {
    const html = renderToStaticMarkup(createElement(FeaturedProcessed, {
      items: [item('a'), item('b'), item('c')], total: 3, onOpen: noop, onToggleFavorite: noop, onShowAll: noop,
    }));
    expect(html.match(/w=2048/g)?.length).toBe(3);
    expect(html).not.toContain(`src="${THUMB}"`);
  });

  it('a grid tile keeps the thumbnail', () => {
    const html = renderToStaticMarkup(createElement(MediaTile, { item: item('a'), size: 170, onOpen: noop, onToggleFavorite: noop }));
    expect(html).toContain('thumbnail?path=a.jpg');
    expect(html).not.toContain('w=2048');
  });

  it('caps the multi-picture showcase width instead of filling a 4K column', () => {
    for (const items of [[item('a'), item('b')], [item('a'), item('b'), item('c')]]) {
      const html = renderToStaticMarkup(createElement(FeaturedProcessed, {
        items, total: items.length, onOpen: noop, onToggleFavorite: noop, onShowAll: noop,
      }));
      expect(html).toContain('max-w-[64rem]');
    }
  });
});
