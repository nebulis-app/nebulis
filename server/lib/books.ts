/**
 * Saved books of objects (see routes/books.ts). A book keeps only its choices: which objects,
 * in which order, its cover and introduction, how it prints. Every chapter is drawn from the
 * library when it is printed, so a book printed again after new nights shows them.
 */
import { randomUUID } from 'crypto';
import db from './db.js';
import {
  BOOK_INDEXES, BOOK_ORDERS, BOOK_PAPERS, BOOK_PARTS, BOOK_TONES,
  type BookPatchBody, type BookPostBody,
} from './bookSchemas.js';

export type BookOrder = (typeof BOOK_ORDERS)[number];
export type BookIndex = (typeof BOOK_INDEXES)[number];
export type BookPaper = (typeof BOOK_PAPERS)[number];
export type BookTone = (typeof BOOK_TONES)[number];
export type BookPart = (typeof BOOK_PARTS)[number];

export interface Book {
  id: string;
  title: string;
  subtitle: string | null;
  /** Plain text; a blank line starts a new paragraph. */
  introduction: string | null;
  /** The object whose picture is on the cover; null for a cover without a picture. */
  coverObjectId: string | null;
  /** One processed image of that object; null for its cover picture. */
  coverImageId: string | null;
  /** Library object ids, in the order the user chose (used when `order` is manual). */
  objectIds: string[];
  order: BookOrder;
  index: BookIndex;
  paper: BookPaper;
  tone: BookTone;
  parts: BookPart[];
  createdAt: string;
  updatedAt: string;
}

export const BOOK_DEFAULTS = {
  order: 'manual',
  index: 'constellation',
  paper: 'a4',
  tone: 'light',
  parts: [...BOOK_PARTS],
} as const satisfies Pick<Book, 'order' | 'index' | 'paper' | 'tone' | 'parts'>;

db.exec(`
  CREATE TABLE IF NOT EXISTS books (
    id             TEXT PRIMARY KEY,
    title          TEXT NOT NULL,
    subtitle       TEXT,
    introduction   TEXT,
    coverObjectId  TEXT,
    coverImageId TEXT,
    objectIds      TEXT NOT NULL DEFAULT '[]',
    orderBy        TEXT NOT NULL DEFAULT 'manual',
    indexBy        TEXT NOT NULL DEFAULT 'constellation',
    paper          TEXT NOT NULL DEFAULT 'a4',
    tone           TEXT NOT NULL DEFAULT 'light',
    parts          TEXT NOT NULL,
    createdAt      TEXT NOT NULL,
    updatedAt      TEXT NOT NULL
  );
`);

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
  createdAt: string;
  updatedAt: string;
}

const stmts = {
  all: db.prepare<[], Row>('SELECT * FROM books ORDER BY updatedAt DESC'),
  byId: db.prepare<[string], Row>('SELECT * FROM books WHERE id = ?'),
  upsert: db.prepare(
    `INSERT INTO books (id, title, subtitle, introduction, coverObjectId, coverImageId, objectIds, orderBy, indexBy, paper, tone, parts, createdAt, updatedAt)
     VALUES (@id, @title, @subtitle, @introduction, @coverObjectId, @coverImageId, @objectIds, @orderBy, @indexBy, @paper, @tone, @parts, @createdAt, @updatedAt)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title, subtitle = excluded.subtitle, introduction = excluded.introduction,
       coverObjectId = excluded.coverObjectId, coverImageId = excluded.coverImageId,
       objectIds = excluded.objectIds, orderBy = excluded.orderBy, indexBy = excluded.indexBy,
       paper = excluded.paper, tone = excluded.tone, parts = excluded.parts, updatedAt = excluded.updatedAt`,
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
  const book: Book = {
    ...old,
    title: body.title ?? old.title,
    subtitle: pick('subtitle', old.subtitle, null, text),
    introduction: pick('introduction', old.introduction, null, text),
    coverObjectId,
    coverImageId: coverObjectId
      ? pick('coverImageId', coverChanged ? null : old.coverImageId, null, v => v)
      : null,
    objectIds: pick('objectIds', old.objectIds, [], unique),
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
