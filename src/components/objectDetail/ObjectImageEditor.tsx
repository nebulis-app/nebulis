import { Suspense } from 'react';
import { lazyRoute } from '../../lib/chunkReload';
import { useQueryClient } from '@tanstack/react-query';
import type { ObjectEditRequest } from './objectEditRequest';
import { invalidatePictureQueries } from '../../lib/pictureQueries';

// The editor is large and only an admin who opens it needs it, so it loads on first use.
const ImageEditorModal = lazyRoute(() => import('../ImageEditorModal').then(m => ({ default: m.ImageEditorModal })));

interface Props {
  request: ObjectEditRequest | null;
  onClose: () => void;
  /** Runs after a save, so the page behind can show the new or replaced picture. */
  onSaved: () => void;
}

export function ObjectImageEditor({ request, onClose, onSaved }: Props) {
  const queryClient = useQueryClient();
  if (!request) return null;
  return (
    <Suspense fallback={null}>
      <ImageEditorModal
        imageUrl={request.url}
        imageName={request.name}
        objectId={request.objectId}
        date={request.date}
        sourceKind={request.sourceKind}
        overwriteTarget={request.overwriteTarget}
        onClose={onClose}
        onSaved={() => {
          invalidatePictureQueries(queryClient);
          onSaved();
        }}
      />
    </Suspense>
  );
}
