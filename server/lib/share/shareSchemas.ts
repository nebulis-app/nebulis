import { z } from 'zod';
import { SHARE_BLOCKS, SHARE_IMAGE_SIZES } from './shareConstants.js';

/** Body of POST /shares. */
export const CreateShareBodySchema = z.object({
  /** The processed image to share; or `albumId` for an album. Exactly one of the two. */
  processedImageId: z.string().min(1).max(200).optional(),
  albumId: z.string().min(1).max(200).optional(),
  /** The blocks shown under the picture; the picture itself is always there. */
  blocks: z.array(z.enum(SHARE_BLOCKS)).max(SHARE_BLOCKS.length),
  /** `screen`: at most 2048 px on the long edge. `full`: the image's own size (capped at 8192 px), with a download link. */
  imageSize: z.enum(SHARE_IMAGE_SIZES),
  /** The page's title (the object's name is suggested); empty or absent for the image's own title. */
  title: z.string().max(200).optional(),
  note: z.string().max(2000).optional(),
  /** Null or absent for a link that never expires. */
  expiresInDays: z.number().int().min(1).max(3650).nullable().optional(),
}).refine(b => (b.processedImageId ? 1 : 0) + (b.albumId ? 1 : 0) === 1, { message: 'Share a processed image or an album' });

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
