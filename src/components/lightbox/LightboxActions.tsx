import { Ban, Check, Heart, Loader2, Share2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { AnnotateQuality } from '../../lib/api/annotate';
import { AnnotateIcon } from './AnnotateIcon';
import { QUALITY_DOT } from './annotateStyle';
import { LB_ACTIVE, LB_ICON_BTN, LB_TEXT_BTN } from './chrome';
import { Tip } from '../ui/Tip';

// Keep and reject read as green and red at rest (a traffic-light pair, like the
// planner's block stripes), and fill in once chosen. Semantic, not brand.
const KEEP_IDLE = '!text-emerald-400/70 hover:!bg-emerald-500/15 hover:!text-emerald-300';
const KEEP_ACTIVE = '!bg-emerald-500/20 !text-emerald-300 hover:!bg-emerald-500/30';
const REJECT_IDLE = '!text-red-400/70 hover:!bg-red-500/15 hover:!text-red-300';
const REJECT_ACTIVE = '!bg-red-500/20 !text-red-300 hover:!bg-red-500/30';

/**
 * Keep / reject a frame while paging through a night. Words, not two icons: this is the decision the viewer exists for,
 * and a green tick and a red ban are read best once you already know the shorthand. `Follow grade` appears only once
 * there is a decision to undo.
 */
interface Review {
  state: 'keep' | 'reject' | null;
  onKeep: () => void;
  onReject: () => void;
  onFollowGrade: () => void;
}

/** The keep / reject pair, with Follow grade once there is something to undo. */
export function ReviewActions({ review, hideFollowGrade = false }: { review: Review; hideFollowGrade?: boolean }) {
  const { t } = useTranslation('library');
  return (
    <>
      <Tip text={t('galleryModal.keepFrame')} describe={false} className="inline-flex">
        <button
          type="button"
          onClick={review.onKeep}
          aria-pressed={review.state === 'keep'}
          className={`${LB_TEXT_BTN} ${review.state === 'keep' ? KEEP_ACTIVE : KEEP_IDLE}`}
        >
          <Check className="mr-1 h-3.5 w-3.5" />
          {t('galleryModal.keep')}
        </button>
      </Tip>
      <Tip text={t('galleryModal.rejectFrame')} describe={false} className="inline-flex">
        <button
          type="button"
          onClick={review.onReject}
          aria-pressed={review.state === 'reject'}
          className={`${LB_TEXT_BTN} ${review.state === 'reject' ? REJECT_ACTIVE : REJECT_IDLE}`}
        >
          <Ban className="mr-1 h-3.5 w-3.5" />
          {t('galleryModal.reject')}
        </button>
      </Tip>
      {review.state !== null && !hideFollowGrade && (
        <Tip text={t('galleryModal.followGradeTitle')} describe={false} className="inline-flex">
          <button
            type="button"
            onClick={review.onFollowGrade}
            className={`${LB_TEXT_BTN} text-white/60 hover:text-white/90`}
          >
            {t('galleryModal.followGrade')}
          </button>
        </Tip>
      )}
    </>
  );
}

/**
 * Toggle for the object-ring overlay. Belongs with the viewing controls, not the file actions.
 *
 * `className` replaces the toolbar chrome for viewers whose buttons are not the lightbox's
 * round glass pills: the live picture draws its own square glass buttons, and the toggle has
 * to match the one beside it rather than sit in a pill of its own.
 */
export function AnnotateToggle({ active, quality, onToggle, className }: { active: boolean; quality: AnnotateQuality | null; onToggle: () => void; className?: string }) {
  const { t } = useTranslation('library');
  const label = active ? t('annotate.toggleHide') : t('annotate.toggle');
  return (
    <Tip text={label} describe={false} className="inline-flex">
      <button
        type="button"
        onClick={onToggle}
        aria-label={label}
        aria-pressed={active}
        className={`${className ?? LB_ICON_BTN} relative ${active ? LB_ACTIVE : ''}`}
      >
        <AnnotateIcon className="h-4 w-4" />
        {active && quality && (
          <span aria-hidden="true" data-annotation-dot="" className={`absolute right-1 top-1 h-2 w-2 rounded-full ring-1 ring-black/50 ${QUALITY_DOT[quality]}`} />
        )}
      </button>
    </Tip>
  );
}

/** Heart toggle. Also used on its own in the compact header. */
export function FavoriteButton({ isFavorite, onToggle }: { isFavorite: boolean; onToggle: () => void }) {
  const { t } = useTranslation('library');
  return (
    <Tip
      text={isFavorite ? t('imageViewer.removeFromFavoritesKey') : t('imageViewer.addToFavoritesKey')}
      describe={false}
      className="inline-flex"
    >
      <button
        type="button"
        onClick={onToggle}
        aria-label={isFavorite ? t('imageViewer.removeFromFavorites') : t('imageViewer.addToFavorites')}
        aria-pressed={isFavorite}
        className={`${LB_ICON_BTN} ${isFavorite ? 'text-rose-400 hover:text-rose-300' : ''}`}
      >
        <Heart className={`h-4 w-4 ${isFavorite ? 'fill-current' : ''}`} />
      </button>
    </Tip>
  );
}

/** Share button. `onWarm` runs when the pointer or focus reaches it, so the picture is ready at the click. */
export function ShareButton({ busy, onShare, onWarm }: { busy: boolean; onShare: () => void; onWarm?: () => void }) {
  const { t } = useTranslation('library');
  return (
    <Tip text={t('imageViewer.share')} describe={false} className="inline-flex">
      <button type="button" onClick={onShare} onPointerEnter={onWarm} onFocus={onWarm} onTouchStart={onWarm} disabled={busy} aria-label={t('imageViewer.share')} className={LB_ICON_BTN}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Share2 className="h-4 w-4" />}
      </button>
    </Tip>
  );
}
