// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import i18n from '../../src/i18n';
import { MemoryRouter } from 'react-router-dom';
import { AlbumEditor } from '../../src/components/share/AlbumEditor';
import type { Album, ShareLinkView } from '../../src/lib/api/shares';
import type { AlbumShare } from '../../src/components/share/shareState';

vi.mock('../../src/hooks/useTheme', () => ({ useTheme: () => ({ isDark: true }) }));

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

const album: Album = {
  id: 'a1',
  title: 'Winter',
  description: 'Two nights',
  coverImageId: 'p1',
  createdAt: 1,
  updatedAt: 1,
  imageIds: ['p1', 'p2'],
  images: [
    { id: 'p1', objectId: 'M42', title: 'Orion', url: '/u1', thumbUrl: '/t1', previewUrl: '/v1', uploadedAt: '2026-12-01', date: '2026-12-01', path: 'M42/processed/a.jpg', objectName: 'Orion Nebula' },
    { id: 'p2', objectId: 'NGC2237', title: 'Rosette', url: '/u2', thumbUrl: '/t2', previewUrl: '/v2', uploadedAt: '2026-12-02', date: '2026-12-02', path: 'NGC2237/processed/b.jpg', objectName: 'Rosette Nebula' },
  ],
};

function share(state: AlbumShare['state']): AlbumShare {
  const link: ShareLinkView = { id: 's1', albumId: 'a1', url: 'https://photos.example.com/s/abc', createdBy: null, createdAt: 1, publishedAt: 1, expiresAt: Date.now() + 86_400_000, deletedAt: null, views: 0, countViews: false, fullSize: false, lang: 'en', pageMissing: state === 'broken' };
  return { state, link, stale: state === 'live' ? [] : [link] };
}

function render(element: ReactElement): string {
  const client = new QueryClient();
  return renderToStaticMarkup(<MemoryRouter><QueryClientProvider client={client}>{element}</QueryClientProvider></MemoryRouter>);
}

describe('album editor', () => {
  it('shows the title, the ordered pictures and the controls', () => {
    const html = render(<AlbumEditor album={album} />);
    expect(html).toContain('Winter');
    expect(html).toContain('Orion');
    expect(html).toContain('Rosette');
    expect(html).toContain('Dec 1, 2026');
    expect(html.indexOf('Orion')).toBeLessThan(html.indexOf('Rosette'));
    expect(html).toContain('aria-label="Use Orion as the cover"');
    expect(html).toContain('Open Orion');
    expect(html).toContain('Use Rosette as the cover');
    expect(html).toContain('Remove Orion');
    for (const action of ['Add pictures', 'Slideshow', 'aria-haspopup="menu"', ' Share ', ' Edit</button>']) expect(html).toContain(action);
    expect(html).not.toContain('Delete album');
    expect(html).not.toMatch(/sharing\.[A-Za-z]+/);
  });

  it('says when a live shared page is behind the album, with the publish action', () => {
    const html = render(<AlbumEditor album={album} share={share('changed')} onPublish={() => {}} />);
    expect(html).toContain('Changes not published');
    expect(html).toContain('People with the link still see the older version.');
    expect(html).toContain('Publish changes');
  });

  it('says on the album itself that it is public', () => {
    const html = render(<AlbumEditor album={album} share={share('live')} onShare={() => {}} />);
    expect(html).toContain('Shared until');
    expect(html).toContain('Copy link');
    expect(html).toContain('href="https://photos.example.com/s/abc"');
  });

  it('says when the link is broken, and offers to republish it', () => {
    const html = render(<AlbumEditor album={album} share={share('broken')} onPublish={() => {}} />);
    expect(html).toContain('Link is broken');
    expect(html).toContain('Republish');
    expect(html).not.toContain('Copy link');
    expect(html).not.toContain('View page');
  });

  it('shows how many pictures the album has room for', () => {
    expect(render(<AlbumEditor album={album} />)).toContain('2 of 100 pictures');
  });

  it('marks where the shared page stops', () => {
    const big = (n: number): Album => {
      const images = Array.from({ length: n }, (_, i) => ({ ...album.images![0], id: `p${i}`, title: `Picture ${i}` }));
      return { ...album, imageIds: images.map(i => i.id), images, coverImageId: 'p0' };
    };
    const line = 'Pictures below are not on the shared page';
    const html = render(<AlbumEditor album={big(20)} share={share('live')} onShare={() => {}} />);
    expect(html).toContain(line);
    expect(html.indexOf(line)).toBeGreaterThan(html.indexOf('>Picture 14<'));
    expect(html.indexOf(line)).toBeLessThan(html.indexOf('>Picture 15<'));
    expect(render(<AlbumEditor album={big(15)} share={share('live')} onShare={() => {}} />)).not.toContain(line);
    // With sharing off there is no page to be left off.
    expect(render(<AlbumEditor album={big(20)} />)).not.toContain(line);
  });

  it('tells pictures of one object apart by date', () => {
    const same: Album = { ...album, images: album.images!.map(image => ({ ...image, title: '', kind: 'stacked', objectId: 'M42', objectName: 'Orion Nebula' })) };
    const html = render(<AlbumEditor album={same} />);
    expect(html).toContain('>Dec 1, 2026</p>');
    expect(html).toContain('>Dec 2, 2026</p>');
    expect(html).toContain('>Telescope stack</p>');
  });
});
