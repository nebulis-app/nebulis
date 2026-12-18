/**
 * Where this night's sub-frames stand, above the file tabs: what is left to decide, a way into the review, and the
 * obvious part cleared in one step. The sentence is the object page's (NightQueueChip) and so is the reject.
 */
import { useState } from 'react';
import { Tip } from '../ui/Tip';
import { useTranslation } from 'react-i18next';
import { Ban, Play } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { queueOf } from '../../lib/frameReview/logic';
import { useFrameNights } from '../../lib/frameReview/useFrameNights';
import { useRejectBadFrames } from '../../lib/frameReview/useRejectBadFrames';
import { NightQueueChip } from '../objectMedia/NightQueueChip';
import { ConfirmModal } from '../ConfirmModal';
import { buttonClass } from '../ui/buttonClass';

export function NightReviewBar({ objectId, date, isAdmin, onReview }: {
  objectId: string;
  date: string;
  /** Deciding frames is for an administrator: the server refuses anyone else. */
  isAdmin: boolean;
  onReview: () => void;
}) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const query = useFrameNights(objectId, [date], true, false);
  const answer = query.data?.nights?.[0];
  const queue = answer && !('error' in answer) ? queueOf(answer) : undefined;
  const failed = query.isError || (!!answer && 'error' in answer);
  const { rejecting, outcome, reject, undo } = useRejectBadFrames(objectId);
  const [confirming, setConfirming] = useState<string[] | null>(null);
  const bad = queue?.badToDecide ?? [];

  const ring = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500';
  // Reject is the quiet danger button (docs/DESIGN.md section 6): no fill, red ink, a red inset ring. 14px beside
  // the Review button so the pair reads as one row.
  const rejectClass = `inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-4 text-sm font-medium ring-1 ring-inset transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${ring} ${
    isDark ? 'text-red-300 ring-red-500/30 hover:bg-red-500/10' : 'text-red-700 ring-red-200 hover:bg-red-50'
  }`;

  // Nothing is reviewed on a night of the Sun, Moon or a planet; the frame list says so.
  if (queue && !queue.graded) return null;

  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border px-4 py-3 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}>
      <NightQueueChip queue={queue} failed={failed} always />
      {/* The actions follow the sentence they act on rather than sitting at the far end of a wide bar. */}
      {isAdmin && queue && queue.toDecide > 0 && (
        <button type="button" onClick={onReview} className={buttonClass('quiet', 'md', isDark, 'gap-1.5')}>
          <Play className="h-4 w-4" aria-hidden="true" />
          {t('objectDetail.hero.reviewFrames', { count: queue.toDecide })}
        </button>
      )}
      {isAdmin && bad.length > 0 && (
        <Tip text={t('objectMedia.nightIndex.rejectNightTitle')} describe={false} className="inline-flex">
          <button
            type="button"
            disabled={rejecting}
            onClick={() => setConfirming(bad)}
            className={rejectClass}
          >
            <Ban className="h-4 w-4" aria-hidden="true" />
            {t('objectMedia.nightIndex.rejectNight', { count: bad.length })}
          </button>
        </Tip>
      )}
      <div role="status" className={`min-w-0 flex-1 text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
        {outcome && (
          <span>
            {outcome.text}
            {outcome.undo && (
              <button type="button" onClick={() => void undo()} disabled={rejecting} className={`ml-2 rounded-lg font-medium underline underline-offset-2 ${ring}`}>
                {t('objectMedia.nightIndex.undo')}
              </button>
            )}
          </span>
        )}
      </div>
      {confirming && (
        <ConfirmModal
          title={t('objectMedia.nightIndex.rejectConfirmTitle', { count: confirming.length })}
          message={t('objectMedia.nightIndex.rejectConfirmMessage', { count: 1, nights: 1 })}
          confirmLabel={t('objectMedia.nightIndex.rejectConfirm', { count: confirming.length })}
          onCancel={() => setConfirming(null)}
          onConfirm={() => { const paths = confirming; setConfirming(null); void reject(paths); }}
        />
      )}
    </div>
  );
}
