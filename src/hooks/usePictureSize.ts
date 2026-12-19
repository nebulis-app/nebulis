import { useQuery } from '@tanstack/react-query';
import { getBookPictureSize } from '../lib/api/books';
import { RENDERED_PICTURE_PX, type StoryPicture } from '../lib/objectStory';

/**
 * A picture's size in pixels as it prints, for the book editor's resolution check; null until known, or when the
 * server cannot read it. Asked once per picture: its url carries the file's version, so a changed file is asked again.
 * A picture printed from the server's rendering is held to that rendering's size.
 */
export function usePictureSize(picture: StoryPicture | null | undefined): { width: number; height: number } | null {
  const size = useQuery({
    queryKey: ['book-picture-size', picture?.url],
    queryFn: () => getBookPictureSize(picture!.path),
    enabled: !!picture,
    staleTime: Infinity,
    retry: false,
  });
  if (!picture || !size.data) return null;
  const { width, height } = size.data;
  if (!picture.rendered) return { width, height };
  const scale = Math.min(1, RENDERED_PICTURE_PX / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}
