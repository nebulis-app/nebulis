import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTheme } from '../../hooks/useTheme';
import { queueFrameMeasuring } from '../../lib/api/frameAnalysis';
import type { NightQueue } from '../../lib/frameReview/logic';
import { useRejectBadFrames } from '../../lib/frameReview/useRejectBadFrames';
import type { ObjectReviewState } from '../../lib/frameReview/useFrameNights';
import { ConfirmModal } from '../ConfirmModal';
import { Button } from '../ui/Button';

interface Props {
  objectId: string;
  /** The project's nights that hold sub-frames, newest first. */
  dates: string[];
  subFrames: number;
  queues: Map<string, NightQueue>;
  /** Nights that could not be read. */
  failed: number;
  state: ObjectReviewState;
  isAdmin: boolean;
  onReview: (date: string) => void;
}

/** What is left to decide over all of a project's nights, and the ways into it. */
export function ProjectReviewBar({ objectId, dates, subFrames, queues, failed, state, isAdmin, onReview }: Props) {
  const { t } = useTranslation('projects');
  const { t: tLibrary } = useTranslation('library');
  const { t: tFrames } = useTranslation('observations');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState<string[] | null>(null);
  const { rejecting, outcome, reject, undo } = useRejectBadFrames(objectId);

  const unchecked = dates.filter(d => {
    const queue = queues.get(d);
    return queue && !queue.complete && !queue.measuring;
  });
  const check = useMutation({
    mutationFn: async () => {
      for (const date of unchecked) await queueFrameMeasuring(objectId, date);
    },
    // The queue polls itself while the server measures, once it has been asked again.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['frame-analysis', objectId] }),
  });

  if (queues.size === 0 && failed === 0) return null;
  // One night is reviewed in its own card, which has the same count and buttons: the bar only earns its place across nights.
  if (dates.length < 2 && unchecked.length === 0 && failed === 0) return null;
  const list = [...queues.values()];
  const ungraded = list.length > 0 && list.every(q => !q.graded);
  const first = dates.find(d => (queues.get(d)?.toDecide ?? 0) > 0);
  const bad = dates.flatMap(d => queues.get(d)?.badToDecide ?? []);

  const status = state.toDecide > 0 ? t('detail.reviewAll.toDecide', { count: state.toDecide })
    : ungraded ? tFrames('observationDetail.frameReview.notGraded')
    : state.allDecided ? t('detail.reviewAll.allDecided')
    : '';
  const line = [
    t('detail.reviewAll.summary', { frames: t('subs', { count: subFrames }), nights: t('nights', { count: dates.length }) }),
    status,
    unchecked.length > 0 ? t('detail.reviewAll.unchecked', { count: unchecked.length }) : '',
    failed > 0 ? t('detail.reviewAll.unreadable', { count: failed }) : '',
  ].filter(Boolean).join(' · ');
  const text = isDark ? 'text-slate-300' : 'text-slate-700';

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="status" className={`text-sm tabular-nums ${text}`}>{line}</p>
        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2">
            {unchecked.length > 0 && (
              <Button variant="secondary" size="sm" disabled={check.isPending} onClick={() => check.mutate()}>
                {t('detail.reviewAll.check')}
              </Button>
            )}
            {bad.length > 0 && (
              <Button variant="ghost" size="sm" disabled={rejecting} onClick={() => setConfirming(bad)}>
                {tLibrary('objectMedia.nightIndex.rejectNight', { count: bad.length })}
              </Button>
            )}
            {first && (
              <Button variant="secondary" size="sm" onClick={() => onReview(first)}>
                {t('detail.reviewAll.review', { count: state.toDecide })}
              </Button>
            )}
          </div>
        )}
      </div>
      {check.isError && <p role="alert" className="text-xs text-red-500">{t('saveFailed')}</p>}
      {outcome && (
        <p role="status" aria-live="polite" className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-xs ${text}`}>
          <span>{outcome.text}</span>
          {outcome.undo && (
            <Button variant="ghost" size="sm" disabled={rejecting} onClick={() => void undo()}>
              {tLibrary('objectMedia.nightIndex.undo')}
            </Button>
          )}
        </p>
      )}
      {confirming && (
        <ConfirmModal
          title={tLibrary('objectMedia.nightIndex.rejectConfirmTitle', { count: confirming.length })}
          message={tLibrary('objectMedia.nightIndex.rejectConfirmMessage', { count: dates.length, nights: dates.length })}
          confirmLabel={tLibrary('objectMedia.nightIndex.rejectConfirm', { count: confirming.length })}
          onCancel={() => setConfirming(null)}
          onConfirm={() => {
            const paths = confirming;
            setConfirming(null);
            void reject(paths);
          }}
        />
      )}
    </div>
  );
}
