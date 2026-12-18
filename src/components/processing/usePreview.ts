import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { previewImageEdit, type Recipe, type Region } from '../../lib/api/imageEdits';

/** How often to ask again while GraXpert works. */
const ASK_AGAIN_MS = 3000;

/** The server's picture for a recipe. The last one stays up while the next is drawn. */
export function usePreview(imageId: string, recipe: Recipe, size: number, region?: Region, enabled = true) {
  const query = useQuery({
    queryKey: ['image-edit-preview', imageId, recipe, size, region ?? null],
    queryFn: ({ signal }) => previewImageEdit(imageId, recipe, size, signal, region),
    placeholderData: keepPreviousData,
    refetchInterval: q => (q.state.data === null ? ASK_AGAIN_MS : false),
    gcTime: 0,
    retry: false,
    enabled,
  });
  const [kept, setKept] = useState<Blob | null>(null);
  if (query.data && query.data !== kept) setKept(query.data);
  return {
    blob: kept,
    /** The picture for exactly what was asked, never the one before it. */
    current: query.isPlaceholderData ? null : query.data ?? null,
    /** GraXpert is still at work on it. */
    waiting: enabled && query.data === null,
    fetching: query.isFetching,
    error: query.isError ? query.error.message : null,
  };
}
