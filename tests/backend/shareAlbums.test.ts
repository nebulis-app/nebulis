import { beforeEach, describe, expect, it } from 'vitest';
import db from '../../server/lib/db';
import {
  ShareError,
  addImageToAlbum,
  createAlbum,
  createShareLink,
  deleteAlbum,
  deleteShareLink,
  getAlbum,
  getShareLink,
  listAlbums,
  listShareLinks,
  removeImageFromAlbum,
  setAlbumImages,
  updateAlbum,
  getShareSettings,
  setShareSettings,
} from '../../server/lib/share/store';

beforeEach(() => {
  db.prepare('DELETE FROM shareLinks').run();
  db.prepare('DELETE FROM albumImages').run();
  db.prepare('DELETE FROM albums').run();
});

function expectCode(fn: () => unknown, code: ShareError['code']): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ShareError);
    expect((error as ShareError).code).toBe(code);
    return;
  }
  throw new Error(`expected a ShareError with code ${code}`);
}

describe('albums', () => {
  it('creates a trimmed album and lists it with its picture count', () => {
    const album = createAlbum({ title: '  Spring  ', description: 'x'.repeat(700) });
    expect(album.title).toBe('Spring');
    expect(album.description).toHaveLength(600);
    expect(album.imageIds).toEqual([]);
    expect(album.coverImageId).toBeNull();

    const listed = listAlbums();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: album.id, title: 'Spring', imageCount: 0 });
    expect(getAlbum(album.id)).toEqual(album);
  });

  it('keeps pictures once, in order, and defaults the cover to the first', () => {
    const album = createAlbum({ imageIds: ['a', 'b', 'a', 'c'] });
    expect(album.imageIds).toEqual(['a', 'b', 'c']);
    expect(album.coverImageId).toBe('a');
  });

  it('refuses a cover that is not in the album', () => {
    expectCode(() => createAlbum({ imageIds: ['a'], coverImageId: 'b' }), 'COVER_NOT_IN_ALBUM');
  });

  it('refuses more than the picture cap', () => {
    const ids = Array.from({ length: 101 }, (_, i) => `p${i}`);
    expectCode(() => createAlbum({ imageIds: ids }), 'INVALID');
  });

  it('reorders pictures and keeps the cover when it is still present', () => {
    const album = createAlbum({ title: 'Nebulae', imageIds: ['a', 'b', 'c'], coverImageId: 'b' });
    const next = setAlbumImages(album.id, ['c', 'b', 'a']);
    expect(next.imageIds).toEqual(['c', 'b', 'a']);
    expect(next.coverImageId).toBe('b');
  });

  it('moves the cover to the first picture when the cover is removed', () => {
    const album = createAlbum({ imageIds: ['a', 'b', 'c'], coverImageId: 'b' });
    const next = updateAlbum(album.id, { imageIds: ['a', 'c'] });
    expect(next.coverImageId).toBe('a');
  });

  it('appends a picture once, at the end', () => {
    const album = createAlbum({ imageIds: ['a'] });
    expect(addImageToAlbum(album.id, 'b').imageIds).toEqual(['a', 'b']);
    expect(addImageToAlbum(album.id, 'b').imageIds).toEqual(['a', 'b']);
  });

  it('removes a picture and keeps the remaining positions dense', () => {
    const album = createAlbum({ imageIds: ['a', 'b', 'c'], coverImageId: 'b' });
    const next = removeImageFromAlbum(album.id, 'b');
    expect(next.imageIds).toEqual(['a', 'c']);
    expect(next.coverImageId).toBe('a');
    const positions = db.prepare<[string], { processedImageId: string; position: number }>(
      'SELECT processedImageId, position FROM albumImages WHERE albumId = ? ORDER BY position',
    ).all(album.id);
    expect(positions).toEqual([{ processedImageId: 'a', position: 0 }, { processedImageId: 'c', position: 1 }]);
  });

  it('deletes the album, its pictures and its links', () => {
    const album = createAlbum({ imageIds: ['a'] });
    createShareLink({
      albumId: album.id,
      token: 'sealed-token',
      expiresAt: Date.now() + 86_400_000,
    });
    expect(deleteAlbum(album.id)).toBe(true);
    expect(getAlbum(album.id)).toBeNull();
    expect(listShareLinks()).toEqual([]);
    expect(deleteAlbum(album.id)).toBe(false);
  });
});

describe('share links', () => {
  it('creates, reads, lists and deletes a link', () => {
    const album = createAlbum({ imageIds: ['a'] });
    const link = createShareLink({
      albumId: album.id,
      token: 'sealed-token',
      expiresAt: Date.now() + 86_400_000,
      countViews: true,
      fullSize: false,
    });
    expect(link).toMatchObject({ albumId: album.id, countViews: true, fullSize: false, views: 0 });
    expect(getShareLink(link.id)).toEqual(link);
    expect(listShareLinks()).toEqual([link]);
    expect(deleteShareLink(link.id)).toBe(true);
    expect(getShareLink(link.id)).toBeNull();
  });

  it('refuses a link for an album that does not exist', () => {
    expectCode(() => createShareLink({
      albumId: 'missing',
      token: 't',
      expiresAt: Date.now(),
    }), 'NOT_FOUND');
  });
});

describe('sharing settings', () => {
  it('starts off with no public address and keeps a partial change', () => {
    db.prepare('UPDATE appSettings SET shareEnabled = 0, sharePublicUrl = \'\', sharePublicOnly = 1 WHERE id = 1').run();
    expect(getShareSettings()).toEqual({ enabled: false, publicUrl: '', shareOnly: true });
    setShareSettings({ publicUrl: 'https://photos.example.com' });
    expect(setShareSettings({ enabled: true })).toEqual({ enabled: true, publicUrl: 'https://photos.example.com', shareOnly: true });
  });
});
