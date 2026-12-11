/**
 * Request bodies of the books routes (see routes/books.ts). A book is a cover, a table of
 * contents and one chapter per object, printed from /print/book/:id.
 *
 * Every field but the title can be left out or sent as null: on POST that means the default,
 * on PATCH that means "keep" (left out) or "clear" (null).
 */
import { z } from 'zod';

export const BOOK_ORDERS = ['manual', 'catalog', 'date', 'constellation'] as const;
export const BOOK_INDEXES = ['none', 'constellation', 'catalog'] as const;
export const BOOK_PAPERS = ['a4', 'a5', 'letter', 'square'] as const;
export const BOOK_TONES = ['light', 'dark'] as const;
/** The same parts as the one-object page (src/lib/objectStory.ts). */
export const BOOK_PARTS = ['picture', 'about', 'work', 'conditions', 'notes'] as const;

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
