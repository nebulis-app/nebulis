import type { QueryClient } from '@tanstack/react-query';

/**
 * Every query that can show a picture, or the URL stamp of one. A Save in the image editor and a History restore
 * rewrite a picture's bytes under the same path, and the server moves each list's `?v=` stamp, so every list behind
 * the editor or the viewer must refetch to pick the new stamp up: the gallery, an object's media, its night cards and
 * cover, an observation's files and processed pictures, and the picture's own history.
 *
 * One list, used by every save and restore, so a new place that shows pictures is added once rather than to each
 * caller (they drifted apart: the History panel refreshed six lists, the gallery's editor one).
 */
export const PICTURE_QUERY_ROOTS = [
  'all-library-images',
  'object-media',
  'library-objects',
  'gallery-image',
  'library-sessions',
  'observations',
  'observation',
  'observation-files',
  'processedImages',
  'processed-images-all',
  'image-history',
] as const;

export function invalidatePictureQueries(queryClient: QueryClient): void {
  for (const root of PICTURE_QUERY_ROOTS) void queryClient.invalidateQueries({ queryKey: [root] });
}
