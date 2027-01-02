// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { PublishedLinks } from '../../src/components/share/PublishedLinks';
import { firstPublishedAt, publishedSites } from '../../src/components/share/publishedSites';
import { MediaTile } from '../../src/components/objectMedia/MediaTile';
import type { MediaItem } from '../../src/lib/api/library';
import type { ProcessedImagePublication } from '../../src/types';

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await i18n.changeLanguage('en');
});
afterEach(() => { document.body.innerHTML = ''; });

const AB = 'https://app.astrobin.com/i/abc123';
const RD = 'https://www.reddit.com/r/astrophotography/comments/1abc2d/m16/';
const both: ProcessedImagePublication = { astrobinUrl: AB, astrobinAt: '2027-01-01T08:49:28.499Z', redditUrl: RD, redditAt: '2027-01-01T08:50:00.243Z' };

function render(node: React.ReactNode) {
  const host = document.body.appendChild(document.createElement('div'));
  act(() => { createRoot(host).render(<ThemeProvider>{node}</ThemeProvider>); });
  return host;
}

describe('publishedSites', () => {
  it('lists AstroBin then Reddit, only those with an address', () => {
    expect(publishedSites(null)).toEqual([]);
    expect(publishedSites(undefined)).toEqual([]);
    expect(publishedSites({ astrobinUrl: null, astrobinAt: null, redditUrl: null, redditAt: null })).toEqual([]);
    expect(publishedSites({ ...both, astrobinUrl: null }).map(s => s.site)).toEqual(['reddit']);
    expect(publishedSites(both).map(s => [s.site, s.url])).toEqual([['astrobin', AB], ['reddit', RD]]);
  });

  it('gives the first day the picture was published, whichever site came first', () => {
    expect(firstPublishedAt(null)).toBeNull();
    expect(firstPublishedAt({ ...both, astrobinAt: null, redditAt: null })).toBeNull();
    expect(firstPublishedAt(both)).toBe('2027-01-01T08:49:28.499Z');
    expect(firstPublishedAt({ ...both, redditAt: '2026-12-30T08:00:00.000Z' })).toBe('2026-12-30T08:00:00.000Z');
    expect(firstPublishedAt({ ...both, astrobinUrl: null })).toBe('2027-01-01T08:50:00.243Z');
  });
});

describe('PublishedLinks', () => {
  it('shows nothing for a picture not published', () => {
    expect(render(<PublishedLinks publication={null} />).innerHTML).toBe('');
  });

  it('opens each address in a new tab, named with its site and day', () => {
    const links = [...render(<PublishedLinks publication={both} />).querySelectorAll('a')];
    expect(links.map(a => a.getAttribute('href'))).toEqual([AB, RD]);
    for (const a of links) {
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toContain('noopener');
    }
    expect(links[0].getAttribute('aria-label')).toBe('View on AstroBin · published Jan 1, 2027');
    expect(links[1].getAttribute('aria-label')).toBe('View on Reddit · published Jan 1, 2027');
  });

  it('on a tile, a click on an icon does not open the viewer', () => {
    const onOpen = vi.fn();
    const item = {
      id: 'p', kind: 'processed', objectId: 'NGC6888', recordId: 'proc_1', name: 'crescent.jpg', date: '2026-09-22',
      telescope: null, exposure: null, filter: null, size: 1, format: 'JPEG', isImage: true, isFits: false,
      previewable: true, thumbUrl: '/t.jpg', previewUrl: '/p.jpg', downloadUrl: '/d.jpg', isFavorite: false,
      processed: { publication: both },
    } as unknown as MediaItem;
    const host = render(<MediaTile item={item} size={240} onOpen={onOpen} onToggleFavorite={vi.fn()} />);
    const reddit = host.querySelector(`a[href="${RD}"]`) as HTMLAnchorElement;
    expect(reddit).not.toBeNull();
    reddit.addEventListener('click', e => e.preventDefault());
    act(() => { reddit.click(); });
    expect(onOpen).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Published Jan 1, 2027');
  });

  it('dates a tile by its first publication, and by its night while it is not published', () => {
    const base = {
      id: 'p', kind: 'processed', objectId: 'NGC6888', recordId: 'proc_1', name: 'crescent.jpg', date: '2026-09-22',
      telescope: null, exposure: null, filter: null, size: 1, format: 'JPEG', isImage: true, isFits: false,
      previewable: true, thumbUrl: '/t.jpg', previewUrl: '/p.jpg', downloadUrl: '/d.jpg', isFavorite: false,
    };
    const published = render(<MediaTile item={{ ...base, processed: { publication: both } } as unknown as MediaItem} size={240} onOpen={vi.fn()} onToggleFavorite={vi.fn()} />);
    expect(published.textContent).toContain('Published Jan 1, 2027');
    const notYet = render(<MediaTile item={{ ...base, processed: { publication: null } } as unknown as MediaItem} size={240} onOpen={vi.fn()} onToggleFavorite={vi.fn()} />);
    expect(notYet.textContent).toContain('Sep 22, 2026');
    expect(notYet.textContent).not.toContain('Published');
  });
});
