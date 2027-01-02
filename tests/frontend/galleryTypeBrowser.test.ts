import { describe, it, expect } from 'vitest';
import { buildGalleryTypeGroups } from '../../src/components/gallery/typeBrowser';
import type { LibraryImage, LibraryObjectFilter } from '../../src/lib/api/library';

const GROUPS: LibraryObjectFilter[] = [
  { id: 'all', label: 'All', matchTypes: [] },
  { id: 'favorites', label: 'Favorites', matchTypes: [] },
  { id: 'solar-system', label: 'Solar System', matchTypes: ['Planet', 'Natural Satellite', 'Sun'], matchMode: 'exact' },
  { id: 'galaxy', label: 'Galaxy', matchTypes: ['Galaxy'] },
  { id: 'nebula', label: 'Nebula', matchTypes: ['Emission Nebula', 'Planetary Nebula'] },
  { id: 'cluster', label: 'Cluster', matchTypes: ['Globular Cluster'] },
  { id: 'unknown', label: 'Unknown', matchTypes: ['Unknown'], matchMode: 'exact' },
];

function image(path: string, objectType: string | null, extra: Partial<LibraryImage> = {}): LibraryImage {
  return {
    path,
    name: path,
    objectId: path,
    objectName: path,
    objectType,
    date: '2026-01-01',
    downloadUrl: `/api/library/file?path=${path}`,
    thumbUrl: `/api/library/file/thumbnail?path=${path}`,
    previewUrl: `/api/library/file/thumbnail?w=2048&path=${path}`,
    isFavorite: false,
    isProcessed: false,
    ...extra,
  } as LibraryImage;
}

describe('buildGalleryTypeGroups', () => {
  it('groups pictures by the curated object type and drops groups with none', () => {
    const groups = buildGalleryTypeGroups([
      image('m42', 'Emission Nebula'),
      image('m31', 'Galaxy'),
      image('ngc7000', 'Emission Nebula'),
    ], GROUPS);

    expect(groups.map(g => [g.id, g.label, g.count])).toEqual([
      ['nebula', 'Nebula', 2],
      ['galaxy', 'Galaxy', 1],
    ]);
  });

  it('puts Unknown last, and other groups by count then name', () => {
    const groups = buildGalleryTypeGroups([
      image('x', 'Unknown'),
      image('c', 'Globular Cluster'),
      image('g', 'Galaxy'),
      image('n', 'Emission Nebula'),
    ], GROUPS);
    expect(groups.map(g => g.id)).toEqual(['cluster', 'galaxy', 'nebula', 'unknown']);
  });

  it('chooses a processed picture for the cover before a favorite before the first listed', () => {
    const first = image('first', 'Galaxy', { isFavorite: true });
    const processed = image('processed', 'Galaxy', { isProcessed: true });
    const [galaxy] = buildGalleryTypeGroups([first, processed], GROUPS);
    expect(galaxy.cover.path).toBe('processed');

    const [favoriteCover] = buildGalleryTypeGroups([image('a', 'Galaxy'), image('b', 'Galaxy', { isFavorite: true })], GROUPS);
    expect(favoriteCover.cover.path).toBe('b');

    const [newestCover] = buildGalleryTypeGroups([image('a', 'Galaxy'), image('b', 'Galaxy')], GROUPS);
    expect(newestCover.cover.path).toBe('a');
  });

  it('uses the Moon for the Solar System cover even when a planet picture is processed', () => {
    const jupiter = image('jupiter', 'Planet', { objectId: 'Jupiter', objectName: 'Jupiter', isProcessed: true } as Partial<LibraryImage>);
    const moon = image('moon', 'Natural Satellite', { objectId: 'Moon', objectName: 'The Moon' } as Partial<LibraryImage>);
    const [solar] = buildGalleryTypeGroups([jupiter, moon], GROUPS);
    expect(solar.id).toBe('solar-system');
    expect(solar.cover.path).toBe('moon');
  });

  it('counts a missing type under Unknown', () => {
    const groups = buildGalleryTypeGroups([image('untyped', null)], GROUPS);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ id: 'unknown', count: 1 });
  });
});
