/**
 * What an album can hold: a processed picture (its library id) or a telescope's
 * own stacked image. A stack has no database id, so its album id carries a hash
 * of its library path and the object it belongs to. It is only ever resolved by
 * matching that hash against the library's own listing of the object: nothing a
 * client sends is joined onto a path.
 */
import fs from 'fs';
import { getStackedImages, getSessionImage } from '../library/gallery.js';
import { resolveLocalFileForServe } from '../library/objects.js';
import {
  getAllProcessedImagesForObject,
  getProcessedImageFile,
  getProcessedImageRecord,
  isFitsProcessedName,
  isRenderableProcessedName,
  type ProcessedImageRecord,
} from '../library/processed.js';
import { stackAlbumId, stackHash } from './stackId.js';

export interface SharePicture {
  id: string;
  kind: 'processed' | 'stacked';
  objectId: string;
  /** The observing night, or null when the picture belongs to no single one. */
  date: string | null;
  /** The owner's title; empty for a telescope stack. */
  title: string;
  filename: string;
  /** Library path, safe to pass to /library/file. */
  path: string;
  uploadedAt: string;
  url: string;
  thumbUrl: string | null;
  previewUrl: string | null;
}

type Stack = ReturnType<typeof getStackedImages>[number];

const STACK_ID = /^stack:([0-9a-f]{16}):([^/\\]{1,120})$/;

function nightOf(value: string): string | null {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

function modifiedAt(libraryPath: string): string {
  const file = resolveLocalFileForServe(libraryPath);
  try {
    return file ? fs.statSync(file.abs).mtime.toISOString() : new Date().toISOString();
  } catch {
    return new Date().toISOString();
  }
}

function fromStack(objectId: string, stack: Stack): SharePicture {
  const date = nightOf(stack.date);
  return {
    id: stackAlbumId(stack.path, objectId),
    kind: 'stacked',
    objectId,
    date,
    title: '',
    filename: stack.name,
    path: stack.path,
    uploadedAt: date ? `${date}T12:00:00Z` : modifiedAt(stack.path),
    url: stack.downloadUrl,
    thumbUrl: null,
    previewUrl: stack.downloadUrl,
  };
}

function fromRecord(record: ProcessedImageRecord): SharePicture {
  const { id, objectId, date, title, filename, path, uploadedAt, url, thumbUrl, previewUrl } = record;
  return { id, kind: 'processed', objectId, date, title, filename, path, uploadedAt, url, thumbUrl, previewUrl };
}

export function findSharePicture(id: string): SharePicture | null {
  if (!id.startsWith('stack:')) {
    const record = getProcessedImageRecord(id);
    return record ? fromRecord(record) : null;
  }
  const match = STACK_ID.exec(id);
  if (!match) return null;
  const [, hash, objectId] = match;
  const stack = getStackedImages(objectId).find(s => stackHash(s.path) === hash);
  return stack ? fromStack(objectId, stack) : null;
}

/** The file behind a picture, from the library's own resolution. */
export function sharePictureFile(picture: SharePicture): string | null {
  if (picture.kind === 'processed') return getProcessedImageFile(picture.id)?.abs ?? null;
  const stack = getStackedImages(picture.objectId).find(s => picture.id.startsWith(`stack:${stackHash(s.path)}:`));
  return stack ? resolveLocalFileForServe(stack.path)?.abs ?? null : null;
}

/** Frames in a Seestar stack name (`Stacked_240_...`), 0 when it does not say. */
export const framesInName = (name: string) => Number(/Stacked_(\d+)_/i.exec(name)?.[1] ?? 0);

/** Which of a night's stacks stands for it: the one the owner crowned, else the deepest, else the newest name.
 *  The Mac has its own copy (`SmartAlbums.swift`); `scripts/gen-smart-album-golden.ts` keeps the two the same. */
export function bestStack<T extends { name: string; path: string }>(stacks: T[], crowned: string | null): T {
  return stacks.find(s => s.path === crowned)
    ?? [...stacks].sort((a, b) => framesInName(b.name) - framesInName(a.name) || b.name.localeCompare(a.name))[0];
}

/** Every processed picture of an object, then one telescope stack per night, newest first. */
export function objectSharePictures(objectId: string): SharePicture[] {
  // The stacked listing refuses an id that would leave the library, so it goes first.
  const nights = new Map<string, Stack[]>();
  for (const stack of getStackedImages(objectId)) {
    nights.set(stack.date, [...(nights.get(stack.date) ?? []), stack]);
  }
  const processed = getAllProcessedImagesForObject(objectId)
    .filter(r => isRenderableProcessedName(r.filename) || isFitsProcessedName(r.filename))
    .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))
    .map(fromRecord);
  const stacks = [...nights]
    .sort(([a], [b]) => (nightOf(b) ?? '').localeCompare(nightOf(a) ?? ''))
    .map(([date, files]) => fromStack(objectId, bestStack(files, getSessionImage(objectId, date))));
  return [...processed, ...stacks];
}
