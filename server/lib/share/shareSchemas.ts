import { z } from 'zod';
import { emptyable } from '../schemaEmpty.js';

/** Body of POST /albums; PUT /albums/:id takes the same fields, each optional. */
export const AlbumBodySchema = z.object({
  title: z.string().min(1).max(120),
  description: emptyable(z.string().max(2000)),
  coverImageId: z.string().max(200).nullable().optional(),
  /** Processed image ids, in the album's order. */
  imageIds: emptyable(z.array(z.string().min(1).max(200)).max(500)),
  /** Blog post ids, in the series' order. */
  postIds: emptyable(z.array(z.string().min(1).max(200)).max(200)),
  /** On the blog: off, listed, or unlisted (only at its own address). */
  blog: emptyable(z.enum(['off', 'listed', 'unlisted'])),
});
/** Every field optional; the title, required to create, may also come null: unchanged. */
export const AlbumPatchSchema = AlbumBodySchema.extend({ title: emptyable(z.string().min(1).max(120)) }).partial();
export const AlbumAddSchema = z.object({ processedImageId: z.string().min(1).max(200) });
