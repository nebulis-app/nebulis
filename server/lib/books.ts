/**
 * Saved books of objects (see routes/books.ts). A book keeps only its choices: which objects,
 * in which order, its cover and introduction, how it prints. Every chapter is drawn from the
 * library when it is printed, so a book printed again after new nights shows them.
 */
import { randomUUID } from 'crypto';
import db from './db.js';
import { BookDesignSchema, type BookDesign } from './bookDesign.js';
import {
  BOOK_INDEXES, BOOK_ORDERS, BOOK_PAPERS, BOOK_PARTS, BOOK_PICTURE_LAYOUTS, BOOK_TONES, BOOK_CHAPTER_LAYOUTS,
  type BookPatchBody, type BookPostBody,
} from './bookSchemas.js';

export type BookOrder = (typeof BOOK_ORDERS)[number];
export type BookIndex = (typeof BOOK_INDEXES)[number];
export type BookPaper = (typeof BOOK_PAPERS)[number];
export type BookTone = (typeof BOOK_TONES)[number];
export type BookPart = (typeof BOOK_PARTS)[number];
export type BookPictureLayout = (typeof BOOK_PICTURE_LAYOUTS)[number];
export type BookChapterLayout = (typeof BOOK_CHAPTER_LAYOUTS)[number];

export interface Book {
  id: string;
  title: string;
  subtitle: string | null;
  /** Plain text; a blank line starts a new paragraph. */
  introduction: string | null;
  /** The object whose picture is on the cover; null for a cover without a picture. */
  coverObjectId: string | null;
  /** A processed image's id or a telescope stack's library path; null for the object's cover picture. */
  coverImageId: string | null;
  /** Library object ids, in the order the user chose (used when `order` is manual). */
  objectIds: string[];
  order: BookOrder;
  index: BookIndex;
  paper: BookPaper;
  tone: BookTone;
  parts: BookPart[];
  /** The album the book was made from; null otherwise. May name an album since deleted. */
  albumId: string | null;
  /** Object id to the picture its chapter prints (a processed image's id or a stack's library path). No entry: the object's usual picture. */
  objectImageIds: Record<string, string>;
  /** Pictures a chapter prints, the main one included; 0 for all. */
  picturesPerObject: number;
  /** How a chapter lays out more than one picture. */
  pictureLayout: BookPictureLayout;
  chapterLayout: BookChapterLayout;
  /** Object id to the pictures its chapter may print, in order. No entry: all of the object's pictures. */
  objectPictureIds: Record<string, string[]>;
  /** How the book looks, page by page. Null for a book saved before designs: it prints from the fields above. */
  design: BookDesign | null;
  createdAt: string;
  updatedAt: string;
}

export const BOOK_DEFAULTS = {
  order: 'manual',
  index: 'constellation',
  paper: 'a4',
  tone: 'light',
  // The night-by-night Moon and weather is for the record, not for a book to give: off until asked for.
  parts: BOOK_PARTS.filter(p => p !== 'conditions'),
  picturesPerObject: 1,
  pictureLayout: 'stacked',
  // A new book opens each chapter with its picture; one saved before this keeps 'detailed' (booksMigration).
  chapterLayout: 'picture',
} as const satisfies Pick<Book, 'order' | 'index' | 'paper' | 'tone' | 'parts' | 'picturesPerObject' | 'pictureLayout' | 'chapterLayout'>;

interface Row {
  id: string;
  title: string;
  subtitle: string | null;
  introduction: string | null;
  coverObjectId: string | null;
  coverImageId: string | null;
  objectIds: string;
  orderBy: string;
  indexBy: string;
  paper: string;
  tone: string;
  parts: string;
  albumId: string | null;
  objectImageIds: string;
  picturesPerObject: number;
  pictureLayout: string;
  chapterLayout: string;
  objectPictureIds: string;
  design: string | null;
  createdAt: string;
  updatedAt: string;
}

