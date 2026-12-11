/**
 * Albums: hand-picked sets of processed images from any objects, in the owner's order, with a title, a description
 * and a cover. They are what Nebulis shares: a link (shares.ts) opens an album's gallery and a page for each of its
 * images, and nothing else; one image is shared as an album of one.
 *
 * On the blog an album is a series: it can hold blog posts too, in their own order, and is off the blog, listed
 * (series page, sitemap) or unlisted (only at `u/<blogKey>/`, an address nobody can guess, never linked from the site).
 */
import crypto from 'crypto';
import db from '../db.js';
import { getProcessedImageRecord } from '../library/processed.js';

export const MAX_ALBUM_ITEMS = 500;
export const MAX_ALBUM_POSTS = 200;
export const ALBUM_BLOG = ['off', 'listed', 'unlisted'] as const;
export type AlbumBlog = (typeof ALBUM_BLOG)[number];

export interface Album {
  id: string;
  title: string;
  description: string;
  /** The image the album opens with on a link preview and in the list; null for its first image. */
  coverImageId: string | null;
  /** Processed image ids, in the album's order. */
  imageIds: string[];
  /** Blog post ids, in the series' order. */
  postIds: string[];
  blog: AlbumBlog;
  /** The listed series' address on the blog (`series/<slug>/`); set when it first goes on the blog, then kept. */
  slug: string | null;
  /** The unlisted series' address (`u/<blogKey>/`). */
  blogKey: string;
  createdAt: string;
  updatedAt: string;
}

interface AlbumRow {
  id: string; title: string; description: string; coverImageId: string | null; blog: string; slug: string | null; blogKey: string | null;
  createdAt: string; updatedAt: string;
}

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
  lastPosition: db.prepare<[string], { p: number | null }>('SELECT MAX(position) AS p FROM albumItems WHERE albumId = ?'),
  posts: db.prepare<[string], { postId: string }>('SELECT postId FROM albumPosts WHERE albumId = ? ORDER BY position'),
  clearPosts: db.prepare('DELETE FROM albumPosts WHERE albumId = ?'),
  addPost: db.prepare('INSERT OR IGNORE INTO albumPosts (albumId, postId, position) VALUES (?, ?, ?)'),
  postExists: db.prepare<[string], { id: string }>('SELECT id FROM blogPosts WHERE id = ?'),
  setBlog: db.prepare('UPDATE albums SET blog = ?, slug = ?, blogKey = ? WHERE id = ?'),
  slugTaken: db.prepare<[string, string], { id: string }>('SELECT id FROM albums WHERE slug = ? AND id != ?'),
  removePostEverywhere: db.prepare('DELETE FROM albumPosts WHERE postId = ?'),
};

const isBlog = (v: unknown): v is AlbumBlog => typeof v === 'string' && ALBUM_BLOG.some(b => b === v);

/** A key for an unlisted series' address: 96 random bits, URL-safe. */
const newBlogKey = () => crypto.randomBytes(12).toString('base64url');

function slugOf(title: string): string {
  const base = title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
  return base || 'series';
}

function freeAlbumSlug(title: string, id: string): string {
  const base = slugOf(title);
  let slug = base;
  for (let n = 2; stmts.slugTaken.get(slug, id); n++) slug = `${base}-${n}`;
  return slug;
}

export class AlbumError extends Error {
  constructor(readonly code: 'NOT_FOUND' | 'INVALID', message: string) { super(message); }
}

