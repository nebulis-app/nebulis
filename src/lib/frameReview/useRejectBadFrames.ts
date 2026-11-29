/**
 * Rejecting frames in one step, with an Undo. Shared by the object page's night index and the night page, so a
 * rejection reads and behaves the same on both. Nothing is deleted: a decision is only a flag.
 */
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { setReviewsChunked } from './bulk';

export interface RejectOutcome {
  text: string;
  /** The paths an Undo would put back, or null when there is nothing to undo. */
  undo: string[] | null;
}

export function useRejectBadFrames(objectId: string) {
  const { t } = useTranslation('library');
  const queryClient = useQueryClient();
  const [rejecting, setRejecting] = useState(false);
  const [outcome, setOutcome] = useState<RejectOutcome | null>(null);

  const decide = async (paths: string[], keep: boolean | null) => {
    setRejecting(true);
    setOutcome(null);
    const failed = await setReviewsChunked(paths, keep);
    // Every night of this object, whichever flag the report was asked with.
    await queryClient.invalidateQueries({ queryKey: ['frame-analysis', objectId] });
    setRejecting(false);
    return { saved: paths.filter(p => !failed.includes(p)), failed };
  };

  const reject = async (paths: string[]) => {
    const { saved, failed } = await decide(paths, false);
    setOutcome({
      text: failed.length > 0
        ? t('objectMedia.nightIndex.rejectPartial', { failed: failed.length, total: paths.length })
        : t('objectMedia.nightIndex.rejected', { count: saved.length }),
      undo: saved.length > 0 ? saved : null,
    });
  };

  const undo = async () => {
    const paths = outcome?.undo;
    if (!paths) return;
    const { saved, failed } = await decide(paths, null);
    setOutcome({
      text: failed.length > 0
        ? t('objectMedia.nightIndex.undoPartial', { failed: failed.length, total: paths.length })
        : t('objectMedia.nightIndex.undone', { count: saved.length }),
      undo: null,
    });
  };

  return { rejecting, outcome, reject, undo };
}
