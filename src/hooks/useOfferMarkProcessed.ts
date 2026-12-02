import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getLibraryObjects } from '../lib/api/library';
import { offerMarkProcessed } from '../lib/markProcessedPrompt';

/** For a manual processed-image upload: call with the object once the upload has succeeded. */
export function useOfferMarkProcessed(): (objectId: string) => void {
  const queryClient = useQueryClient();
  return useCallback((objectId: string) => {
    void offerMarkProcessed(objectId, () =>
      queryClient.fetchQuery({ queryKey: ['library-objects'], queryFn: getLibraryObjects, staleTime: 0 }));
  }, [queryClient]);
}