function toAlbum(row: AlbumRow): Album {
  let blogKey = row.blogKey;
  if (!blogKey) {
    // Albums made before series: their key is drawn the first time they are read.
    blogKey = newBlogKey();
    stmts.setBlog.run(isBlog(row.blog) ? row.blog : 'off', row.slug, blogKey, row.id);
  }
  return {
    ...row,
    blog: isBlog(row.blog) ? row.blog : 'off',
    blogKey,
    imageIds: stmts.items.all(row.id).map(r => r.processedImageId),
    postIds: stmts.posts.all(row.id).map(r => r.postId),
  };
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

/** Keep each known blog post once, in the order given. */
function cleanPostIds(ids: readonly string[]): string[] {
  const out: string[] = [];
  for (const id of ids) {
    if (out.includes(id)) continue;
    if (!stmts.postExists.get(id)) throw new AlbumError('INVALID', 'No such blog post');
    out.push(id);
  }
  if (out.length > MAX_ALBUM_POSTS) throw new AlbumError('INVALID', `A series holds at most ${MAX_ALBUM_POSTS} posts`);
  return out;
}

function writePosts(albumId: string, ids: readonly string[]): void {
  stmts.clearPosts.run(albumId);
  ids.forEach((id, i) => stmts.addPost.run(albumId, id, i));
}

/** On or off the blog. The address is made from the title the first time the series goes on it, then kept. */
function writeBlog(album: Pick<Album, 'id' | 'title' | 'slug' | 'blogKey'>, blog: AlbumBlog): void {
  const slug = album.slug ?? (blog !== 'off' ? freeAlbumSlug(album.title, album.id) : null);
  stmts.setBlog.run(blog, slug, album.blogKey, album.id);
}

/** Where a series is on the blog, relative to the blog's root; null when it is off the blog. */
export function seriesPath(album: Pick<Album, 'id' | 'blog' | 'slug' | 'blogKey'>): string | null {
  if (album.blog === 'off') return null;
  return album.blog === 'listed' ? `series/${album.slug ?? album.id}/` : `u/${album.blogKey}/`;
}

/** A deleted blog post leaves every series. */
export function removePostFromAlbums(postId: string): void {
  stmts.removePostEverywhere.run(postId);
}

export interface AlbumInput {
  title?: string;
  description?: string;
  coverImageId?: string | null;
  imageIds?: string[];
  postIds?: string[];
  blog?: AlbumBlog;
}

export function createAlbum(input: AlbumInput, now = new Date()): Album {
  const id = crypto.randomUUID();
  const title = cleanTitle(input.title);
  const imageIds = cleanImageIds(input.imageIds ?? []);
  const postIds = cleanPostIds(input.postIds ?? []);
  const cover = input.coverImageId && imageIds.includes(input.coverImageId) ? input.coverImageId : null;
  db.transaction(() => {
    stmts.insert.run(id, title, (input.description ?? '').trim().slice(0, 2000), cover, now.toISOString(), now.toISOString());
    writeItems(id, imageIds);
    writePosts(id, postIds);
    writeBlog({ id, title, slug: null, blogKey: newBlogKey() }, input.blog ?? 'off');
  })();
  return getAlbum(id)!;
}

/** Change what is given; `imageIds` replaces the album's images and their order. A cover not in the album is dropped. */
export function updateAlbum(id: string, input: AlbumInput, now = new Date()): Album {
  const album = getAlbum(id);
  if (!album) throw new AlbumError('NOT_FOUND', 'No such album');
  const imageIds = input.imageIds !== undefined ? cleanImageIds(input.imageIds) : album.imageIds;
  const postIds = input.postIds !== undefined ? cleanPostIds(input.postIds) : null;
  const wanted = input.coverImageId !== undefined ? input.coverImageId : album.coverImageId;
  const cover = wanted && imageIds.includes(wanted) ? wanted : null;
  db.transaction(() => {
    stmts.update.run(
      cleanTitle(input.title, album.title),
      input.description !== undefined ? input.description.trim().slice(0, 2000) : album.description,
      cover, now.toISOString(), id,
    );
    if (input.imageIds !== undefined) writeItems(id, imageIds);
    if (postIds) writePosts(id, postIds);
    if (input.blog !== undefined && input.blog !== album.blog) writeBlog(getAlbum(id)!, input.blog);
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
    stmts.clearPosts.run(id);
    return stmts.remove.run(id).changes > 0;
  })();
}

/** The album's images that still exist, in order, with the cover first in line for previews. */
export function albumImages(album: Album): string[] {
  return album.imageIds.filter(id => getProcessedImageRecord(id) !== null);
}
