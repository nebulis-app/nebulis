/**
 * Saved books of objects: client for /api/v1/books. A book keeps its choices; every chapter is drawn from the library
 * when it is printed (/print/book/:id).
 */
import { fetchJSON } from './client';
import type { PaperId, StoryPart } from '../objectStory';

export const BOOK_ORDERS = ['manual', 'catalog', 'date', 'constellation'] as const;
export type BookOrder = (typeof BOOK_ORDERS)[number];
export const BOOK_INDEXES = ['none', 'constellation', 'catalog'] as const;
export type BookIndex = (typeof BOOK_INDEXES)[number];

export interface Book {
  id: string;
  title: string;
  subtitle: string | null;
  /** Plain text; a blank line starts a new paragraph. */
  introduction: string | null;
  coverObjectId: string | null;
  /** One processed image of the cover object; null for its cover picture. */
  coverImageId: string | null;
  /** Library object ids in the order chosen by hand (used as is when `order` is manual). */
  objectIds: string[];
  order: BookOrder;
  index: BookIndex;
  paper: PaperId;
  tone: 'light' | 'dark';
  parts: StoryPart[];
  /** The album the book was made from; null otherwise. May name an album since deleted. */
  albumId: string | null;
  /** Object id to the picture its chapter prints (a processed image's id or a stack's library path). No entry: the object's usual picture. */
  objectImageIds: Record<string, string>;
  /** Pictures a chapter prints, the main one included; 0 for all. */
  picturesPerObject: number;
  /** Object id to the pictures its chapter may print, in order. No entry: all of the object's pictures. */
  objectPictureIds: Record<string, string[]>;
  createdAt: string;
  updatedAt: string;
}

/** What the editor sends. Every field but the title may be left out or null. */
export type BookBody = { title: string } & Partial<{ [K in Exclude<keyof Book, 'id' | 'title' | 'createdAt' | 'updatedAt'>]: Book[K] | null }>;

/** The list's query key, dropped after any change. */
export const BOOKS_QUERY_KEY = ['books'] as const;

export const listBooks = () => fetchJSON<Book[]>('/books');

export const getBook = (id: string) => fetchJSON<Book>(`/books/${encodeURIComponent(id)}`);

export const createBook = (body: BookBody) =>
  fetchJSON<Book>('/books', { method: 'POST', body: JSON.stringify(body) });

export const updateBook = (id: string, body: Partial<BookBody>) =>
  fetchJSON<Book>(`/books/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) });

export const deleteBook = (id: string) =>
  fetchJSON<{ deleted: boolean }>(`/books/${encodeURIComponent(id)}`, { method: 'DELETE' });
