import { z } from 'zod';
import { SHARE_BLOCKS, SHARE_IMAGE_SIZES } from './shareConstants.js';

/** Body of POST /shares. */
export const CreateShareBodySchema = z.object({
  processedImageId: z.string().min(1).max(200),
  /** The blocks shown under the picture; the picture itself is always there. */
  blocks: z.array(z.enum(SHARE_BLOCKS)).max(SHARE_BLOCKS.length),
  /** `screen`: at most 2048 px on the long edge. `full`: the image's own size (capped at 8192 px), with a download link. */
  imageSize: z.enum(SHARE_IMAGE_SIZES),
  /** The page's title (the object's name is suggested); empty or absent for the image's own title. */
  title: z.string().max(200).optional(),
  note: z.string().max(2000).optional(),
  /** Null or absent for a link that never expires. */
  expiresInDays: z.number().int().min(1).max(3650).nullable().optional(),
});
