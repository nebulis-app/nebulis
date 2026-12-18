/**
 * Request bodies of the books routes (see routes/books.ts). A book is a cover, a table of
 * contents and one chapter per object, printed from /print/book/:id.
 *
 * Every field but the title can be left out or sent as null: on POST that means the default,
 * on PATCH that means "keep" (left out) or "clear" (null).
 */
import { z } from 'zod';
import type { Book } from './books.js';

export const BOOK_ORDERS = ['manual', 'catalog', 'date', 'constellation'] as const;
export const BOOK_INDEXES = ['none', 'constellation', 'catalog'] as const;
export const BOOK_PAPERS = ['a4', 'a5', 'letter', 'square'] as const;
export const BOOK_TONES = ['light', 'dark'] as const;
/** The same parts as the one-object page (src/lib/objectStory.ts). */
export const BOOK_PARTS = ['picture', 'about', 'work', 'conditions', 'notes'] as const;

/** The largest "up to N pictures per object"; 0 means all of them. */
export const BOOK_MAX_PICTURES_PER_OBJECT = 12;

/** Enough for any real collection; keeps a runaway client from storing megabytes. */
export const BOOK_MAX_OBJECTS = 500;

const fields = {
  subtitle: z.string().max(300).nullable().optional(),
  introduction: z.string().max(20000).nullable().optional(),
  coverObjectId: z.string().min(1).nullable().optional(),
  coverImageId: z.string().min(1).nullable().optional(),
  objectIds: z.array(z.string().min(1)).max(BOOK_MAX_OBJECTS).nullable().optional(),
  order: z.enum(BOOK_ORDERS).nullable().optional(),
  index: z.enum(BOOK_INDEXES).nullable().optional(),
  paper: z.enum(BOOK_PAPERS).nullable().optional(),
  tone: z.enum(BOOK_TONES).nullable().optional(),
  parts: z.array(z.enum(BOOK_PARTS)).nullable().optional(),
  albumId: z.string().min(1).nullable().optional(),
  objectImageIds: z.record(z.string().min(1), z.string().min(1)).nullable().optional(),
  picturesPerObject: z.number().int().min(0).max(BOOK_MAX_PICTURES_PER_OBJECT).nullable().optional(),
  objectPictureIds: z.record(z.string().min(1), z.array(z.string().min(1)).max(500)).nullable().optional(),
};

export const BookPostBodySchema = z.object({
  title: z.string().trim().min(1).max(200),
  ...fields,
});

export const BookPatchBodySchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  ...fields,
});

export type BookPostBody = z.infer<typeof BookPostBodySchema>;
export type BookPatchBody = z.infer<typeof BookPatchBodySchema>;

export const BookResponseSchema = z.object({
  id: z.string(),
  title: z.string(),
  subtitle: z.string().nullable(),
  introduction: z.string().nullable().describe('Plain text; a blank line starts a new paragraph'),
  coverObjectId: z.string().nullable().describe('Library object whose picture is on the cover'),
  coverImageId: z.string().nullable().describe("A processed image's id or a telescope stack's library path; null for the object's cover"),
  objectIds: z.array(z.string()).describe('Library object ids, in the order chosen by hand'),
  order: z.enum(BOOK_ORDERS).describe('manual prints objectIds as given'),
  index: z.enum(BOOK_INDEXES),
  paper: z.enum(BOOK_PAPERS),
  tone: z.enum(BOOK_TONES),
  parts: z.array(z.enum(BOOK_PARTS)).describe('What each chapter shows'),
  albumId: z.string().nullable().describe('The album the book was made from; it may have been deleted since'),
  objectImageIds: z.record(z.string(), z.string()).describe("Object id to the picture its chapter prints (a processed image's id or a stack's library path); no entry for the object's usual picture"),
  picturesPerObject: z.number().int().describe('Pictures a chapter prints, the main one included; 0 for all'),
  objectPictureIds: z.record(z.string(), z.array(z.string())).describe("Object id to the pictures its chapter may print, in order; no entry for all of the object's pictures"),
  createdAt: z.string(),
  updatedAt: z.string(),
});

type Missing<Type, Schema extends z.ZodType> = Exclude<keyof Type, keyof z.infer<Schema>>;
const bookFieldsDocumented: [Missing<Book, typeof BookResponseSchema>] extends [never] ? true : never = true;
void bookFieldsDocumented;
