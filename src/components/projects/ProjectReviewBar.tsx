import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTheme } from '../../hooks/useTheme';
import { queueFrameMeasuring } from '../../lib/api/frameAnalysis';
import type { NightQueue } from '../../lib/frameReview/logic';
import { useRejectBadFrames } from '../../lib/frameReview/useRejectBadFrames';
import type { ObjectReviewState } from '../../lib/frameReview/useFrameNights';
import { ConfirmModal } from '../ConfirmModal';
import { Button } from '../ui/Button';
import { notGradedKey } from '../../lib/solarObject';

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
  /** All frames are listed below, with their own Reject and checking. */
  listed?: boolean;
  /** The tab's own controls, at the right-hand end of the same row. */
  children?: ReactNode;
}

/** The top row of a project's nights: what is left to decide over all of them, what can be done to them at once, and the
 *  tab's own controls. Reviewing what is left is in the page's header. */
export function ProjectReviewBar({ objectId, dates, subFrames, queues, failed, state, isAdmin, listed = false, children }: Props) {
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

  const known = queues.size > 0 || failed > 0;
  const list = [...queues.values()];
  const ungraded = list.length > 0 && list.every(q => !q.graded);
  const bad = dates.flatMap(d => queues.get(d)?.badToDecide ?? []);

  const status = state.toDecide > 0 ? t('detail.reviewAll.toDecide', { count: state.toDecide })
    : ungraded ? tFrames(notGradedKey(objectId))
    : state.allDecided ? t('detail.reviewAll.allDecided')
    : '';
  const line = dates.length === 0 ? '' : [
    // Above the nights, the tab has already said how many there are.
    listed ? t('detail.reviewAll.summary', { frames: t('subs', { count: subFrames }), nights: t('nights', { count: dates.length }) }) : t('subs', { count: subFrames }),
    status,
    unchecked.length > 0 ? t('detail.reviewAll.unchecked', { count: unchecked.length }) : '',
    failed > 0 ? t('detail.reviewAll.unreadable', { count: failed }) : '',
  ].filter(Boolean).join(' · ');
  const text = isDark ? 'text-slate-300' : 'text-slate-700';
  // One night is rejected and checked in its own card.
  const many = dates.length > 1;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="status" className={`text-sm tabular-nums ${text}`}>{line}</p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {isAdmin && !listed && known && unchecked.length > 0 && (
              <Button variant="secondary" size="sm" disabled={check.isPending} onClick={() => check.mutate()}>
                {t('detail.reviewAll.check')}
              </Button>
            )}
            {isAdmin && !listed && many && bad.length > 0 && (
              <Button variant="ghost" size="sm" disabled={rejecting} onClick={() => setConfirming(bad)}>
                {tLibrary('objectMedia.nightIndex.rejectNight', { count: bad.length })}
              </Button>
            )}
            {children}
        </div>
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
