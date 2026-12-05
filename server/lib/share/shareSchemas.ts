import { z } from 'zod';

/** Body of POST /albums; PUT /albums/:id takes the same fields, each optional. */
export const AlbumBodySchema = z.object({
  title: z.string().min(1).max(120),
  description: z.string().max(2000).optional(),
  coverImageId: z.string().max(200).nullable().optional(),
  /** Processed image ids, in the album's order. */
  imageIds: z.array(z.string().min(1).max(200)).max(500).optional(),
  /** Blog post ids, in the series' order. */
  postIds: z.array(z.string().min(1).max(200)).max(200).optional(),
  /** On the blog: off, listed, or unlisted (only at its own address). */
  blog: z.enum(['off', 'listed', 'unlisted']).optional(),
});
export const AlbumPatchSchema = AlbumBodySchema.partial();
export const AlbumAddSchema = z.object({ processedImageId: z.string().min(1).max(200) });
