/**
 * Request bodies of the books routes (see routes/books.ts). A book is a cover, a table of
 * contents and one chapter per object, printed from /print/book/:id.
 *
 * Every field but the title can be left out or sent as null: on POST that means the default,
 * on PATCH that means "keep" (left out) or "clear" (null).
 */
import { z } from 'zod';
import type { Book } from './books.js';
import { BookDesignSchema } from './bookDesign.js';

export const BOOK_ORDERS = ['manual', 'catalog', 'date', 'constellation', 'distance'] as const;
export const BOOK_INDEXES = ['none', 'constellation', 'catalog'] as const;
export const BOOK_PAPERS = ['a4', 'a5', 'letter', 'square'] as const;
export const BOOK_TONES = ['light', 'dark'] as const;
/** How a chapter lays out several pictures: the main one large with the rest in rows of two, or all packed into a mosaic. */
export const BOOK_PICTURE_LAYOUTS = ['stacked', 'mosaic'] as const;
/** How a chapter is laid out: its picture first, as large as the page allows, or the picture with all the details around it. */
export const BOOK_CHAPTER_LAYOUTS = ['picture', 'detailed'] as const;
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
  pictureLayout: z.enum(BOOK_PICTURE_LAYOUTS).nullable().optional(),
  chapterLayout: z.enum(BOOK_CHAPTER_LAYOUTS).nullable().optional(),
  objectPictureIds: z.record(z.string().min(1), z.array(z.string().min(1)).max(500)).nullable().optional(),
  design: BookDesignSchema.nullable().optional(),
};

export const BookPostBodySchema = z.object({
  title: z.string().trim().min(1).max(200),
  ...fields,
});

export const BookPatchBodySchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  ...fields,
});

/** `GET /books/picture-size`: a library path, as a picture's `path` gives it. */
export const BookPictureSizeQuerySchema = z.object({
  path: z.string().min(1).max(2000),
});

export const BookPictureSizeResponseSchema = z.object({
  width: z.number().int().describe('Pixels across, upright (EXIF orientation applied)'),
  height: z.number().int(),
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
  pictureLayout: z.enum(BOOK_PICTURE_LAYOUTS).describe('stacked: the main picture large, the rest in rows of two. mosaic: all of them packed into rows that fill the page width. Only matters when a chapter prints more than one picture'),
  chapterLayout: z.enum(BOOK_CHAPTER_LAYOUTS).describe('picture: each chapter opens with its picture as large as the page allows, the details after it. detailed: a smaller picture under the name, with the details on the same page'),
  objectPictureIds: z.record(z.string(), z.array(z.string())).describe("Object id to the pictures its chapter may print, in order; no entry for all of the object's pictures"),
  design: BookDesignSchema.nullable().describe('How the book looks, page by page. When set it decides what `parts`, `picturesPerObject`, `pictureLayout` and `chapterLayout` say otherwise; null for a book saved before designs, which prints from those'),
  createdAt: z.string(),
  updatedAt: z.string(),
});

type Missing<Type, Schema extends z.ZodType> = Exclude<keyof Type, keyof z.infer<Schema>>;
const bookFieldsDocumented: [Missing<Book, typeof BookResponseSchema>] extends [never] ? true : never = true;
void bookFieldsDocumented;