const stmts = {
  all: db.prepare<[], Row>('SELECT * FROM books ORDER BY updatedAt DESC'),
  byId: db.prepare<[string], Row>('SELECT * FROM books WHERE id = ?'),
  upsert: db.prepare(
    `INSERT INTO books (id, title, subtitle, introduction, coverObjectId, coverImageId, objectIds, orderBy, indexBy, paper, tone, parts, albumId, objectImageIds, picturesPerObject, pictureLayout, chapterLayout, objectPictureIds, design, createdAt, updatedAt)
     VALUES (@id, @title, @subtitle, @introduction, @coverObjectId, @coverImageId, @objectIds, @orderBy, @indexBy, @paper, @tone, @parts, @albumId, @objectImageIds, @picturesPerObject, @pictureLayout, @chapterLayout, @objectPictureIds, @design, @createdAt, @updatedAt)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title, subtitle = excluded.subtitle, introduction = excluded.introduction,
       coverObjectId = excluded.coverObjectId, coverImageId = excluded.coverImageId,
       objectIds = excluded.objectIds, orderBy = excluded.orderBy, indexBy = excluded.indexBy,
       paper = excluded.paper, tone = excluded.tone, parts = excluded.parts,
       albumId = excluded.albumId, objectImageIds = excluded.objectImageIds,
       picturesPerObject = excluded.picturesPerObject, pictureLayout = excluded.pictureLayout, chapterLayout = excluded.chapterLayout, objectPictureIds = excluded.objectPictureIds, design = excluded.design, updatedAt = excluded.updatedAt`,
  ),
  remove: db.prepare('DELETE FROM books WHERE id = ?'),
};

/** A stored value outside its list (an older or newer server wrote it) falls back to the default. */
function oneOf<T extends string>(value: string, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

function parseList(raw: string): unknown[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function parseMap(raw: string): Record<string, string> {
  try {
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string'));
  } catch {
    return {};
  }
}

function parseLists(raw: string): Record<string, string[]> {
  try {
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).flatMap(([k, ids]) =>
      Array.isArray(ids) ? [[k, ids.filter((id): id is string => typeof id === 'string')]] : []));
  } catch {
    return {};
  }
}

/** A design this server cannot read (a newer one wrote it) counts as none, so the book still prints. */
function parseDesign(raw: string | null): BookDesign | null {
  if (!raw) return null;
  try {
    return BookDesignSchema.safeParse(JSON.parse(raw)).data ?? null;
  } catch {
    return null;
  }
}

/** What was changed for an object that has left the book goes with it. */
function designFor(objectIds: string[], design: BookDesign | null): BookDesign | null {
  return design && { ...design, objects: picturesFor(objectIds, design.objects) };
}

/** A picture picked for an object that has left the book goes with it. */
function picturesFor<T>(objectIds: string[], pictures: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(pictures).filter(([id]) => objectIds.includes(id)));
}

