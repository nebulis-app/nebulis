import { useQuery } from '@tanstack/react-query';
import { getBookPictureSize } from '../lib/api/books';
import { fullSrcFor, type Size } from '../lib/fullPicture';

interface Picture { name: string; path: string; url: string; previewUrl?: string | null }

/** The real size of the file behind a viewer's copy (null until known), and where its own pixels are. */
export function useFullPicture(picture: Picture | null): { size: Size | null; src: string | null } {
  const src = picture && fullSrcFor(picture.name, picture.url, picture.previewUrl);
  // The same question, under the same key, as the book editor's resolution check (usePictureSize).
  const size = useQuery({
    queryKey: ['book-picture-size', picture?.url],
    queryFn: () => getBookPictureSize(picture!.path),
    enabled: !!picture && /\.(jpe?g|png|tiff?)$/i.test(picture.name),
    staleTime: Infinity,
    retry: false,
  });
  return { size: size.data ? { w: size.data.width, h: size.data.height } : null, src };
}
