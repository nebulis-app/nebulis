import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { previewImageEdit, type Recipe, type Region } from '../../lib/api/imageEdits';

/** How often to ask again while GraXpert or StarNet works. */
const ASK_AGAIN_MS = 3000;

interface Options {
  region?: Region;
  enabled?: boolean;
  /** Run GraXpert or StarNet if the picture needs them. Off, their steps are left out until they have been run. */
  startTools: boolean;
}

/** The server's picture for a recipe. The last one stays up while the next is drawn. */
export function usePreview(imageId: string, recipe: Recipe, size: number, { region, enabled = true, startTools }: Options) {
  const query = useQuery({
    queryKey: ['image-edit-preview', imageId, recipe, size, region ?? null, startTools],
    queryFn: ({ signal }) => previewImageEdit(imageId, recipe, size, { signal, region, startTools }),
    placeholderData: keepPreviousData,
    refetchInterval: q => (q.state.data && !('blob' in q.state.data) ? ASK_AGAIN_MS : false),
    gcTime: 0,
    retry: false,
    enabled,
  });
  const [kept, setKept] = useState<Blob | null>(null);
  const drawn = query.data && 'blob' in query.data ? query.data : null;
  const picture = drawn?.blob ?? null;
  if (picture && picture !== kept) setKept(picture);
  const working = enabled && query.data && !('blob' in query.data) ? query.data : null;
  return {
    blob: kept,
    /** The picture for exactly what was asked, never the one before it. */
    current: query.isPlaceholderData ? null : picture,
    /** A tool (GraXpert, StarNet) is still at work on it. */
    waiting: !!working,
    /** Which tool, when the server said. */
    waitingFor: working?.tool ?? null,
    /** The tool whose step is missing from the picture because it has not been run. */
    notRun: startTools ? null : drawn?.notRun ?? null,
    fetching: query.isFetching,
    error: query.isError ? query.error.message : null,
  };
}