function fromRow(r: Row): Book {
  const parts = parseList(r.parts).filter((p): p is BookPart => (BOOK_PARTS as readonly unknown[]).includes(p));
  return {
    id: r.id,
    title: r.title,
    subtitle: r.subtitle,
    introduction: r.introduction,
    coverObjectId: r.coverObjectId,
    coverImageId: r.coverImageId,
    objectIds: parseList(r.objectIds).filter((v): v is string => typeof v === 'string'),
    order: oneOf(r.orderBy, BOOK_ORDERS, BOOK_DEFAULTS.order),
    index: oneOf(r.indexBy, BOOK_INDEXES, BOOK_DEFAULTS.index),
    paper: oneOf(r.paper, BOOK_PAPERS, BOOK_DEFAULTS.paper),
    tone: oneOf(r.tone, BOOK_TONES, BOOK_DEFAULTS.tone),
    parts,
    albumId: r.albumId,
    objectImageIds: parseMap(r.objectImageIds),
    picturesPerObject: r.picturesPerObject,
    pictureLayout: oneOf(r.pictureLayout, BOOK_PICTURE_LAYOUTS, BOOK_DEFAULTS.pictureLayout),
    chapterLayout: oneOf(r.chapterLayout, BOOK_CHAPTER_LAYOUTS, BOOK_DEFAULTS.chapterLayout),
    objectPictureIds: parseLists(r.objectPictureIds),
    design: parseDesign(r.design),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

function save(b: Book): void {
  stmts.upsert.run({
    id: b.id,
    title: b.title,
    subtitle: b.subtitle,
    introduction: b.introduction,
    coverObjectId: b.coverObjectId,
    coverImageId: b.coverImageId,
    objectIds: JSON.stringify(b.objectIds),
    orderBy: b.order,
    indexBy: b.index,
    paper: b.paper,
    tone: b.tone,
    parts: JSON.stringify(b.parts),
    albumId: b.albumId,
    objectImageIds: JSON.stringify(b.objectImageIds),
    picturesPerObject: b.picturesPerObject,
    pictureLayout: b.pictureLayout,
    chapterLayout: b.chapterLayout,
    objectPictureIds: JSON.stringify(b.objectPictureIds),
    design: b.design ? JSON.stringify(b.design) : null,
    createdAt: b.createdAt,
    updatedAt: b.updatedAt,
  });
}

/** Blank text is no text. */
function text(v: string | null | undefined): string | null {
  return v != null && v.trim() !== '' ? v : null;
}

/** The same object twice would print the same chapter twice. */
function unique(ids: string[]): string[] {
  return [...new Set(ids)];
}

export function listBooks(): Book[] {
  return stmts.all.all().map(fromRow);
}

export function getBook(id: string): Book | null {
  const r = stmts.byId.get(id);
  return r ? fromRow(r) : null;
}

export function createBook(body: BookPostBody, now = new Date()): Book {
  const at = now.toISOString();
  const coverObjectId = body.coverObjectId ?? null;
  const book: Book = {
    id: randomUUID(),
    title: body.title,
    subtitle: text(body.subtitle),
    introduction: text(body.introduction),
    coverObjectId,
    coverImageId: coverObjectId ? body.coverImageId ?? null : null,
    objectIds: unique(body.objectIds ?? []),
    order: body.order ?? BOOK_DEFAULTS.order,
    index: body.index ?? BOOK_DEFAULTS.index,
    paper: body.paper ?? BOOK_DEFAULTS.paper,
    tone: body.tone ?? BOOK_DEFAULTS.tone,
    parts: body.parts ?? [...BOOK_DEFAULTS.parts],
    albumId: body.albumId ?? null,
    objectImageIds: picturesFor(body.objectIds ?? [], body.objectImageIds ?? {}),
    picturesPerObject: body.picturesPerObject ?? BOOK_DEFAULTS.picturesPerObject,
    pictureLayout: body.pictureLayout ?? BOOK_DEFAULTS.pictureLayout,
    chapterLayout: body.chapterLayout ?? BOOK_DEFAULTS.chapterLayout,
    objectPictureIds: picturesFor(body.objectIds ?? [], body.objectPictureIds ?? {}),
    design: designFor(body.objectIds ?? [], body.design ?? null),
    createdAt: at,
    updatedAt: at,
  };
  save(book);
  return book;
}

/** A field left out keeps its value; null clears it (or puts the default back). */
export function updateBook(id: string, body: BookPatchBody, now = new Date()): Book | null {
  const old = getBook(id);
  if (!old) return null;
  const pick = <K extends keyof BookPatchBody, V>(key: K, keep: V, cleared: V, map: (v: NonNullable<BookPatchBody[K]>) => V): V => {
    const v = body[key];
    if (v === undefined) return keep;
    if (v === null) return cleared;
    return map(v as NonNullable<BookPatchBody[K]>);
  };
  const coverObjectId = pick('coverObjectId', old.coverObjectId, null, v => v);
  // A new cover object drops the picture chosen for the old one, unless a new one comes with it.
  const coverChanged = coverObjectId !== old.coverObjectId;
  const objectIds = pick('objectIds', old.objectIds, [], unique);
  const book: Book = {
    ...old,
    title: body.title ?? old.title,
    subtitle: pick('subtitle', old.subtitle, null, text),
    introduction: pick('introduction', old.introduction, null, text),
    coverObjectId,
    coverImageId: coverObjectId
      ? pick('coverImageId', coverChanged ? null : old.coverImageId, null, v => v)
      : null,
    objectIds,
    albumId: pick('albumId', old.albumId, null, v => v),
    objectImageIds: picturesFor(objectIds, pick('objectImageIds', old.objectImageIds, {}, v => v)),
    picturesPerObject: pick('picturesPerObject', old.picturesPerObject, BOOK_DEFAULTS.picturesPerObject, v => v),
    pictureLayout: pick('pictureLayout', old.pictureLayout, BOOK_DEFAULTS.pictureLayout, v => v),
    chapterLayout: pick('chapterLayout', old.chapterLayout, BOOK_DEFAULTS.chapterLayout, v => v),
    objectPictureIds: picturesFor(objectIds, pick('objectPictureIds', old.objectPictureIds, {}, v => v)),
    design: designFor(objectIds, pick('design', old.design, null, v => v)),
    order: pick('order', old.order, BOOK_DEFAULTS.order, v => v),
    index: pick('index', old.index, BOOK_DEFAULTS.index, v => v),
    paper: pick('paper', old.paper, BOOK_DEFAULTS.paper, v => v),
    tone: pick('tone', old.tone, BOOK_DEFAULTS.tone, v => v),
    parts: pick('parts', old.parts, [...BOOK_DEFAULTS.parts], v => v),
    updatedAt: now.toISOString(),
  };
  save(book);
  return book;
}

export function deleteBook(id: string): boolean {
  return stmts.remove.run(id).changes > 0;
}
