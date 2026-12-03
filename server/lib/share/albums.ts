/**
 * Albums: hand-picked galleries of processed images from any objects, in the owner's order, with a title, a
 * description and a cover (fork epic #3, phase 3). Private until shared: an album share (shares.kind = 'album') opens
 * the gallery and a page for each of its images, and nothing else.
 */
import crypto from 'crypto';
import db from '../db.js';
import { getProcessedImageRecord } from '../library/processed.js';

export const MAX_ALBUM_ITEMS = 500;

export interface Album {
  id: string;
  title: string;
  description: string;
  /** The image the album opens with on a link preview and in the list; null for its first image. */
  coverImageId: string | null;
  /** Processed image ids, in the album's order. */
  imageIds: string[];
  createdAt: string;
  updatedAt: string;
}

interface AlbumRow { id: string; title: string; description: string; coverImageId: string | null; createdAt: string; updatedAt: string }

const stmts = {
  all: db.prepare<[], AlbumRow>('SELECT * FROM albums ORDER BY updatedAt DESC'),
  one: db.prepare<[string], AlbumRow>('SELECT * FROM albums WHERE id = ?'),
  items: db.prepare<[string], { processedImageId: string }>('SELECT processedImageId FROM albumItems WHERE albumId = ? ORDER BY position'),
  insert: db.prepare('INSERT INTO albums (id, title, description, coverImageId, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)'),
  update: db.prepare('UPDATE albums SET title = ?, description = ?, coverImageId = ?, updatedAt = ? WHERE id = ?'),
  touch: db.prepare('UPDATE albums SET updatedAt = ? WHERE id = ?'),
  clearItems: db.prepare('DELETE FROM albumItems WHERE albumId = ?'),
  addItem: db.prepare('INSERT OR IGNORE INTO albumItems (albumId, processedImageId, position) VALUES (?, ?, ?)'),
  remove: db.prepare('DELETE FROM albums WHERE id = ?'),
  removeItems: db.prepare('DELETE FROM albumItems WHERE albumId = ?'),
  removeShares: db.prepare("DELETE FROM shares WHERE kind = 'album' AND albumId = ?"),
  lastPosition: db.prepare<[string], { p: number | null }>('SELECT MAX(position) AS p FROM albumItems WHERE albumId = ?'),
};

export class AlbumError extends Error {
  constructor(readonly code: 'NOT_FOUND' | 'INVALID', message: string) { super(message); }
}

function toAlbum(row: AlbumRow): Album {
  return { ...row, imageIds: stmts.items.all(row.id).map(r => r.processedImageId) };
}

export function listAlbums(): Album[] {
  return stmts.all.all().map(toAlbum);
}

export function getAlbum(id: string): Album | null {
  const row = stmts.one.get(id);
  return row ? toAlbum(row) : null;
}

function cleanTitle(title: string | undefined, fallback?: string): string {
  const v = (title ?? fallback ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!v) throw new AlbumError('INVALID', 'An album needs a title');
  return v;
}

/** Keep each known processed image once, in the order given. */
function cleanImageIds(ids: readonly string[]): string[] {
  const out: string[] = [];
  for (const id of ids) {
    if (out.includes(id)) continue;
    if (!getProcessedImageRecord(id)) throw new AlbumError('INVALID', 'No such processed image');
    out.push(id);
  }
  if (out.length > MAX_ALBUM_ITEMS) throw new AlbumError('INVALID', `An album holds at most ${MAX_ALBUM_ITEMS} images`);
  return out;
}

function writeItems(albumId: string, ids: readonly string[]): void {
  stmts.clearItems.run(albumId);
  ids.forEach((id, i) => stmts.addItem.run(albumId, id, i));
}

export interface AlbumInput {
  title?: string;
  description?: string;
  coverImageId?: string | null;
  imageIds?: string[];
}

export function createAlbum(input: AlbumInput, now = new Date()): Album {
  const id = crypto.randomUUID();
  const title = cleanTitle(input.title);
  const imageIds = cleanImageIds(input.imageIds ?? []);
  const cover = input.coverImageId && imageIds.includes(input.coverImageId) ? input.coverImageId : null;
  db.transaction(() => {
    stmts.insert.run(id, title, (input.description ?? '').trim().slice(0, 2000), cover, now.toISOString(), now.toISOString());
    writeItems(id, imageIds);
  })();
  return getAlbum(id)!;
}

/** Change what is given; `imageIds` replaces the album's images and their order. A cover not in the album is dropped. */
export function updateAlbum(id: string, input: AlbumInput, now = new Date()): Album {
  const album = getAlbum(id);
  if (!album) throw new AlbumError('NOT_FOUND', 'No such album');
  const imageIds = input.imageIds !== undefined ? cleanImageIds(input.imageIds) : album.imageIds;
  const wanted = input.coverImageId !== undefined ? input.coverImageId : album.coverImageId;
  const cover = wanted && imageIds.includes(wanted) ? wanted : null;
  db.transaction(() => {
    stmts.update.run(
      cleanTitle(input.title, album.title),
      input.description !== undefined ? input.description.trim().slice(0, 2000) : album.description,
      cover, now.toISOString(), id,
    );
    if (input.imageIds !== undefined) writeItems(id, imageIds);
  })();
  return getAlbum(id)!;
}

/** Add one image at the end of an album (nothing when it is already in it). */
export function addToAlbum(id: string, processedImageId: string, now = new Date()): Album {
  const album = getAlbum(id);
  if (!album) throw new AlbumError('NOT_FOUND', 'No such album');
  if (!album.imageIds.includes(processedImageId)) {
    cleanImageIds([...album.imageIds, processedImageId]);
    stmts.addItem.run(id, processedImageId, (stmts.lastPosition.get(id)?.p ?? -1) + 1);
    stmts.touch.run(now.toISOString(), id);
  }
  return getAlbum(id)!;
}

/** Delete an album and the links that opened it: a deleted album's link must not answer anything. */
export function deleteAlbum(id: string): boolean {
  return db.transaction(() => {
    stmts.removeItems.run(id);
    stmts.removeShares.run(id);
    return stmts.remove.run(id).changes > 0;
  })();
}

/** The album's images that still exist, in order, with the cover first in line for previews. */
export function albumImages(album: Album): string[] {
  return album.imageIds.filter(id => getProcessedImageRecord(id) !== null);
}
