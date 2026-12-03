import { z } from 'zod';
import { SHARE_BLOCKS, SHARE_IMAGE_SIZES } from './shareConstants.js';

/** Body of POST /shares. */
export const CreateShareBodySchema = z.object({
  /** The album the link opens; one image is shared as an album of one. */
  albumId: z.string().min(1).max(200),
  /** What each image's page shows; the picture itself is always there. */
  blocks: z.array(z.enum(SHARE_BLOCKS)).max(SHARE_BLOCKS.length),
  /** `screen`: at most 2048 px on the long edge. `full`: the image's own size (capped at 8192 px), with a download link. */
  imageSize: z.enum(SHARE_IMAGE_SIZES),
  /** The gallery's title; empty or absent for the album's own. */
  title: z.string().max(200).optional(),
  note: z.string().max(2000).optional(),
  /** Null or absent for a link that never expires. */
  expiresInDays: z.number().int().min(1).max(3650).nullable().optional(),
});

/** Body of POST /albums; PUT /albums/:id takes the same fields, each optional. */
export const AlbumBodySchema = z.object({
  title: z.string().min(1).max(120),
  description: z.string().max(2000).optional(),
  coverImageId: z.string().max(200).nullable().optional(),
  /** Processed image ids, in the album's order. */
  imageIds: z.array(z.string().min(1).max(200)).max(500).optional(),
});
export const AlbumPatchSchema = AlbumBodySchema.partial();
export const AlbumAddSchema = z.object({ processedImageId: z.string().min(1).max(200) });
