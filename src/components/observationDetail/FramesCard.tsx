/**
 * Where this night's sub-frames stand: how many of what the telescope stacked are in the library, what is left to
 * review, and the obvious part cleared in one step.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle2 } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { useSunWording } from '../objectMedia/solarObjectContext';
import { formatDuration } from '../../lib/captureMetrics';
import { formatNumber } from '../../lib/formatLocale';
import type { NightQueue } from '../../lib/frameReview/logic';
import { useRejectBadFrames } from '../../lib/frameReview/useRejectBadFrames';
import { NightQueueChip } from '../objectMedia/NightQueueChip';
import { SideCard } from '../objectDetail/cards/SideCard';
import { ConfirmModal } from '../ConfirmModal';
import { Button } from '../ui/Button';
import { Tip } from '../ui/Tip';

export function FramesCard({ objectId, inLibrary, stacked, librarySec, queue, failed, isAdmin, canStack, telescopeOnline }: {
  objectId: string;
  inLibrary: number;
  /** What the telescope stacked, when known. */
  stacked: number | null;
  /** The exposure of the frames in the library together. */
  librarySec: number;
  queue: NightQueue | undefined;
  failed: boolean;
  /** Deciding frames is for an administrator: the server refuses anyone else. */
  isAdmin: boolean;
  canStack: boolean;
  telescopeOnline: boolean;
}) {
  const { t } = useTranslation(['observations', 'library']);
  const { isDark } = useTheme();
  const sun = useSunWording();
  const { rejecting, outcome, reject, undo } = useRejectBadFrames(objectId);
  const [confirming, setConfirming] = useState<string[] | null>(null);

  const partial = stacked !== null && inLibrary < stacked;
  if (inLibrary === 0 && !partial) return null;

  const bad = queue?.badToDecide ?? [];
  const toDecide = queue?.graded ? queue.toDecide : 0;
  const reviewed = !!queue?.graded && queue.complete && queue.measured > 0 && toDecide === 0;
  const have = partial
    ? t('observationDetail.nightPage.haveOf', { have: formatNumber(inLibrary), total: formatNumber(stacked) })
    : formatNumber(inLibrary);
  const toReview = toDecide > 0 ? t('library:objectDetail.cards.toReview', { count: toDecide }) : null;
  const text = `text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`;
  // The bar shows how much is here on a partly synced night, else how much of the review is done.
  const share = partial ? inLibrary / stacked : queue && toDecide > 0 && queue.total > 0 ? (queue.total - toDecide) / queue.total : null;

  return (
    <SideCard
      title={t('observationDetail.nightPage.frames')}
      figure={have}
      summary={toReview ?? have}
      action={isAdmin && bad.length > 0 && (
        <Tip text={t('library:objectMedia.nightIndex.rejectNightTitle')} describe={false} className="inline-flex">
          <Button variant="danger" size="sm" type="button" disabled={rejecting} onClick={() => setConfirming(bad)}>
            {t('library:objectMedia.nightIndex.rejectNight', { count: bad.length })}
          </Button>
        </Tip>
      )}
    >
      <div className="mt-1.5 space-y-2">
        {share !== null && (
          <div className={`h-1.5 overflow-hidden rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} aria-hidden="true">
            <div className={`h-full rounded-full ${isDark ? 'bg-slate-400' : 'bg-slate-500'}`} style={{ width: `${Math.max(2, Math.round(share * 100))}%` }} />
          </div>
        )}
        {inLibrary === 0 ? (
          <p className={text}>{t('observationDetail.nightPage.noFrames', sun)}</p>
        ) : reviewed ? (
          <p className={`flex items-center gap-1.5 text-sm ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`}>
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            {!partial && canStack
              ? t('observationDetail.nightPage.readyToStack')
              : t('observationDetail.nightPage.allReviewed', { count: queue.total })}
          </p>
        ) : toDecide > 0 && queue?.complete ? (
          <p className={`${text} tabular-nums`}>
            <span className={isDark ? 'text-slate-200' : 'text-slate-700'}>{toReview}</span>
            {' · '}
            {t('observationDetail.nightPage.reviewedOf', { done: formatNumber(queue.total - toDecide), total: formatNumber(queue.total) })}
          </p>
        ) : <NightQueueChip queue={queue} failed={failed} always />}
        {partial && inLibrary > 0 && canStack && librarySec > 0 && (
          <p className={text}>{t('observationDetail.nightPage.onlyThese', { time: formatDuration(librarySec) })}</p>
        )}
        {partial && inLibrary > 0 && isAdmin && !telescopeOnline && <p className={text}>{t('observationDetail.nightPage.telescopeOff')}</p>}
        <div role="status" className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
          {outcome && (
            <span>
              {outcome.text}
              {outcome.undo && (
                <button type="button" onClick={() => void undo()} disabled={rejecting} className="ml-2 rounded-lg font-medium underline underline-offset-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500">
                  {t('library:objectMedia.nightIndex.undo')}
                </button>
              )}
            </span>
          )}
        </div>
      </div>
      {confirming && (
        <ConfirmModal
          title={t('library:objectMedia.nightIndex.rejectConfirmTitle', { count: confirming.length })}
          message={t('library:objectMedia.nightIndex.rejectConfirmMessage', { count: 1, nights: 1 })}
          confirmLabel={t('library:objectMedia.nightIndex.rejectConfirm', { count: confirming.length })}
          onCancel={() => setConfirming(null)}
          onConfirm={() => { const paths = confirming; setConfirming(null); void reject(paths); }}
        />
      )}
    </SideCard>
  );
}
