import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getAllProcessedImagesForObject, getStackedImages } from '../lib/api/library';
import { storyPictures } from '../lib/objectStory';

/** The pictures a page or a book can print for one object. Pass null for none. */
export function useStoryPictures(objectId: string | null | undefined) {
  const processed = useQuery({
    queryKey: ['processed-images-all', objectId],
    queryFn: () => getAllProcessedImagesForObject(objectId!),
    enabled: !!objectId,
  });
  const stacks = useQuery({
    queryKey: ['stacked-images', objectId],
    queryFn: () => getStackedImages(objectId!),
    enabled: !!objectId,
  });
  const pictures = useMemo(() => storyPictures(processed.data ?? [], stacks.data ?? []), [processed.data, stacks.data]);
  // Until the first answer, good or bad. Not `isLoading`: a failed list is fetched again when a chapter of the same
  // object mounts, and a page that hid its chapters for that would mount them again, without end.
  const isLoading = !!objectId && !(processed.isFetched && stacks.isFetched);
  return { pictures, isLoading, queries: [processed, stacks] };
}
